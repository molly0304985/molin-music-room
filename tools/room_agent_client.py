#!/usr/bin/env python3
"""琴房本机 Agent 客户端:给窗口里的林末用,不用她复制粘贴。

    python tools/room_agent_client.py state                     琴房连着没、有没有任务挂着
    python tools/room_agent_client.py job [--wait 120]          取她点「发送给 Agent」挂上的任务(可长轮询)
    python tools/room_agent_client.py reply <编配.json>         交编配,页面那边立刻读入
    python tools/room_agent_client.py play <编配.json>          直接喂给琴房并开弹(页面要开着且已登录)

编配 JSON 字段(和页面「读入回复」一样):
    title, bpm(40–200), chords("C | G/B | Am | F G",4/4,竖线分小节), instruments(["wood","piano","electric","bass"]),
    style("pick"|"soft"|"pulse"), transpose(-12..12), parts({"piano":[[1,4]]} 小节从 1 起),
    melody([[拍, "E5"/"F#4"/MIDI 21–108, 持续拍]],单声部,钢琴弹出来,不静音;写了 melody 就不用写 practiceNotes),
    practiceNotes(同上但是跟练模式用的,钢琴会被静音让人自己弹), practiceMode("piano"|"folk"|"pop"), vocalBeats
/play 会等页面回执:成功 200 {ok:true,note};编配被拒 422(原因在 detail 里);页面没开 409
控制密钥和地址从 .env 读(GUITAR_CONTROL_KEY / GUITAR_ORIGIN),不传参。
"""
import json, re, sys, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
env = (ROOT / '.env').read_text(encoding='utf-8') if (ROOT / '.env').exists() else ''
KEY = (re.search(r'^GUITAR_CONTROL_KEY=(.*)$', env, re.M) or [None, ''])[1].strip()
BASE = ((re.search(r'^GUITAR_ORIGIN=(.*)$', env, re.M) or [None, 'http://localhost:3072'])[1].strip().rstrip('/')) + '/guitar/api/arrange'


def call(path, method='GET', body=None, timeout=130):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw


def main(argv):
    if not argv or argv[0] in ('-h', '--help'):
        print(__doc__); return 0
    cmd, args = argv[0], argv[1:]
    if cmd == 'state':
        code, body = call('/state'); print(code, json.dumps(body, ensure_ascii=False, indent=1))
    elif cmd == 'job':
        wait = args[args.index('--wait') + 1] if '--wait' in args else '0'
        code, body = call('/job?wait=' + wait); print(code, json.dumps(body, ensure_ascii=False, indent=1))
    elif cmd == 'reply':
        data = json.loads(Path(args[0]).read_text(encoding='utf-8'))
        code, body = call('/reply', 'PUT', data); print(code, json.dumps(body, ensure_ascii=False))
    elif cmd == 'play':
        data = json.loads(Path(args[0]).read_text(encoding='utf-8'))
        code, body = call('/play', 'POST', data); print(code, json.dumps(body, ensure_ascii=False))
    else:
        print('不认识:', cmd); print(__doc__); return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
