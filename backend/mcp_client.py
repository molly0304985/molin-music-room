"""Nine high-level tools. Beat timing remains local; recordings require user consent."""
import os
from pathlib import Path
from typing import Literal
import httpx
from mcp.server.fastmcp import FastMCP
from pydantic import BaseModel,ConfigDict,Field

class HarmonyEdit(BaseModel):
    model_config=ConfigDict(extra='forbid')
    bar_offset:int=Field(ge=0,le=15,description='预览中的 barOffset，目标乐句内从0开始的小节序号')
    chord_index:int=Field(ge=0,le=7,description='预览中的 chordIndex，原有和弦槽位；不能指定落拍')
    chord:str=Field(max_length=20,description='同根替换和弦，例如 Cmaj7、Gsus4、Am。使用升号；不改变原槽位时长。')

class ProgressionChord(BaseModel):
    model_config=ConfigDict(extra='forbid')
    chord:str=Field(max_length=20)
    beatLength:float=Field(ge=.25,le=4)
class ProgressionBar(BaseModel):
    arrangement:dict|None=None
    model_config=ConfigDict(extra='forbid')
    notes:list[dict]|None=None
    notes_mode:Literal['replace','overlay']='replace'
    texture:str|None=None
    dyn:str|None=None
    cresc:dict|None=None
    bass:str|None=None
    tone:float|None=None
    chords:list[ProgressionChord]

def key():
    value=os.environ.get('GUITAR_CONTROL_KEY')
    if not value:raise RuntimeError('Set GUITAR_CONTROL_KEY in the MCP server environment')
    return value

mcp=FastMCP('guitar',instructions='吉他音频由用户设备本地运行。只控制乐句意图，不守拍、不轮询节拍、不索取私人歌词或完整曲谱。start 后即使你思考20秒仍会连续演奏。wait 使用返回的 cursor，12秒或更长等待；没有事件可以 timeout，不要每1至3秒查询。state/wait.state 是本地权威 Session 的有限投影，含当前和弦及当前和未来两句的和声骨架；可用 intent 的 session_id、target_phrase、harmony 提前为未来两句做同根换色；即兴 mode=improv 可交完整 progression，不限根音，不能改变落拍；stale 时不可推测当前位置。自然结束使用 stop(style="natural")。若用户不在前端，可用 score 的 save/render/status 在 VPS 离线演奏自己的原创谱，完成后得到 mp3_path，再用客户端附件能力发送；此流程不调用 start，不占用用户 session。V2 的 fill/hold/tease 在乐句末执行，不需要自行选音符。前奏间奏按 instrumental 标记自动演奏；演唱段的开唱轻降音量、长停唱进入 vamp、重新开唱恢复均由本地自动完成；声音活动不是歌词或语义识别。wait 仅返回 user_started_singing/user_stopped_for_long/section_started/user_resumed_singing/song_finished；事件已压缩，session.listening 反映当前状态。')
Style=Literal['gentle_strum','normal_strum','fingerpick','open_strum','muted_strum']
async def call(name,body=None):
    async with httpx.AsyncClient(base_url=os.environ.get('GUITAR_CONTROL_URL','http://localhost:3072'),headers={'Authorization':'Bearer '+key()},timeout=70) as client:
        response=await client.get('/control/state') if name=='state' else await client.post('/control/'+name,json=body)
        if response.status_code>=400:raise ValueError(response.json().get('detail','吉他请求失败'))
        return response.json()
@mcp.tool(name='start')
async def start(song_id:str,style:Style='gentle_strum',energy:float=.32,bpm:float|None=None,bars_per_phrase:int|None=None,time_signature:list[int]|None=None,progression:list[ProgressionBar]|None=None,arrangement:dict|None=None,seed:int=42)->dict:
    """arrangement 自动编配，seed 固定随机种子；见 docs/ARRANGEMENT.md。建议先写好第一句，再 start(progression=[...]) 一起开弹，避免默认C重复等编配。progression格式同intent、长度等于bars_per_phrase；它直接是第0句，没有后续意图就重复它。即兴可指定 bpm(40–200)、bars_per_phrase(1–16)、time_signature=[4,4]，用户仅递琴即可。开始用户已在页面递出的歌曲或即兴 session（song_id 从 state 读取）。仅 idle 可开始；不索取私人曲谱。"""
    return await call('start',dict(arrangement=arrangement,seed=seed,song_id=song_id,style=style,energy=energy,bpm=bpm,bars_per_phrase=bars_per_phrase,time_signature=time_signature,progression=[b.model_dump(exclude_none=True) for b in progression] if progression is not None else None))
