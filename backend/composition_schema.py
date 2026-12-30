"""Strict, lyric-free authored composition format. Quarter-note beat units."""
from typing import Literal
from pydantic import BaseModel,ConfigDict,Field,model_validator

class Strict(BaseModel):model_config=ConfigDict(extra='forbid',populate_by_name=True)
Style=Literal['gentle_strum','normal_strum','open_strum','muted_strum','fingerpick']
Texture=Literal['travis','monotonic','arp_pima','arp_pimi','arp_pimami','block','sparse','waltz','barcarolle']
Dyn=Literal['pp','p','mp','mf','f','ff']
CHORD=r'^[A-G][#b]?(?:maj9|maj7|m7b5|dim7|7sus4|sus2|sus4|add9|m6|m7|m|6|7|9|aug)?(?:/[A-G][#b]?)?$'
TUNINGS={'standard':[40,45,50,55,59,64],'drop_d':[38,45,50,55,59,64],'dadgad':[38,45,50,55,57,62],'open_d':[38,45,50,54,57,62],'open_g':[38,43,50,55,59,62]}
class Cresc(Strict):
    from_:int=Field(alias='from',ge=0);to:int=Field(ge=0);target:Dyn
class Rit(Strict):
    from_:int=Field(alias='from',ge=0);to:int=Field(ge=0);target_bpm:float=Field(ge=40,le=200,allow_inf_nan=False)
class PitchNote(Strict):
    bar:int=Field(default=0,ge=0,le=1023,strict=True)
    beat:float=Field(ge=0,allow_inf_nan=False)
    dur:float=Field(gt=0,le=32,allow_inf_nan=False)
    pitch:str|int
    vel:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    phrase_accent:float|None=Field(default=None,ge=0.5,le=1.5,allow_inf_nan=False)
    ring:bool=False
    @model_validator(mode='after')
    def pitch_valid(self):
        import re
        if not (type(self.pitch)==int and 35<=self.pitch<=88 or isinstance(self.pitch,str) and re.fullmatch(r'[A-G][#b]?[1-6]',self.pitch)):raise ValueError('pitch须为音名或MIDI35–88')
        return self
class Region(Strict):
    bar:int=Field(default=0,ge=0,le=1023,strict=True)
    beat:float=Field(ge=0,allow_inf_nan=False)
    dur:float=Field(gt=0,le=32,allow_inf_nan=False)
class Arrangement(Strict):
    bass_motion:Literal['pedal','alternate','approach','walk']|None=None
    upper_motion:Literal['arpeggio','chord_melody','counterline','sparse','drone','open_resonance']|None=None
    density:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    variation:Literal['same','A_prime','contrast']|None=None
    ornament:Literal['none','light','expressive']|None=None
    melody:list[PitchNote]|None=Field(default=None,max_length=1024)
    melody_targets:list[PitchNote]|None=Field(default=None,max_length=1024)
    breath:list[Region]|None=Field(default=None,max_length=1024)
    fill:list[Region]|None=Field(default=None,max_length=1024)
    humanize:bool=False
    @model_validator(mode='after')
    def exclusive(self):
        if self.melody is not None and self.melody_targets is not None:raise ValueError('melody和melody_targets二选一')
        return self
class Performance(Strict):
    arrangement:Arrangement|None=None
    style:Style|None=None
    energy:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    texture:Texture|None=None
    bass:Literal['root','root5','approach','walk']|None=None
    tone:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    dyn:Dyn|None=None
    cresc:Cresc|None=None
    rit:Rit|None=None
class Note(Strict):
    beat:float=Field(ge=0,allow_inf_nan=False)
    pitch:str|int|None=None
    string:int|None=Field(default=None,ge=1,le=6,strict=True)
    fret:int|None=Field(default=None,ge=0,le=19,strict=True)
    dur:float=Field(gt=0,le=32,allow_inf_nan=False)
    voice:Literal['bass','melody','inner']='inner'
    vel:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    phrase_accent:float|None=Field(default=None,ge=0.5,le=1.5,allow_inf_nan=False)
    ring:bool=False
    fermata:bool=False
    pm:bool=False
    technique:Literal['h','p','sl','nh']|None=None
    from_pitch:str|int|None=None
    from_fret:int|None=Field(default=None,ge=0,le=19,strict=True)
    tone:float|None=Field(default=None,ge=0,le=1,allow_inf_nan=False)
    @model_validator(mode='after')
    def location(self):
        if self.technique=='sl' and self.from_fret is None and self.from_pitch is None:raise ValueError('滑音须有from_fret或from_pitch')
        if self.from_pitch is not None:PitchNote(beat=self.beat,dur=self.dur,pitch=self.from_pitch)
        if self.pitch is not None:
            PitchNote(beat=self.beat,dur=self.dur,pitch=self.pitch)
            if self.string is not None or self.fret is not None or self.technique=='nh':raise ValueError('pitch与弦品/技法二选一')
        elif self.string is None or self.fret is None:raise ValueError('音符须有pitch或string/fret')
        return self
class Chord(Strict):
    chord:str=Field(pattern=CHORD,max_length=20)
    beatStart:float=Field(ge=0,allow_inf_nan=False)
    beatLength:float=Field(gt=0,le=6,allow_inf_nan=False)
    frets:list[int]|None=Field(default=None,min_length=6,max_length=6)
    fermata:bool=False
    @model_validator(mode='after')
    def fingering(self):
        if self.frets is not None and (not any(f>=0 for f in self.frets) or any(type(f)!=int or f < -1 or f>19 for f in self.frets)):raise ValueError('frets须为6个-1至19整数')
        return self
