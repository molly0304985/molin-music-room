"""Standalone authenticated PWA + private MCP control API. No host-specific services."""
import base64,hashlib,hmac,os,re,time
from pathlib import Path
from http.cookies import SimpleCookie
from urllib.parse import urlsplit
from fastapi import Request,HTTPException
from fastapi.responses import Response,RedirectResponse
from starlette.staticfiles import StaticFiles
from bridge import make_app

ROOT=Path(__file__).resolve().parents[1]
STRICT_CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
def room_script_source():
    """R18 主页把整个应用内联在一个 <script> 里:按字节算 sha256,只放行这一段,不放开 unsafe-inline。"""
    try:data=(ROOT/'public'/'index.html').read_bytes()
    except OSError:return "'unsafe-inline'"
    m=re.search(rb'<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>',data,re.S|re.I)
    if not m:return "'unsafe-inline'"
    return "'sha256-%s'"%base64.b64encode(hashlib.sha256(m.group(1)).digest()).decode()
def create_app():
    secret=os.environ['GUITAR_BROWSER_KEY'];control=os.environ['GUITAR_CONTROL_KEY']
    origin=os.environ.get('GUITAR_ORIGIN','http://localhost:3072').rstrip('/')
    u=urlsplit(origin)
    if u.scheme not in ('http','https') or not u.netloc or u.path:raise ValueError('GUITAR_ORIGIN must be an origin without a path')
    if u.scheme!='https' and u.hostname not in ('localhost','127.0.0.1','::1'):raise ValueError('Remote deployment requires HTTPS')
    if len(secret)<32 or len(control)<32 or secret==control:raise ValueError('Use distinct random keys of at least 32 characters')
    if secret.startswith('replace-') or control.startswith('replace-'):raise ValueError('Replace example keys before starting')
    data=Path(os.environ.get('GUITAR_DATA_DIR',ROOT/'data')).resolve();data.mkdir(parents=True,exist_ok=True)
    os.environ.setdefault('GUITAR_MUSIC_ROOT',str(data/'music'))
    inner=make_app(str(data/'journal.sqlite3'),secret,control,origin,bool(os.environ.get('GUITAR_HANDOFF_URL')))
    # R18 琴房页:内联脚本按 hash 放行,样式和 blob worklet 放开;编曲接口要能连到别的 HTTPS 站点,
    # 也要能连本机接口(页面自己就允许 http://localhost 和 127.0.0.1,这里不放行会被 CSP 拦掉)。
    room_csp=("default-src 'self'; script-src 'self' %s; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"%room_script_source()).encode()
    strict_csp=STRICT_CSP.encode()
    def valid(cookies):
        try:
            exp,sig=cookies.get('guitar_session','').split('.',1)
            return int(exp)>time.time() and hmac.compare_digest(sig,hmac.new(secret.encode(),exp.encode(),hashlib.sha256).hexdigest())
        except (ValueError,TypeError):return False
    @inner.api_route('/guitar/session',methods=['GET','POST','DELETE'])
    async def session(request:Request):
        if request.method=='GET':return Response(status_code=204 if valid(request.cookies) else 401,headers={'Cache-Control':'no-store'})
        if request.headers.get('origin')!=origin:raise HTTPException(403,'origin mismatch')
        r=Response(status_code=204,headers={'Cache-Control':'no-store'})
        if request.method=='DELETE':r.delete_cookie('guitar_session',path='/guitar',secure=u.scheme=='https',httponly=True,samesite='strict');return r
        if not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+secret):raise HTTPException(401,'unauthorized')
        exp=str(int(time.time())+43200);sig=hmac.new(secret.encode(),exp.encode(),hashlib.sha256).hexdigest()
        r.set_cookie('guitar_session',exp+'.'+sig,path='/guitar',max_age=43200,secure=u.scheme=='https',httponly=True,samesite='strict');return r
    @inner.get('/')
    async def home():return RedirectResponse('/guitar/')
    @inner.get('/guitar')
    async def slash():return RedirectResponse('/guitar/')
    inner.mount('/guitar',StaticFiles(directory=ROOT/'public',html=True))
    public={'/guitar/','/guitar/index.html','/guitar/bootstrap.js','/guitar/style.css','/guitar/icon.svg','/guitar/manifest.webmanifest','/guitar/sw.js','/guitar/session','/guitar','/','/healthz','/guitar/albums.html','/guitar/albums.js','/guitar/albums.css'}
    async def app(scope,receive,send):
        if scope['type'] in ('http','websocket'):
            headers=dict(scope['headers']);path=scope['path']
            # MCP may use loopback while the browser uses a public HTTPS origin.
            # Control routes still require the separate bearer key in the bridge.
            if not path.startswith('/control/') and headers.get(b'host',b'').decode()!=u.netloc:
                if scope['type']=='websocket':await send({'type':'websocket.close','code':1008});return
                await Response(status_code=400)(scope,receive,send);return
            # 琴房 Agent 口(/guitar/api/arrange/*):Agent 用控制密钥、页面用会话 cookie,两条都要放进来;
            # 校验交给 room_agent 自己做,这里不再先按 cookie 挡一道。
            agent=path.startswith('/guitar/api/arrange')
            if path.startswith('/guitar/') and path not in public and not agent:
                cookies=SimpleCookie()
                try:cookies.load(headers.get(b'cookie',b'').decode())
                except Exception:pass
                if not valid({k:v.value for k,v in cookies.items()}):
                    if scope['type']=='websocket':await send({'type':'websocket.close','code':1008});return
                    await Response(status_code=401)(scope,receive,send);return
            if path.startswith('/guitar/api/'):
                scope={**scope,'path':'/browser/'+path[len('/guitar/api/'):],'raw_path':('/browser/'+path[len('/guitar/api/'):]).encode()}
            async def secure_send(message):
                if message['type']=='http.response.start':
                    csp=room_csp if path in ('/guitar/','/guitar/index.html') else strict_csp
                    message={**message,'headers':list(message.get('headers',[]))+[(b'cache-control',b'private, no-store'),(b'x-content-type-options',b'nosniff'),(b'referrer-policy',b'no-referrer'),(b'content-security-policy',csp)]}
                await send(message)
            await inner(scope,receive,secure_send)
        else:await inner(scope,receive,send)
    return app
def main():
    from dotenv import load_dotenv
    import uvicorn
    load_dotenv(ROOT/'.env')
    # 录音混音要调 ffmpeg;PATH 上的那个可能是坏的 shim,给了 GUITAR_FFMPEG 就用它所在的目录。
    ffmpeg=os.environ.get('GUITAR_FFMPEG')
    if ffmpeg:os.environ['PATH']=str(Path(ffmpeg).resolve().parent)+os.pathsep+os.environ.get('PATH','')
    uvicorn.run(create_app(),host=os.environ.get('GUITAR_HOST','127.0.0.1'),port=int(os.environ.get('GUITAR_PORT','3072')),access_log=False,ws_max_size=65536)
if __name__=='__main__':main()
