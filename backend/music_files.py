"""Private recordings and explicitly authored scores. No lyric fields accepted."""
import asyncio,io,json,os,re,subprocess,wave,tempfile
from datetime import datetime
from pathlib import Path
from fastapi import HTTPException,Response
from fastapi.responses import FileResponse
from pydantic import BaseModel,ConfigDict,Field

class RecordingMeta(BaseModel):
    model_config=ConfigDict(extra='forbid')
    song_id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    upload_vocal:bool=False

class MusicFiles:
    async def save_audit(self,log):
        # Separate from recording begin/consent/audio: a failed WAV upload cannot hide the performance log.
        folder=self.safe(self.root/'recordings'/'journals');folder.mkdir(parents=True,exist_ok=True);self.private(folder,True)
        path=self.safe(folder/(log.session_id+'.json'));data=log.model_dump(exclude_none=True)
        async with self.locks.setdefault('log:'+log.session_id,asyncio.Lock()):
            def persist():
                if path.exists():
                    old=json.loads(path.read_text(encoding='utf-8'))
                    if old['song_id']!=data['song_id']:raise HTTPException(409,'log song changed')
                    if len(old['entries'])>len(data['entries']):return len(old['entries'])
                    if old['entries']!=data['entries'][:len(old['entries'])]:raise HTTPException(409,'log prefix changed')
                self.atomic(path,json.dumps(data,ensure_ascii=False).encode());return len(data['entries'])
            count=await asyncio.to_thread(persist)
        return {'saved_entries':count}
    def __init__(self,root,log_model,score_model):
        self.root=Path(root).resolve();self.log_model=log_model;self.score_model=score_model;self.locks={}
    def safe(self,path):
        if not path.resolve().is_relative_to(self.root):raise HTTPException(403,'path outside music directory')
        return path
    @staticmethod
    def private(path,directory=False):
        os.chmod(path,0o700 if directory else 0o600)
    def take(self,sid):
        if not re.fullmatch(r'[a-f0-9-]{36}',sid):raise HTTPException(422,'invalid session')
        index=self.root/'recordings'/'.index'/f'{sid}.json'
        if not index.exists():raise HTTPException(404,'recording not initialized')
        meta=json.loads(self.safe(index).read_text(encoding='utf-8'))
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]{1,80}/'+re.escape(sid),meta.get('relative','')):raise HTTPException(422,'invalid recording index')
        return self.safe(self.root/'recordings'/meta['relative']),meta
    def begin(self,sid,meta):
        if not re.fullmatch(r'[a-f0-9-]{36}',sid):raise HTTPException(422,'invalid session')
        index=self.safe(self.root/'recordings'/'.index'/f'{sid}.json');index.parent.mkdir(parents=True,exist_ok=True);self.private(index.parent,True)
        if index.exists():
            old=json.loads(index.read_text(encoding='utf-8'))
            if old['song_id']!=meta.song_id or old['upload_vocal']!=meta.upload_vocal:raise HTTPException(409,'recording permission or identity changed')
            return old
        relative=f"{datetime.now().strftime('%Y-%m-%d')}-{meta.song_id}/{sid}"
        dest=self.safe(self.root/'recordings'/relative);dest.mkdir(parents=True,exist_ok=True);self.private(dest.parent,True);self.private(dest,True)
        value={**meta.model_dump(),'relative':relative};self.atomic(index,json.dumps(value).encode());return value
    @staticmethod
    def atomic(path,data):
        fd,name=tempfile.mkstemp(prefix='.upload-',dir=path.parent)
        temp=Path(name)
        try:
            with os.fdopen(fd,'wb') as output:output.write(data)
            MusicFiles.private(temp);os.replace(temp,path)
        finally:
            if temp.exists():temp.unlink()
    async def upload(self,sid,name,request):
        folder,meta=self.take(sid)
        if name not in ('guitar.wav','vocal.wav','engine-log.json'):raise HTTPException(404,'unknown track')
        if name=='vocal.wav' and not meta['upload_vocal']:raise HTTPException(403,'vocal upload not authorized')
        limit=140*1024*1024 if name.endswith('.wav') else 8*1024*1024
        buf=bytearray()
        async for chunk in request.stream():
            buf.extend(chunk)
            if len(buf)>limit:raise HTTPException(413,'recording too large')
        if name.endswith('.wav'):
            try:
                with wave.open(io.BytesIO(buf),'rb') as w:
                    # 琴房页按本机 AudioContext 的采样率直录(44.1k/48k),不再强制降到 24k;上限仍是 20 分钟。
                    if w.getnchannels()!=1 or w.getsampwidth()!=2 or w.getframerate() not in (24000,44100,48000) or w.getnframes()>w.getframerate()*1201:raise ValueError()
                    if len(w.readframes(w.getnframes()))!=w.getnframes()*2:raise ValueError()
            except Exception:raise HTTPException(422,'expected mono 24kHz PCM16 WAV')
        else:
            try:
                model=self.log_model.model_validate_json(buf)
                if model.session_id!=sid or model.song_id!=meta['song_id']:raise ValueError()
                buf=bytearray(model.model_dump_json(exclude_none=True).encode())
            except Exception:raise HTTPException(422,'invalid or non-private engine log')
        async with self.locks.setdefault(sid,asyncio.Lock()):
            path=folder/name
            if (folder/'complete.json').exists():
                if not path.exists() or path.read_bytes()!=bytes(buf):raise HTTPException(409,'completed take is immutable')
            else:await asyncio.to_thread(self.atomic,path,bytes(buf))
        return {'saved':name}
    async def finish(self,sid):
        folder,meta=self.take(sid)
        async with self.locks.setdefault(sid,asyncio.Lock()):
            needed=['guitar.wav','engine-log.json']+(['vocal.wav'] if meta['upload_vocal'] else [])
            if any(not (folder/x).is_file() for x in needed):raise HTTPException(409,'tracks incomplete')
            if not (folder/'complete.json').exists():
                # 人声先整形再进混音:外放录的时候人声会被浏览器压得忽大忽小,原样叠上去就是那个毛病。
                leveled=folder/'vocal-leveled.wav'
                args=['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(folder/'guitar.wav')]
                if meta['upload_vocal']:args+=['-i',str(leveled),'-filter_complex','[0:a]volume=0.6[g];[g][1:a]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[out]','-map','[out]']
                # Authored offline guitar uses the centered dry + parallel room preset.
                offline=(folder/'render-result.json').exists()
                if offline:args+=['-ac','1','-ar','48000']
                args+=['-codec:a','libmp3lame','-b:a','192k' if offline else '128k','-f','mp3',str(folder/'mix.part')]
                def encode():
                    try:
                        if meta['upload_vocal']:
                            from vocal_level import level_file
                            level_file(folder/'vocal.wav',leveled)
                        if offline and not meta['upload_vocal']:
                            from room_mix import encode_room
                            mix_info=encode_room(folder/'guitar.wav',folder/'mix.part')
                            self.atomic(folder/'mix-settings.json',json.dumps(mix_info).encode())
                        else:subprocess.run(args,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=90)
                    finally:leveled.unlink(missing_ok=True)
                    self.private(folder/'mix.part');os.replace(folder/'mix.part',folder/'mix.mp3');self.atomic(folder/'complete.json',b'{"complete":true}')
                await asyncio.to_thread(encode)
            return {'path':str(folder),'files':needed+['mix.mp3']}
    def download(self,sid,name):
        folder,_=self.take(sid)
        if name not in ('guitar.wav','vocal.wav','engine-log.json','mix.mp3') or not (folder/name).is_file():raise HTTPException(404,'not found')
        return FileResponse(self.safe(folder/name),filename=name,headers={'Cache-Control':'private, no-store'})
    def list_recordings(self):
        # Album shelf: every completed take on this machine, oldest last.
        folder=self.root/'recordings'/'.index'
        if not folder.is_dir():return []
        out=[]
        for p in sorted(folder.glob('*.json')):
            try:
                meta=json.loads(self.safe(p).read_text(encoding='utf-8'))
                rel=meta.get('relative','')
                if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]{1,80}/'+re.escape(p.stem),rel):continue
                d=self.root/'recordings'/rel
                mix=d/'mix.mp3';complete=(d/'complete.json').is_file()
                duration=None
                if (d/'guitar.wav').is_file():
                    try:
                        with wave.open(str(d/'guitar.wav'),'rb') as w:duration=round(w.getnframes()/w.getframerate(),1)
                    except Exception:pass
                out.append({'sid':p.stem,'song_id':meta.get('song_id',''),'date':rel[:10],'complete':complete,'has_vocal':bool(meta.get('upload_vocal')),'duration_sec':duration,'mix_bytes':mix.stat().st_size if mix.is_file() else 0,'title':str(meta.get('title',''))[:60],'starred':bool(meta.get('starred'))})
            except Exception:continue
        return out
    def set_title(self,sid,title):
        if not re.fullmatch(r'[a-f0-9-]{36}',sid):raise HTTPException(422,'invalid session')
        t=' '.join(str(title).split())[:60]
        if not t:raise HTTPException(422,'empty title')
        index=self.safe(self.root/'recordings'/'.index'/f'{sid}.json')
        if not index.is_file():raise HTTPException(404,'recording not found')
        meta=json.loads(index.read_text(encoding='utf-8'))
        relative=meta.get('relative','')
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]{1,80}/'+re.escape(sid),relative):raise HTTPException(422,'invalid recording index')
        meta['title']=t;self.atomic(index,json.dumps(meta,ensure_ascii=False).encode());return {'sid':sid,'title':t}
    def set_star(self,sid,starred):
        if not re.fullmatch(r'[a-f0-9-]{36}',sid):raise HTTPException(422,'invalid session')
        index=self.safe(self.root/'recordings'/'.index'/f'{sid}.json')
        if not index.is_file():raise HTTPException(404,'recording not found')
        meta=json.loads(index.read_text(encoding='utf-8'))
        relative=meta.get('relative','')
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]{1,80}/'+re.escape(sid),relative):raise HTTPException(422,'invalid recording index')
        meta['starred']=bool(starred);self.atomic(index,json.dumps(meta,ensure_ascii=False).encode());return {'sid':sid,'starred':bool(starred)}
    def delete_take(self,sid):
        # 删除单个 take:session 目录+索引一并移除;take() 负责全部路径校验。
        import shutil
        folder,meta=self.take(sid)
        shutil.rmtree(self.safe(self.root/'recordings'/meta['relative']),ignore_errors=True)
        index=self.safe(self.root/'recordings'/'.index'/f'{sid}.json')
        index.unlink(missing_ok=True)
        return {'deleted':sid}
    def list_scores(self):
        folder=self.safe(self.root/'scores');folder.mkdir(parents=True,exist_ok=True);out=[]
        for p in sorted(folder.glob('*.json')):
            try:s=self.score_model.model_validate_json(self.safe(p).read_text(encoding='utf-8'));out.append({'id':s.id,'title':s.title or s.id,'bpm':s.bpm})
            except Exception:continue
        return out
    def save_score(self,raw):
        score=self.score_model.model_validate(raw);folder=self.safe(self.root/'scores');folder.mkdir(parents=True,exist_ok=True);path=self.safe(folder/(score.id+'.json'))
        if path.exists():
            history=folder/'revisions';history.mkdir(exist_ok=True);self.private(history,True);self.atomic(history/f'{score.id}-{datetime.now().strftime("%Y%m%d-%H%M%S-%f")}.json',path.read_bytes())
        self.atomic(path,score.model_dump_json(exclude_none=True,by_alias=True).encode());return {'song_id':score.id,'path':str(path),'note':'已保存；用户在页面选择原创谱并递出即可开始，演奏中的版本不变。'}
    def load_score(self,song_id):
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}',song_id):raise HTTPException(422,'invalid song id')
        path=self.safe(self.root/'scores'/(song_id+'.json'))
        if not path.is_file():raise HTTPException(404,'score not found')
        return self.score_model.model_validate_json(path.read_text(encoding='utf-8')).model_dump(exclude_none=True,by_alias=True)
