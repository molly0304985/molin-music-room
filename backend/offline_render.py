"""Bounded, asynchronous authored-score rendering, independent of browser ownership."""
import asyncio,json,uuid
from pathlib import Path
from fastapi import HTTPException
from music_files import RecordingMeta

class OfflineRenderer:
    def __init__(self,files):
        self.files=files;self.tasks={}
    def start(self,song_id,style,energy,seed):
        if self.tasks:raise HTTPException(409,'已有离线渲染，请先等它完成')
        score=self.files.load_score(song_id)
        # Actual tempo and fermata duration is bounded by the compiler before rendering.
        sid=str(uuid.uuid4());self.files.begin(sid,RecordingMeta(song_id=song_id))
        folder,_=self.files.take(sid)
        self.files.atomic(folder/'render-input.json',json.dumps(dict(score=score,render_id=sid,style=style,energy=energy,seed=seed)).encode())
        self.files.atomic(folder/'render-status.json',b'{"status":"rendering"}')
        task=asyncio.create_task(self.run(sid,folder));self.tasks[sid]=task
        task.add_done_callback(lambda _:self.tasks.pop(sid,None))
        return {'render_id':sid,'status':'rendering','note':'无需打开前端；稍后用 score(action=status,render_id=...) 取结果，不必频繁查询。'}
    def status(self,sid):
        folder,_=self.files.take(sid);p=folder/'render-status.json'
        if not p.exists():raise HTTPException(404,'not an offline render')
        result=json.loads(p.read_text(encoding='utf-8'))
        if result['status']=='rendering' and sid not in self.tasks:
            result={'status':'failed','error':'服务重启中断，请重新 render'}
            self.files.atomic(p,json.dumps(result).encode())
        return {'render_id':sid,**result}
    async def run(self,sid,folder):
        proc=None
        try:
            proc=await asyncio.create_subprocess_exec('node',str(Path(__file__).with_name('render_score.mjs')),str(folder),stdout=asyncio.subprocess.DEVNULL,stderr=asyncio.subprocess.DEVNULL)
            await asyncio.wait_for(proc.wait(),180)
            if proc.returncode:raise RuntimeError('渲染失败，请检查谱和采样')
            for name in ('guitar.wav','engine-log.json','render-result.json'):self.files.private(folder/name)
            # Validate the renderer log through the same whitelist as uploaded logs.
            self.files.log_model.model_validate_json((folder/'engine-log.json').read_bytes())
            result=await self.files.finish(sid)
            meta=json.loads((folder/'render-result.json').read_text(encoding='utf-8'))
            self.files.atomic(folder/'render-status.json',json.dumps({'status':'completed',**result,**meta,'mp3_path':str(folder/'mix.mp3'),'note':'可用客户端附件能力发送 mp3_path；不会自动发送。'}).encode())
        except (Exception,asyncio.CancelledError):
            if proc and proc.returncode is None:proc.kill();await proc.wait()
            self.files.atomic(folder/'render-status.json',b'{"status":"failed","error":"Offline render failed or interrupted; retry render."}')
