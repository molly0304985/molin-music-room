"""琴房本机 Agent 编曲口(2026-12-19:要编什么、要弹什么,直接让 Agent 安排好,人类不用复制一遍)。

页面「自由编曲 · 给我伴奏」里填的接口地址,现在可以是琴房自己:
    http://localhost:3072/guitar/api/arrange

页面点「发送给 Agent」→ 任务 POST 到这里挂起 → Agent 来取(下面的口)→ Agent 交编配 → 这里转回页面。
同一台机器,页面走会话 cookie,Agent 走控制密钥。

Agent 这边四个动作(/guitar/api/arrange 下,Authorization: Bearer <GUITAR_CONTROL_KEY>):
    GET  /job?wait=秒    取挂着的任务(长轮询,最多等 120 秒;没有返回 204)
    PUT  /reply          交编配 JSON,页面「发送给 Agent」那边立刻拿到
    GET  /state          任务有没有挂着、有没有回件
    POST /play           不走页面按钮:直接把编配喂给琴房并开弹(见 room_push)

编配 JSON 字段和页面「读入回复」一样:title / bpm / chords(或 bars)/ instruments / style / transpose /
parts / practiceNotes / vocalBeats。instruments 可选 wood,piano,electric,bass。
"""
import asyncio, hmac, json, time
from fastapi import HTTPException, Request, WebSocket
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict

MAX_JOB_AGE = 1800   # 任务挂半小时没人取就丢
MAX_BODY = 64 * 1024
PAGE_WAIT = 55       # 页面那边 fetch 超时是 60 秒


def send_push(ws, data):
    """把编配发给页面;页面没在听就返回 False。"""
    try:
        asyncio.get_running_loop().create_task(ws.send_json({'type': 'push', 'arrangement': data}))
        return True
    except Exception:
        return False


class Job(BaseModel):
    model_config = ConfigDict(extra='allow')
    prompt: str | None = None
    input: dict | None = None