@mcp.tool(name='intent')
async def intent(apply_at:Literal['next_phrase'],style:Style|None=None,energy:float|None=None,session_id:str|None=None,target_phrase:int|None=None,harmony:list[HarmonyEdit]|None=None,progression:list[ProgressionBar]|None=None,arrangement:dict|None=None)->dict:
    """为 N+1 或 N+2 提前排整句，session_id/target_phrase 绑定，不改当前句，错过即拒。谱模式 harmony=[{bar_offset:0,chord_index:0,chord:'Cmaj7'}] 只做同根换色，单句有效。即兴 mode=improv 时 progression=[{chords:[{chord:'Am7',beatLength:4}]},...] 交完整一句，条数等于每句小节数，每小节四拍；根音不限。即兴没交新句就重复上一句。progression 的小节可含 notes=[{beat,string,fret,dur,voice,vel,ring,pm,technique,tone}]、notes_mode=overlay、texture、dyn、cresc（from/to 为句内小节索引）；即兴仍固定4/4，不支持 rit/fermata。两个未来句独立保存，互不覆盖；没交就连旋律织体一起重复，不算失败。支持 muted_strum 等五种 style；style/energy 持续。"""
    return await call('intent',dict(arrangement=arrangement,apply_at=apply_at,style=style,energy=energy,session_id=session_id,target_phrase=target_phrase,harmony=[h.model_dump() for h in harmony] if harmony is not None else None,progression=[b.model_dump(exclude_none=True) for b in progression] if progression is not None else None))
@mcp.tool(name='wait')
async def wait(cursor:int=0,timeoutMs:int=12000,until_phrase:int|None=None,session_id:str|None=None)->dict:
    """即兴可传 until_phrase=N、session_id 等到目标句，返回 phrase_reached=true；期间有正常事件也可提前返回，使用 state 对照。没有逐句journal事件。等待 cursor 之后的五类有意义事件；使用返回 cursor 继续，允许超时。返回 state 含最新当前和弦、当前句与未来两句和声预览；没有逐拍事件。state.stale 为真时勿据其编排。"""
    return await call('wait',dict(cursor=cursor,timeoutMs=timeoutMs,until_phrase=until_phrase,session_id=session_id))
@mcp.tool(name='state')
async def state()->dict:
    """读取本地权威 Session：当前和弦 currentChord、当前句和未来两句 harmony（原和弦/已排和弦、barOffset、chordIndex、拍长）、状态、cursor 及 lastAcoustics（最近演唱乐句的 duration_ms/rms/voiced_fraction/pause_count）。你可据此用 intent 为未来两句做同根和声换色；即兴模式可用 progression 自由换和弦，无需守拍。没有歌词、曲名、段落显示名或整谱；stale 时先等连接恢复。"""
    return await call('state')
@mcp.tool(name='stop')
async def stop(style:Literal['natural']='natural')->dict:
    """在安全边界做最后一次轻扫弦并自然释放，不拔掉 AudioContext。"""
    return await call('stop',dict(style=style))
@mcp.tool(name='fill')
async def fill(kind:Literal['tiny']='tiny',apply_at:Literal['phrase_end']='phrase_end')->dict:
    """在乐句末加一次短小填花，具体音符由本地规则决定；每次只排一个表情动作。"""
    return await call('fill',dict(kind=kind,apply_at=apply_at))
@mcp.tool(name='hold')
async def hold(apply_at:Literal['phrase_end']='phrase_end')->dict:
    """乐句末最后一拍轻扫并让和弦悬住，自然衰减，不改变 Score 进度、不无限延音。"""
    return await call('hold',dict(apply_at=apply_at))
@mcp.tool(name='tease')
async def tease(kind:Literal['sad_minor']='sad_minor',apply_at:Literal['phrase_end']='phrase_end')->dict:
    """在乐句末短暂用同根小和弦逗一下，下一乐句回到原谱，不改变歌曲调性。"""
    return await call('tease',dict(kind=kind,apply_at=apply_at))
@mcp.tool(name='score')
async def score(action:Literal['list','save','get','render','status','schema'],song_id:str|None=None,score:dict|None=None,original:bool=False,render_id:str|None=None,style:Style='gentle_strum',energy:float=.32,seed:int=42)->dict:
    """原创指弹谱与离线渲染。先 schema 读取完整JSON格式（无歌词），指南 docs/SCORE.md。save(original=true,score=...) 保存，get/list取回改稿；render(song_id,style,energy,seed) 后稍后 status(render_id) 取 mp3_path，可用客户端附件发送，无需前端。V3 支持 notes逐音（string1高E，fret0–19，beat/dur四分音符单位，voice bass/melody/inner）、overlay、分段style/energy/bpm/拍号、dyn/cresc/rit/fermata、frets、降号/扩展/斜杠和弦、tuning/capo、九种texture、pm/h/p/sl/nh/tone。离线48kHz、多力度RR、轻房间混响立体声；arrangement 可补旋律、低音与内声部；写死声部保留，实时与离线共用编译器。见 docs/ARRANGEMENT.md；即兴可提交 notes/texture/dyn，仍4/4和未来两句。最长20分钟作品，后台渲染，不占现场session。"""
    return await call('score',dict(action=action,song_id=song_id,score=score,original=original,render_id=render_id,style=style,energy=energy,seed=seed))
if __name__=='__main__':mcp.run(transport='stdio')

