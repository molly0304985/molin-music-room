"""Private guitar relay. Mirrors the browser's authoritative Session; never advances it."""
import asyncio, hashlib, hmac, json, os, sqlite3, time, uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
import httpx
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, ConfigDict, Field, model_validator
from music_files import MusicFiles,RecordingMeta
from offline_render import OfflineRenderer

EVENTS={'user_started_singing','user_stopped_for_long','section_started','user_resumed_singing','song_finished'}
Style=Literal['gentle_strum','normal_strum','fingerpick','open_strum','muted_strum']
class Strict(BaseModel): model_config=ConfigDict(extra='forbid')
from composition_schema import CHORD as CHORD_PATTERN,Note,Cresc,Texture,Dyn,AuthoredComposition,Arrangement
class HarmonyEdit(Strict):
    bar_offset:int=Field(ge=0,le=15,strict=True)
    chord_index:int=Field(ge=0,le=7,strict=True)
    chord:str=Field(max_length=20,pattern=CHORD_PATTERN)
class ProgressionChord(Strict):
    chord:str=Field(max_length=20,pattern=CHORD_PATTERN)
    beatLength:float=Field(ge=.25,le=6,allow_inf_nan=False)
class ProgressionBar(Strict):
    arrangement:Arrangement|None=None
    notes:list[Note]|None=Field(default=None,max_length=64)
    notes_mode:Literal['replace','overlay']='replace'
    texture:Texture|None=None
    dyn:Dyn|None=None
    cresc:Cresc|None=None
    bass:Literal['root','root5','approach','walk']|None=None
    tone:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    chords:list[ProgressionChord]=Field(min_length=1,max_length=8)
    @model_validator(mode='after')
    def four_beats(self):
        if abs(sum(c.beatLength for c in self.chords)-4)>1e-6:raise ValueError('每小节须为四拍')
        return self
class Intent(Strict):
    arrangement:Arrangement|None=None
    apply_at:Literal['next_phrase']
    style:Style|None=None
    energy:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    session_id:str|None=Field(default=None,min_length=1,max_length=80)
    target_phrase:int|None=Field(default=None,ge=0,strict=True)
    harmony:list[HarmonyEdit]|None=Field(default=None,min_length=1,max_length=128)
    progression:list[ProgressionBar]|None=Field(default=None,min_length=1,max_length=16)
    @model_validator(mode='after')
    def harmonic_target(self):
        if (self.harmony is not None or self.progression is not None or self.arrangement is not None) and (self.session_id is None or self.target_phrase is None):raise ValueError('和声意图必须绑定 session_id 与 target_phrase')
        if self.harmony is not None and self.progression is not None:raise ValueError('不能同时给 harmony 和 progression')
        if self.progression:
            bars=[]
            for i,b in enumerate(self.progression):
                beat=0;cs=[]
                for c in b.chords:cs.append({**c.model_dump(),'beatStart':beat});beat+=c.beatLength
                if any(n.fermata for n in b.notes or []):raise ValueError('即兴暂不支持延长记号')
                bars.append({**b.model_dump(exclude_none=True,by_alias=True),'index':i,'sectionId':'improv','phraseIndex':0,'chords':cs})
            AuthoredComposition.model_validate(dict(arrangement=self.arrangement,id='improv',key='C',bpm=60,timeSignature=[4,4],sections=[dict(id='improv',name='improv',startBar=0,endBar=len(bars)-1)],bars=bars))
        return self