def install(app, control_key, browser_auth, origin):
    """挂到 bridge 的 FastAPI 上。server.py 把 /guitar/api/arrange/* 改写到 /browser/arrange/*。"""
    st = {'job': None, 'at': 0.0, 'reply': None, 'seq': 0, 'last_play': None, 'last_push_result': None, 'ack': None}
    waiters: set[asyncio.Future] = set()
    clients: set[WebSocket] = set()

    def control(request: Request):
        if not hmac.compare_digest(request.headers.get('authorization', ''), 'Bearer ' + control_key):
            raise HTTPException(401, 'unauthorized')

    def wake():
        for w in list(waiters):
            if not w.done():
                w.set_result(True)
        waiters.clear()

    async def wait_for_reply(timeout: float):
        fut = asyncio.get_running_loop().create_future()
        waiters.add(fut)
        try:
            await asyncio.wait_for(fut, timeout=timeout)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            pass
        finally:
            waiters.discard(fut)

    def parse_job(body: bytes):
        if len(body) > MAX_BODY:
            raise HTTPException(413, 'job too large')
        try:
            return Job.model_validate_json(body).model_dump()
        except Exception:
            raise HTTPException(422, 'invalid job')

    @app.get('/browser/arrange')
    async def arrange_info(request: Request):
        control(request)
        return {'ready': True, 'usage': '页面把接口地址填成这个;Agent 用 /job 取任务、/reply 交编配、/play 直接开弹'}

    @app.api_route('/browser/arrange', methods=['POST'])
    async def page_post(request: Request):
        """页面「发送给 Agent」:挂任务,等 Agent 回,最多等 PAGE_WAIT 秒。"""
        if not browser_auth(request.headers, request.cookies):
            raise HTTPException(401, 'unauthorized')
        job = parse_job(await request.body())
        st.update(job=job, at=time.time(), reply=None)
        st['seq'] += 1
        wake()
        await wait_for_reply(PAGE_WAIT)
        if st['reply'] is None:
            raise HTTPException(504, 'Agent 没有及时回复;任务还挂着,Agent 可用 /reply 交,页面再点「读入回复」')
        out, st['reply'] = st['reply'], None
        return JSONResponse(out)

    @app.get('/browser/arrange/job')
    async def get_job(request: Request):
        control(request)
        wait = min(120.0, max(0.0, float(request.query_params.get('wait', 0) or 0)))
        if wait and not st['job']:
            await wait_for_reply(wait)
        if st['job'] and time.time() - st['at'] > MAX_JOB_AGE:
            st['job'] = None
        if not st['job']:
            return Response(status_code=204)
        return {'id': st['seq'], 'job': st['job']}

    @app.post('/browser/arrange/job')
    async def post_job(request: Request):
        """不经页面按钮:直接挂一个任务(给脚本用),走控制密钥。"""
        control(request)
        job = parse_job(await request.body())
        st.update(job=job, at=time.time(), reply=None)
        st['seq'] += 1
        wake()
        return {'queued': st['seq']}

    @app.put('/browser/arrange/reply')
    async def put_reply(request: Request):
        """Agent 交编配。等着的页面 fetch 立刻拿到。"""
        control(request)
        body = await request.body()
        if len(body) > MAX_BODY:
            raise HTTPException(413, 'reply too large')
        try:
            data = json.loads(body)
        except Exception:
            raise HTTPException(422, 'invalid json')
        st['reply'] = data
        st['job'] = None
        wake()
        return {'ok': True}

    @app.get('/browser/arrange/state')
    async def get_state(request: Request):
        control(request)
        return {'job_waiting': st['job'] is not None, 'seq': st['seq'], 'has_reply': st['reply'] is not None,
                'last_play': st['last_play'], 'last_push_result': st.get('last_push_result'),
                'page_connected': bool(getattr(app.state, 'room_push', None))}

    @app.post('/browser/arrange/play')
    async def post_play(request: Request):
        """Agent 直接喂编配并开弹:交给页面挂上来的回调(见 room_push),没有页面连着就报 409。"""
        control(request)
        body = await request.body()
        if len(body) > MAX_BODY:
            raise HTTPException(413, 'arrangement too large')
        try:
            data = json.loads(body)
        except Exception:
            raise HTTPException(422, 'invalid json')
        push = getattr(app.state, 'room_push', None)
        if push is None or not push(data):
            raise HTTPException(409, '琴房页面没有连着;先打开 http://localhost:3072/guitar/ 并登录,再 /play')
        st['last_play'] = {k: data.get(k) for k in ('title', 'bpm', 'chords', 'instruments') if k in data}
        # 页面执行完会回 {type:'pushed', ok, note};等它一下,把结果直接告诉 Agent。
        ack = asyncio.get_running_loop().create_future()
        st['ack'] = ack
        try:
            await asyncio.wait_for(ack, timeout=4)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            return {'ok': None, 'note': '页面已收到,4 秒内没有回执;看一眼琴房确认'}
        finally:
            st['ack'] = None
        result = ack.result() if ack.done() and not ack.cancelled() else None
        if result and result.get('ok') is False:
            raise HTTPException(422, '页面拒了这份编配:' + str(result.get('note', ''))[:200])
        return {'ok': True, 'note': (result or {}).get('note', '已开弹')}

    @app.websocket('/browser/arrange/room-ws')
    async def room_ws(ws: WebSocket):
        """琴房页面自己开的通道:接 {type:'push'} 下发编配,页面执行完回 {type:'pushed', ok, note}。
        WebSocket 握手不带 Origin(和 bridge 的 /browser/ws 一样),所以这里只认会话 cookie。"""
        cookies = {}
        try:
            from http.cookies import SimpleCookie
            jar = SimpleCookie(); jar.load(ws.headers.get('cookie', ''))
            cookies = {k: v.value for k, v in jar.items()}
        except Exception:
            pass
        if not browser_auth({'origin': origin}, cookies):
            await ws.close(code=1008)
            return
        await ws.accept()
        clients.add(ws)
        app.state.room_push = lambda data: send_push(ws, data)
        try:
            while True:
                raw = await ws.receive_text()
                if len(raw) > 4096:
                    break
                try:
                    msg = json.loads(raw)
                except Exception:
                    continue
                if msg.get('type') == 'pushed':
                    st['last_push_result'] = {k: msg.get(k) for k in ('ok', 'note') if k in msg}
                    fut = st.get('ack')
                    if fut and not fut.done():
                        fut.set_result(st['last_push_result'])
        except Exception:
            pass
        finally:
            clients.discard(ws)
            if not clients:
                app.state.room_push = None

    return st

    return st