class Bar(Performance):
    index:int=Field(ge=0,strict=True)
    sectionId:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    phraseIndex:int=Field(ge=0,strict=True)
    chords:list[Chord]=Field(min_length=1,max_length=8)
    notes:list[Note]|None=Field(default=None,max_length=64)
    notes_mode:Literal['replace','overlay']='replace'
class Section(Performance):
    id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    name:str=Field(max_length=100)
    startBar:int=Field(ge=0,strict=True);endBar:int=Field(ge=0,strict=True)
    mode:Literal['instrumental','vocal']='instrumental'
    bpm:float|None=Field(default=None,ge=40,le=200,allow_inf_nan=False)
    timeSignature:tuple[int,int]|None=None
    feel:Literal['straight','swing']='straight'
    swing:float=Field(default=.6,ge=.5,le=.67,allow_inf_nan=False)
class AuthoredComposition(Strict):
    arrangement:Arrangement|None=None
    seed:int=Field(default=42,ge=0,le=4294967295,strict=True)
    id:str=Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')
    title:str|None=Field(default=None,max_length=100)
    bpm:float=Field(ge=40,le=200,allow_inf_nan=False)
    key:str=Field(max_length=20,pattern=CHORD)
    timeSignature:tuple[int,int]=(4,4)
    tuning:Literal['standard','drop_d','dadgad','open_d','open_g']='standard'
    capo:int=Field(default=0,ge=0,le=12,strict=True)
    sections:list[Section]=Field(min_length=1,max_length=128)
    bars:list[Bar]=Field(min_length=1,max_length=1024)
    @model_validator(mode='after')
    def structure(self):
        signatures={(4,4),(3,4),(6,8),(2,4),(12,8)}
        if self.timeSignature not in signatures:raise ValueError('unsupported time signature')
        sections={s.id:s for s in self.sections};phrase=-1;length=0
        if len(sections)!=len(self.sections):raise ValueError('重复段落')
        for s in self.sections:
            if s.timeSignature and s.timeSignature not in signatures:raise ValueError('unsupported section meter')
            if s.startBar>s.endBar or s.endBar>=len(self.bars) or any(b.sectionId!=s.id for b in self.bars[s.startBar:s.endBar+1]):raise ValueError('段落范围错误')
        for a,subset in [(self.arrangement,self.bars)]+[(s.arrangement,self.bars[s.startBar:s.endBar+1]) for s in self.sections]+[(b.arrangement,[b]) for b in self.bars]:
            if a is None:continue
            for n in (a.melody or [])+(a.melody_targets or [])+(a.breath or [])+(a.fill or []):
                if n.bar>=len(subset):raise ValueError('arrangement小节越界')
                b=subset[n.bar];sec=sections[b.sectionId];sig=sec.timeSignature or self.timeSignature
                if n.beat>=sig[0]*4/sig[1]:raise ValueError('arrangement拍位越界')
        for i,b in enumerate(self.bars):
            s=sections.get(b.sectionId)
            if b.index!=i or not s or not s.startBar<=i<=s.endBar or b.phraseIndex not in (phrase,phrase+1) or i==0 and b.phraseIndex!=0:raise ValueError('位置不连续')
            if i and b.sectionId!=self.bars[i-1].sectionId and b.phraseIndex==phrase:raise ValueError(f'bar {b.index}（第 {b.index+1} 小节）：新段落须新乐句，phraseIndex 必须递增')
            length=length+1 if phrase==b.phraseIndex else 1;phrase=b.phraseIndex
            if length>16:raise ValueError('每句最多16小节')
            sig=s.timeSignature or self.timeSignature;beats=sig[0]*4/sig[1];beat=0
            for c in b.chords:
                if abs(c.beatStart-beat)>.001:raise ValueError('和弦拍位不连续')
                beat+=c.beatLength
                if c.frets:
                    for j,f in enumerate(c.frets):
                        if f>=0 and not 35<=TUNINGS[self.tuning][j]+self.capo+f<=88:raise ValueError('指型超出采样音域')
            if abs(beat-beats)>.001:raise ValueError('小节拍数错误')
            seen=set()
            for n in b.notes or []:
                if n.beat>=beats or n.string is not None and (n.string,round(n.beat,3)) in seen:raise ValueError('音符拍位越界或同弦同时冲突')
                if n.string is not None:seen.add((n.string,round(n.beat,3)))
                if n.pitch is not None:continue
                harmonic={12:12,7:19,5:24}
                if n.technique=='nh' and n.fret not in harmonic:raise ValueError('自然泛音仅支持5/7/12品')
                if n.technique=='sl' and n.from_fret is None and n.from_pitch is None:raise ValueError('滑音须提供from_fret')
                pitch=TUNINGS[self.tuning][6-n.string]+self.capo+(harmonic[n.fret] if n.technique=='nh' else n.fret)
                if not 35<=pitch<=88:raise ValueError('音符超出采样音域')
            for obj in (b,s):
                for curve in (obj.cresc,obj.rit):
                    if curve and not s.startBar<=curve.from_<=curve.to<=s.endBar:raise ValueError('曲线范围须在段落内，索引从0开始')
        return self