class Start(Strict):
    arrangement:Arrangement|None=None
    seed:int=Field(default=42,ge=0,le=4294967295,strict=True)
    progression:list[ProgressionBar]|None=Field(default=None,min_length=1,max_length=16)
    @model_validator(mode='after')
    def opening(self):
        if self.progression:
            if self.song_id!='improv':raise ValueError('开场 progression 仅用于即兴')
            if self.bars_per_phrase is not None and len(self.progression)!=self.bars_per_phrase:raise ValueError('开场小节数不符')
            Intent.model_validate(dict(apply_at='next_phrase',session_id='opening',target_phrase=0,arrangement=self.arrangement,progression=[b.model_dump(exclude_none=True,by_alias=True) for b in self.progression]))
        return self
    bpm:float|None=Field(default=None,ge=40,le=200,allow_inf_nan=False)
    bars_per_phrase:int|None=Field(default=None,ge=1,le=16,strict=True)
    time_signature:tuple[Literal[4],Literal[4]]|None=None
    song_id:str=Field(min_length=1,max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    style:Style='gentle_strum'
    energy:float=Field(default=.32,ge=0,le=1,allow_inf_nan=False)
class Stop(Strict): style:Literal['natural']='natural'
class Fill(Strict):
    kind:Literal['tiny']='tiny'
    apply_at:Literal['phrase_end']='phrase_end'
class Hold(Strict):
    apply_at:Literal['phrase_end']='phrase_end'
class Tease(Strict):
    kind:Literal['sad_minor']='sad_minor'
    apply_at:Literal['phrase_end']='phrase_end'
class Wait(Strict):
    until_phrase:int|None=Field(default=None,ge=0,strict=True)
    session_id:str|None=Field(default=None,max_length=80)
    cursor:int=Field(default=0,ge=0,strict=True)
    timeoutMs:int=Field(default=12000,ge=0,le=60000,strict=True)
class Position(Strict):
    sectionId:str=Field(max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    phraseIndex:int=Field(ge=0,strict=True)
class Guitar(Strict):
    style:Style
    energy:float=Field(ge=0,le=1,allow_inf_nan=False)
    currentChord:str|None=Field(default=None,max_length=20,pattern=CHORD_PATTERN)
class PreviewChord(Strict):
    chordIndex:int=Field(ge=0,le=7,strict=True)
    chord:str=Field(max_length=20,pattern=CHORD_PATTERN)
    originalChord:str=Field(max_length=20,pattern=CHORD_PATTERN)
    beatLength:float=Field(ge=.25,le=6,allow_inf_nan=False)
class PreviewBar(Strict):
    barOffset:int=Field(ge=0,le=15,strict=True)
    chords:list[PreviewChord]=Field(min_length=1,max_length=8)
class PreviewPhrase(Strict):
    phraseIndex:int=Field(ge=0,strict=True)
    sectionId:str=Field(max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    mode:Literal['instrumental','vocal']
    bars:list[PreviewBar]=Field(min_length=1,max_length=16)
class Listening(Strict):
    enabled:bool
    active:bool
    longSilence:bool
    mode:Literal['instrumental','vocal']='vocal'
class PhraseAcoustics(Strict):
    phraseIndex:int=Field(ge=0,strict=True)
    duration_ms:int=Field(ge=0,strict=True)
    rms:float=Field(ge=0,le=1,allow_inf_nan=False)
    voiced_fraction:float=Field(ge=0,le=1,allow_inf_nan=False)
    pause_count:int=Field(ge=0,strict=True)
class State(Strict):
    sessionId:str=Field(max_length=80)
    songId:str=Field(max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    playback:Literal['idle','playing','vamping','paused','ending','ended']
    position:Position
    guitar:Guitar
    pendingIntent:Intent|None=None
    eventCursor:int=Field(ge=0,strict=True)
    listening:Listening|None=None
    harmony:list[PreviewPhrase]=Field(default_factory=list,max_length=3)
    mode:Literal['score','improv']='score'
    pendingIntents:list[Intent]=Field(default_factory=list,max_length=2)
    finishReason:Literal['score_end','user_stop','agent_stop']|None=None
    lastAcoustics:PhraseAcoustics|None=None
    pausedReason:Literal['connection','audio','manual']|None=None
    @model_validator(mode='after')
    def bounded_preview(self):
        indices=[p.phraseIndex for p in self.harmony]
        if len(set(indices))!=len(indices) or any(p<self.position.phraseIndex or p>self.position.phraseIndex+2 for p in indices):raise ValueError('只接受当前和未来两句的和声预览')
        return self
class Event(Strict):
    localSeq:int=Field(gt=0,strict=True)
    # V1 frames remain accepted during rollout; new clients emit only the V2 five.
    type:Literal['song_started','section_started','user_requested_wait','user_resumed','song_finished','user_started_singing','user_stopped_for_long','user_resumed_singing']
    session_id:str=Field(max_length=80)
    phrase:int=Field(ge=0,strict=True)
    section:str=Field(max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    timestamp:int=Field(ge=0,strict=True)
    reason:Literal['score_end','user_stop','agent_stop']|None=None


class ScoreChord(ProgressionChord):
    beatStart:float=Field(ge=0,lt=4,allow_inf_nan=False)
class ScoreBar(Strict):
    index:int=Field(ge=0,strict=True)
    sectionId:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    phraseIndex:int=Field(ge=0,strict=True)
    chords:list[ScoreChord]=Field(min_length=1,max_length=8)
class ScoreSection(Strict):
    id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    name:str=Field(max_length=100)
    startBar:int=Field(ge=0,strict=True)
    endBar:int=Field(ge=0,strict=True)
    mode:Literal['instrumental','vocal']='vocal'
class AuthoredScore(Strict):
    id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    title:str|None=Field(default=None,max_length=100)
    bpm:float=Field(ge=40,le=200,allow_inf_nan=False)
    key:str=Field(max_length=20,pattern=CHORD_PATTERN)
    timeSignature:tuple[Literal[4],Literal[4]]
    sections:list[ScoreSection]=Field(min_length=1,max_length=128)
    bars:list[ScoreBar]=Field(min_length=1,max_length=1024)
    @model_validator(mode='after')
    def validate_structure(self):
        supported=set(json.loads(Path(__file__).with_name('chords.json').read_text(encoding='utf-8')))
        sections={s.id:s for s in self.sections}
        if len(sections)!=len(self.sections):raise ValueError('重复段落')
        phrase=-1;length=0
        for i,b in enumerate(self.bars):
            sec=sections.get(b.sectionId)
            if b.index!=i or not sec or not(sec.startBar<=i<=sec.endBar) or b.phraseIndex not in (phrase,phrase+1) or (i==0 and b.phraseIndex!=0):raise ValueError('位置不连续')
            if i and b.sectionId!=self.bars[i-1].sectionId and b.phraseIndex==phrase:raise ValueError('新段落须新乐句')
            length=length+1 if phrase==b.phraseIndex else 1;phrase=b.phraseIndex
            if length>16:raise ValueError('每句最多16小节')
            beat=0
            for c in b.chords:
                if c.chord not in supported or abs(c.beatStart-beat)>1e-6:raise ValueError('不支持和弦或拍数不连续')
                beat+=c.beatLength
            if abs(beat-4)>1e-6:raise ValueError('四拍未填满')
        for sec in self.sections:
            if sec.endBar>=len(self.bars) or sec.startBar>sec.endBar or any(b.sectionId!=sec.id for b in self.bars[sec.startBar:sec.endBar+1]):raise ValueError('段落范围错误')
        return self
from composition_schema import AuthoredComposition as AuthoredScore

class ScoreRequest(Strict):
    action:Literal['list','save','get','render','status','schema']
    render_id:str|None=Field(default=None,pattern=r'^[a-f0-9-]{36}$')
    style:Literal['gentle_strum','normal_strum','open_strum','fingerpick','muted_strum']='gentle_strum'
    energy:float=Field(default=.32,ge=0,le=1,allow_inf_nan=False)
    seed:int=Field(default=42,ge=0,le=4294967295)
    song_id:str|None=Field(default=None,pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    score:AuthoredScore|None=None
    original:bool=False
class LogEntry(Strict):
    beat_times:list[float]|None=None
    decision:str|None=Field(default=None,max_length=40)
    variation:Literal['same','A_prime','contrast']|None=None
    change:str|None=Field(default=None,max_length=100)
    pitch:str|None=Field(default=None,max_length=8)
    bass_motion:Literal['pedal','alternate','approach','walk']|None=None
    duration_beats:float|None=None
    type:Literal['start','phrase_start','chord','intent','action','stop','pause','finished','acoustics','note','bar','arrangement']
    beat:float|None=None
    string:int|None=Field(default=None,ge=1,le=6)
    fret:int|None=Field(default=None,ge=0,le=19)
    midi:int|None=Field(default=None,ge=35,le=88)
    voice:Literal['bass','melody','inner']|None=None
    velocity:float|None=Field(default=None,ge=0,le=1)
    technique:Literal['h','p','sl','nh']|None=None
    dyn:Literal['pp','p','mp','mf','f','ff']|None=None
    texture:str|None=Field(default=None,max_length=24)
    frets:list[int]|None=None
    at_ms:float=Field(ge=0,allow_inf_nan=False)
    song_id:str|None=Field(default=None,pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    mode:Literal['score','improv']|None=None
    bpm:float|None=Field(default=None,ge=40,le=200)
    bars:int|None=None
    phrase:int|None=None
    phraseIndex:int|None=None
    section:str|None=Field(default=None,pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    style:Style|None=None
    energy:float|None=Field(default=None,ge=0,le=1)
    original:str|None=Field(default=None,pattern=CHORD_PATTERN)
    chord:str|None=Field(default=None,pattern=CHORD_PATTERN)
    bar:int|None=None
    status:Literal['queued','applied','rejected']|None=None
    target_phrase:int|None=None
    intent:Intent|None=None
    command_id:str|None=Field(default=None,max_length=80,pattern=r'^[a-zA-Z0-9_-]+$')
    reason:str|None=Field(default=None,max_length=80)
    action:Literal['fill','hold','tease']|None=None
    duration_ms:float|None=None
    rms:float|None=Field(default=None,ge=0,le=1)
    voiced_fraction:float|None=Field(default=None,ge=0,le=1)
    pause_count:int|None=None
class EngineLog(Strict):
    version:Literal[1]
    session_id:str=Field(pattern=r'^[a-f0-9-]{36}$')
    song_id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    sample_rate:Literal[24000,44100,48000]
    truncated:bool
    entries:list[LogEntry]=Field(max_length=100000)

class Hub:
    def __init__(self,path):
        # One uvicorn event loop owns all operations; cross-thread creation also permits TestClient.
        self.db=sqlite3.connect(path,check_same_thread=False);self.db.row_factory=sqlite3.Row
        self.db.executescript('''PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT,session TEXT,expires REAL,state TEXT,updated REAL,handoff TEXT);
        CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,session TEXT,local_seq INTEGER,body TEXT,UNIQUE(session,local_seq));
        CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,session TEXT,op TEXT,args TEXT,expires REAL,result TEXT);
        ''')
        self.condition=asyncio.Condition();self.ws=None;self.waiters={}
    def owner(self):return self.db.execute('SELECT * FROM owner WHERE id=1').fetchone()
    def cursor(self):return self.db.execute('SELECT COALESCE(MAX(seq),0) FROM events').fetchone()[0]
    def claim(self,token,session):
        old=self.owner();now=time.time()
        if old and old['expires']>now and old['token']!=token:
            state=json.loads(old['state']) if old['state'] else None
            if not state or state['playback']!='ended':raise ValueError('另一页仍持有吉他；关闭后最多等 45 秒再试')
        if old and old['token']==token:
            if old['session']!=session:raise ValueError('旧连接身份不匹配，请刷新重试')
            # Same owner may resume after its audio lease expired, unless replaced by another owner.
            self.db.execute('UPDATE owner SET expires=? WHERE id=1',(now+45,));self.db.commit();return old['session']
        sid=str(uuid.uuid4())
        self.db.execute('INSERT OR REPLACE INTO owner VALUES(1,?,?,?,?,?,?)',(token,sid,now+45,None,now,None));self.db.commit();return sid
    def renew(self,token):
        row=self.owner()
        if not row or row['token']!=token or row['expires']<=time.time():raise ValueError('吉他已释放，请重新递琴')
        self.db.execute('UPDATE owner SET expires=? WHERE id=1',(time.time()+45,));self.db.commit()
    async def ingest(self,token,raw,events):
        state=State.model_validate(raw);parsed=[Event.model_validate(e) for e in events]
        if len(parsed)>128:raise ValueError('事件包过大')
        async with self.condition:
            owner=self.owner()
            if not owner or owner['token']!=token or owner['expires']<=time.time() or owner['session']!=state.sessionId:raise ValueError('session 已过期')
            last=self.db.execute('SELECT COALESCE(MAX(local_seq),0) FROM events WHERE session=?',(state.sessionId,)).fetchone()[0]
            # Validate the complete batch before writing any of it.
            expected=last
            for event in parsed:
                if event.session_id!=state.sessionId:raise ValueError('错误 session 的事件')
                if event.localSeq<=last:
                    previous=self.db.execute('SELECT body FROM events WHERE session=? AND local_seq=?',(state.sessionId,event.localSeq)).fetchone()
                    if not previous or json.loads(previous[0])!=event.model_dump(exclude_none=True):raise ValueError('重复事件内容不一致')
                if event.localSeq>expected:
                    if event.localSeq!=expected+1:raise ValueError('事件序列存在缺口，等待补发')
                    expected=event.localSeq
            with self.db:
                for event in parsed:
                    if event.localSeq>last:self.db.execute('INSERT INTO events(session,local_seq,body) VALUES(?,?,?)',(event.session_id,event.localSeq,event.model_dump_json(exclude_none=True)))
                self.db.execute('UPDATE owner SET state=?,updated=? WHERE id=1',(state.model_dump_json(exclude_none=True),time.time()))
            self.condition.notify_all()
            return expected,self.cursor()
    def projection(self):
        row=self.owner()
        if not row:return {'connected':False,'session':None,'cursor':self.cursor()}
        return {'connected':bool(self.ws and row['expires']>time.time()),'stale':time.time()-row['updated']>8,'session':json.loads(row['state']) if row['state'] else None,'cursor':self.cursor()}
    async def events_after(self,cursor,timeout,until_phrase=None,session_id=None):
        deadline=asyncio.get_running_loop().time()+timeout/1000
        async with self.condition:
            while True:
                reached=False
                if until_phrase is not None:
                    state=self.projection();s=state.get('session')
                    if s and session_id and s['sessionId']!=session_id:raise HTTPException(409,'session已改变')
                    if s and s.get('mode')!='improv':raise HTTPException(422,'until_phrase仅用于即兴')
                    if s and not state.get('stale') and s['position']['phraseIndex']>=until_phrase:
                        reached=True
                current=self.cursor()
                if cursor>current:raise HTTPException(409,'cursor 超出 journal；请用 guitar.state 获取当前 cursor')
                rows=self.db.execute('SELECT seq,body FROM events WHERE seq>? ORDER BY seq LIMIT 128',(cursor,)).fetchall()
                if rows:
                    events=[]
                    for row in rows:
                        body=json.loads(row['body']);body.pop('localSeq',None)
                        if body['type'] in EVENTS:events.append({'seq':row['seq'],**body})
                    return {'events':events,'cursor':rows[-1]['seq'],'has_more':rows[-1]['seq']<current,'timeout':False}
                if reached:return {'events':[],'cursor':cursor,'has_more':False,'timeout':False,'phrase_reached':True}
                remaining=deadline-asyncio.get_running_loop().time()
                if remaining<=0:return {'events':[],'cursor':cursor,'has_more':False,'timeout':True}
                try:await asyncio.wait_for(self.condition.wait(),remaining)
                except asyncio.TimeoutError:return {'events':[],'cursor':cursor,'has_more':False,'timeout':True}
    async def command(self,op,args):
        row=self.owner();state=json.loads(row['state']) if row and row['state'] else None
        if not self.ws or not row or row['expires']<=time.time() or time.time()-row['updated']>8 or not state:raise HTTPException(409,'请让用户先在页面递出吉他；当前没有新鲜的本地 Runtime')
        if op=='start' and (state['songId']!=args['song_id'] or state['playback']!='idle'):raise HTTPException(409,'song_id 不符或 session 已开始；不能重复启动')
        if op=='intent' and state['playback'] not in ['playing','vamping','paused']:raise HTTPException(409,'当前 session 不接受意图')
        if op in ['fill','hold','tease'] and state['playback']!='playing':raise HTTPException(409,'演奏中才接受表情动作')
        args={k:v for k,v in args.items() if v is not None}
        payload={'type':'command','id':str(uuid.uuid4()),'sessionId':row['session'],'op':op,'args':({'intent':args} if op=='intent' else {k:v for k,v in args.items() if k!='song_id'})}
        with self.db:self.db.execute('INSERT INTO commands VALUES(?,?,?,?,?,NULL)',(payload['id'],row['session'],op,json.dumps(payload['args']),time.time()+30))
        future=asyncio.get_running_loop().create_future();self.waiters[payload['id']]=future
        try:
            await self.ws.send_json(payload)
            try:return await asyncio.wait_for(asyncio.shield(future),8)
            except asyncio.TimeoutError:return {'status':'pending','command_id':payload['id'],'note':'命令已提交，尚未收到音频线程确认；不要重复 start，可查看 state'}
        except (RuntimeError,WebSocketDisconnect):raise HTTPException(409,'连接中断；命令可能仍在等待确认，请勿重复 start')
        finally:self.waiters.pop(payload['id'],None)
    async def acknowledge(self,token,raw):
        owner=self.owner();row=self.db.execute('SELECT * FROM commands WHERE id=?',(str(raw.get('id','')),)).fetchone()
        if not owner or owner['token']!=token or not row or row['session']!=owner['session']:raise ValueError('无效命令确认')
        result={'status':'applied' if raw.get('ok') is True else 'rejected','command_id':row['id']}
        if not raw.get('ok'):result['note']=str(raw.get('error','命令未执行'))[:160]
        with self.db:self.db.execute('UPDATE commands SET result=? WHERE id=?',(json.dumps(result),row['id']))
        pending=self.waiters.get(row['id'])
        if pending and not pending.done():pending.set_result(result)
    async def redeliver(self):
        row=self.owner()
        for cmd in self.db.execute('SELECT * FROM commands WHERE session=? AND result IS NULL AND expires>?',(row['session'],time.time())).fetchall():
            await self.ws.send_json({'type':'command','id':cmd['id'],'sessionId':cmd['session'],'op':cmd['op'],'args':json.loads(cmd['args'])})

def make_app(db_path,secret,control_key,origin,handoff_enabled=False):
    if not secret or not control_key:raise ValueError('Missing service authentication')
    files=MusicFiles(os.environ.get('GUITAR_MUSIC_ROOT','./data/music'),EngineLog,AuthoredScore)
    renderer=OfflineRenderer(files)
    hub=Hub(db_path)
    @asynccontextmanager
    async def lifespan(app):
        try:yield
        finally:
            tasks=list(renderer.tasks.values())
            for task in tasks:task.cancel()
            if tasks:await asyncio.gather(*tasks,return_exceptions=True)
            hub.db.close()
    app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan);app.state.hub=hub
    def browser_auth(headers,cookies):
        if headers.get('origin')!=origin:return False
        try:
            exp,sig=cookies.get('guitar_session','').split('.',1)
            return int(exp)>=time.time() and hmac.compare_digest(sig,hmac.new(secret.encode(),exp.encode(),hashlib.sha256).hexdigest())
        except (ValueError,TypeError):return False
    def control(request):
        if not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+control_key):raise HTTPException(401,'unauthorized')
    @app.get('/healthz')
    async def health():return {'ok':True,'version':'stringhand-0.2.0','handoff_enabled':handoff_enabled}
    @app.websocket('/browser/ws')
    async def ws_endpoint(ws:WebSocket):
        if not browser_auth(ws.headers,ws.cookies):await ws.close(code=1008);return
        await ws.accept();token=None
        try:
            hello=await asyncio.wait_for(ws.receive_json(),12)
            if hello.get('type')!='hello' or not isinstance(hello.get('owner'),str) or len(hello['owner'])>80:raise ValueError('无效连接身份')
            token=hello['owner'];sid=hub.claim(token,hello.get('sessionId'))
            old=hub.ws;hub.ws=ws
            if old and old is not ws:await old.close(code=1012)
            await ws.send_json({'type':'hello','sessionId':sid,'cursor':hub.cursor()});await hub.redeliver()
            while True:
                raw=await ws.receive_text()
                if len(raw)>65536:raise ValueError('数据包过大')
                data=json.loads(raw)
                if data.get('type')=='heartbeat':hub.renew(token);await ws.send_json({'type':'lease','nonce':str(data.get('nonce',''))[:80]})
                elif data.get('type')=='snapshot':
                    seq,cursor=await hub.ingest(token,data.get('state'),data.get('events',[]));await ws.send_json({'type':'ack','localSeq':seq,'cursor':cursor})
                elif data.get('type')=='command_ack':await hub.acknowledge(token,data)
                elif data.get('type')=='release':
                    # Browser sends only after AudioContext.close() resolves.
                    row=hub.owner()
                    if row and row['token']==token:
                        with hub.db:hub.db.execute('UPDATE owner SET expires=0 WHERE id=1')
                    break
                else:raise ValueError('不支持的浏览器操作')
        except WebSocketDisconnect:pass
        except Exception as exc:
            try:await ws.send_json({'type':'error','message':str(exc)[:180] if isinstance(exc,ValueError) else '连接失败，请重新递琴','fatal':True});await ws.close(code=1008)
            except Exception:pass
        finally:
            if hub.ws is ws:hub.ws=None
    @app.post('/browser/handoff')
    async def handoff(request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        raw=await request.json();row=hub.owner()
        if not row or raw!={'owner':row['token'],'sessionId':row['session']} or row['expires']<=time.time() or not row['state']:raise HTTPException(409,'吉他尚未就绪')
        if not handoff_enabled:return {'delivered':False,'note':'吉他已就绪；请在 Agent 客户端用 guitar.state 查看，再用 guitar.start 开始。'}
        if row['handoff']:return {'delivered':row['handoff']=='sent','note':'这一把吉他已经递出，请等待Agent。'}
        # At-most-once dispatch across retries. An ambiguous network failure is never resent automatically.
        with hub.db:hub.db.execute("UPDATE owner SET handoff='sending' WHERE id=1")
        state=json.loads(row['state'])
        text=f"用户把吉他递给你了。song_id={state['songId']}。用户的浏览器已经解锁本地音频；用 guitar.start 开始，用 guitar.state 或 guitar.wait 返回的 state 读取当前和弦及未来两句 harmony；用 guitar.intent 在 next_phrase 调整弹法、力度或同根和声颜色。和声替换必须带 session_id、target_phrase 和 harmony 槽位列表（bar_offset、chord_index、chord）；可作用下一句或下两句，错过会拒绝，落拍仍由本地负责。前奏间奏自动演奏，不需要用户开口解锁。可以用 guitar.fill(kind=tiny)、guitar.hold、guitar.tease(kind=sad_minor) 在 phrase_end 加一次表情动作。页面可选本地听唱：开唱轻降音量、长停唱等待、重唱恢复都由 Runtime 自动执行；声音活动不是歌词识别。无需守拍或逐小节调用；你思考时吉他会继续。用 guitar.wait 等待压缩后的开唱、长停、重唱、段落和结束事件，使用返回 cursor，不要频繁查询。guitar.stop(style=natural) 自然收尾。mode=improv 时用 intent.progression 提交完整下一句和弦（不限根音，每小节4拍，可含 notes/texture/dyn/cresc），未交则连旋律织体一起重复上一句。即兴开弹可传 bpm、bars_per_phrase、time_signature=[4,4]，可用 wait(until_phrase=N,session_id=...) 等到目标句，仍只排未来两句。state.lastAcoustics 提供最近完成乐句的四项声学数。style 支持 muted_strum。原创谱可用 guitar.score 保存，私人歌词不上传。录音在用户授权后上传到 ./data/music/recordings，含吉他、人声、混音和演奏日志；不含歌词。歌词只在用户页面显示，不需要索取。"
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response=await client.post(os.environ['GUITAR_HANDOFF_URL'],headers=({'Authorization':'Bearer '+os.environ['GUITAR_HANDOFF_TOKEN']} if os.environ.get('GUITAR_HANDOFF_TOKEN') else {}),json={'text':text});response.raise_for_status()
            with hub.db:hub.db.execute("UPDATE owner SET handoff='sent' WHERE id=1")
            return {'delivered':True,'note':'吉他已递给Agent，等他拨响第一根弦。'}
        except Exception:raise HTTPException(502,'递琴回执不确定；未自动重发，可在 Agent 客户端确认')
    @app.get('/control/state')
    async def state(request:Request):
        control(request);return {**hub.projection(),'capabilities':{'styles':['gentle_strum','normal_strum','open_strum','fingerpick','muted_strum'],'intent_horizon':2,'improv':True,'score_upload':True}}
    @app.post('/control/start')
    async def start(body:Start,request:Request):control(request);return await hub.command('start',body.model_dump(exclude_none=True,by_alias=True))
    @app.post('/control/intent')
    async def intent(body:Intent,request:Request):
        control(request)
        if body.style is None and body.energy is None and body.harmony is None and body.progression is None and body.arrangement is None:raise HTTPException(422,'意图不能为空')
        return await hub.command('intent',body.model_dump(exclude_none=True,by_alias=True))
    @app.post('/control/stop')
    async def stop(body:Stop,request:Request):control(request);return await hub.command('stop',{})
    @app.post('/control/fill')
    async def fill(body:Fill,request:Request):control(request);return await hub.command('fill',body.model_dump())
    @app.post('/control/hold')
    async def hold(body:Hold,request:Request):control(request);return await hub.command('hold',body.model_dump())
    @app.post('/control/tease')
    async def tease(body:Tease,request:Request):control(request);return await hub.command('tease',body.model_dump())
    @app.post('/control/wait')
    async def wait(body:Wait,request:Request):
        control(request)
        result=await hub.events_after(body.cursor,body.timeoutMs,body.until_phrase,body.session_id)
        result['state']=hub.projection()
        return result
    @app.post('/control/score')
    async def authored(body:ScoreRequest,request:Request):
        control(request)
        if body.action=='schema':return {'schema':AuthoredScore.model_json_schema(by_alias=True),'guide':'docs/SCORE.md','beat_unit':'quarter note','index_base':0}
        if body.action=='render' and body.song_id:return renderer.start(body.song_id,body.style,body.energy,body.seed)
        if body.action=='status' and body.render_id:return renderer.status(body.render_id)
        if body.action=='list':return {'scores':files.list_scores()}
        if body.action=='get' and body.song_id:return files.load_score(body.song_id)
        if body.action=='save' and body.original and body.score:return files.save_score(body.score.model_dump(by_alias=True))
        raise HTTPException(422,'save 需要 original=true 和无歌词的原创 score；get 需要 song_id')
    @app.get('/browser/scores')
    async def browser_scores(request:Request):
        if not browser_auth({**request.headers,'origin':request.headers.get('origin',origin)},request.cookies):raise HTTPException(401,'unauthorized')
        return {'scores':files.list_scores()}
    @app.get('/browser/scores/{song_id}')
    async def browser_score(song_id:str,request:Request):
        if not browser_auth({**request.headers,'origin':request.headers.get('origin',origin)},request.cookies):raise HTTPException(401,'unauthorized')
        return files.load_score(song_id)
    @app.put('/browser/recordings/{sid}/log')
    async def recording_log(sid:str,body:EngineLog,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        if body.session_id!=sid:raise HTTPException(422,'session mismatch')
        return await files.save_audit(body)
    @app.post('/browser/recordings/{sid}/begin')
    async def recording_begin(sid:str,body:RecordingMeta,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        return files.begin(sid,body)
    @app.put('/browser/recordings/{sid}/{name}')
    async def recording_upload(sid:str,name:str,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        return await files.upload(sid,name,request)
    @app.post('/browser/recordings/{sid}/finish')
    async def recording_finish(sid:str,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        return await files.finish(sid)
    @app.get('/browser/recordings/{sid}/{name}')
    async def recording_download(sid:str,name:str,request:Request):
        if not browser_auth({**request.headers,'origin':request.headers.get('origin',origin)},request.cookies):raise HTTPException(401,'unauthorized')
        return files.download(sid,name)
    @app.get('/browser/recordings')
    async def recordings_list(request:Request):
        # Album shelf (茉林琴房): list every take on this machine.
        if not browser_auth({**request.headers,'origin':request.headers.get('origin',origin)},request.cookies):raise HTTPException(401,'unauthorized')
        return {'recordings':files.list_recordings()}
    @app.post('/browser/recordings/{sid}/title')
    async def recordings_title(sid:str,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        try:payload=await request.json()
        except Exception:raise HTTPException(422,'invalid json')
        return files.set_title(sid,payload.get('title',''))
    @app.post('/browser/recordings/{sid}/star')
    async def recordings_star(sid:str,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        try:payload=await request.json()
        except Exception:raise HTTPException(422,'invalid json')
        return files.set_star(sid,bool(payload.get('starred')))
    @app.delete('/browser/recordings/{sid}')
    async def recordings_delete(sid:str,request:Request):
        if not browser_auth(request.headers,request.cookies):raise HTTPException(401,'unauthorized')
        return files.delete_take(sid)
    # 琴房本机 Agent 编曲口(2026-12-19):页面把任务挂到这里,Agent 取走、交回编配
    from room_agent import install as install_room_agent
    app.state.room_agent=install_room_agent(app,control_key,browser_auth,origin)
    return app

if __name__=='__main__':
    from server import main
    main()
