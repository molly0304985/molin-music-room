import {validateArrangement,pitchMidi,type Arrangement} from './arranger.js';
import {VOICINGS, transposeChord, type Chord, type Pattern} from './brain.js';
export type GuitarStyle=Pattern|'open_strum';
export type SectionMode='instrumental'|'vocal';
export interface SongSection { [key:string]:any; id:string; name:string; startBar:number; endBar:number; mode?:SectionMode }
export function sectionMode(section:SongSection):SectionMode {return section.mode??(/intro|outro|interlude|instrumental|前奏|间奏|尾奏|尾声|连接/i.test(section.id+' '+section.name)?'instrumental':'vocal')}
export interface SongBar { [key:string]:any; index:number; sectionId:string; phraseIndex:number; chords:{chord:Chord;beatStart:number;beatLength:number}[]; lyricCue?:string }
export interface SongScore { [key:string]:any; id:string; title?:string; bpm:number; key:string; timeSignature:[number,number]; sections:SongSection[]; bars:SongBar[] }
export interface HarmonyEdit {bar_offset:number;chord_index:number;chord:string}
export interface ProgressionBar {arrangement?:Arrangement;notes?:any[];notes_mode?:'replace'|'overlay';texture?:string;dyn?:string;cresc?:{from:number;to:number;target:string};bass?:string;tone?:number;chords:{chord:string;beatLength:number}[]}
export interface GuitarIntent { arrangement?:Arrangement; apply_at:'next_phrase'; style?:GuitarStyle; energy?:number;session_id?:string;target_phrase?:number;harmony?:HarmonyEdit[];progression?:ProgressionBar[] }
export interface PhraseAcoustics {phraseIndex:number;duration_ms:number;rms:number;voiced_fraction:number;pause_count:number}
export interface HarmonyPhrase {phraseIndex:number;sectionId:string;mode:SectionMode;bars:{barOffset:number;chords:{chordIndex:number;chord:string;originalChord:string;beatLength:number}[]}[]}
export interface Position { sectionId:string; phraseIndex:number; barIndex:number; beat:number }
export interface PhrasePlan { phraseIndex:number; startBar:number; endBar:number }
export interface GuitarSession {
 sessionId:string; songId:string; playback:'idle'|'playing'|'vamping'|'paused'|'ending'|'ended';
 position:Position; guitar:{style:GuitarStyle;energy:number;currentChord:Chord}; pendingIntent?:GuitarIntent;
 phraseQueue:{current:PhrasePlan|null;next:PhrasePlan|null};eventCursor:number; waitPending:boolean;resumePending:boolean;
 listening:{enabled:boolean;active:boolean;heard:boolean;longSilence:boolean;mode:SectionMode};waitReason:'manual'|'silence'|null;
 pendingAction?:{type:'fill'|'hold'|'tease';phrase:number};
 mode?:'score'|'improv';pendingIntents?:GuitarIntent[];finishReason?:'score_end'|'user_stop'|'agent_stop';lastAcoustics?:PhraseAcoustics;pausedReason?:'connection'|'audio'|'manual';
}
export type EventType='user_started_singing'|'user_stopped_for_long'|'section_started'|'user_resumed_singing'|'song_finished';
export interface GuitarEvent { localSeq:number;type:EventType;session_id:string;phrase:number;section:string;timestamp:number;reason?:GuitarSession['finishReason'] }
export const STYLES:GuitarStyle[]=['gentle_strum','normal_strum','fingerpick','open_strum','muted_strum'];
export function validateIntent(value:unknown):GuitarIntent {
 const x=value as GuitarIntent;
 if(!x||x.apply_at!=='next_phrase'||Object.keys(x).some(k=>!['apply_at','style','energy','session_id','target_phrase','harmony','progression','arrangement'].includes(k))||(!x.style&&x.energy===undefined&&!x.harmony&&!x.progression&&!x.arrangement)||(x.style!==undefined&&!STYLES.includes(x.style))||(x.energy!==undefined&&(!Number.isFinite(x.energy)||x.energy<0||x.energy>1)))throw new Error('意图只支持未来乐句的弹法、力度与和声');
 if(x.arrangement){validateArrangement(x.arrangement);if(!x.session_id||x.target_phrase===undefined)throw Error("编配意图须绑定session与目标句")}
 if(x.target_phrase!==undefined&&(!Number.isInteger(x.target_phrase)||x.target_phrase<0))throw new Error('目标乐句无效');
 if(x.session_id!==undefined&&(typeof x.session_id!=='string'||x.session_id.length>80))throw new Error('session_id 无效');
 if(x.harmony!==undefined){
  if(!x.session_id||x.target_phrase===undefined||!Array.isArray(x.harmony)||!x.harmony.length||x.harmony.length>128)throw new Error('和声意图须有 session_id、target_phrase 和 1–128 个替换');
  for(const h of x.harmony)if(!h||Object.keys(h).some(k=>!['bar_offset','chord_index','chord'].includes(k))||!Number.isInteger(h.bar_offset)||h.bar_offset<0||h.bar_offset>15||!Number.isInteger(h.chord_index)||h.chord_index<0||h.chord_index>7||typeof h.chord!=='string'||!Object.hasOwn(VOICINGS,h.chord))throw new Error('和声替换无效或和弦不支持');
 }
 if(x.progression!==undefined){
  if(!x.session_id||x.target_phrase===undefined||x.harmony||!Array.isArray(x.progression)||x.progression.length<1||x.progression.length>16)throw new Error('即兴整句须绑定 session 与目标句，不能同时给 harmony');
  for(const b of x.progression){
   if(b.arrangement)validateArrangement(b.arrangement);
   if(b.notes!==undefined){if(!Array.isArray(b.notes)||b.notes.length>64)throw new Error('每小节最多64音');for(const n of b.notes){if(!n||Object.keys(n).some(k=>!['beat','string','fret','dur','voice','vel','ring','fermata','pm','technique','from_fret','tone','pitch','from_pitch','phrase_accent'].includes(k))||!Number.isFinite(n.beat)||n.beat<0||n.beat>=4||(n.pitch==null&&(!Number.isInteger(n.string)||n.string<1||n.string>6||!Number.isInteger(n.fret)||n.fret<0||n.fret>19))||!Number.isFinite(n.dur)||n.dur<=0||n.dur>32||n.fermata||n.phrase_accent!==undefined&&(!Number.isFinite(n.phrase_accent)||n.phrase_accent<.5||n.phrase_accent>1.5)||n.vel!==undefined&&(!Number.isFinite(n.vel)||n.vel<0||n.vel>1)||n.voice!==undefined&&!['bass','melody','inner'].includes(n.voice))throw new Error('即兴逐音字段无效')}}
   if(b.texture!==undefined&&!['travis','monotonic','arp_pima','arp_pimi','arp_pimami','block','sparse','waltz','barcarolle'].includes(b.texture)||b.dyn!==undefined&&!['pp','p','mp','mf','f','ff'].includes(b.dyn))throw new Error('织体/力度无效');
  }
  for(const b of x.progression){if(!b||Object.keys(b).some(k=>!['chords','notes','notes_mode','texture','dyn','cresc','bass','tone','arrangement'].includes(k))||!Array.isArray(b.chords)||!b.chords.length||b.chords.length>8)throw new Error('即兴小节无效');let beats=0;for(const c of b.chords){if(!c||Object.keys(c).some(k=>!['chord','beatLength'].includes(k))||!/^([A-G][#b]?)(maj9|maj7|m7b5|dim7|7sus4|sus2|sus4|add9|m6|m7|m|6|7|9|aug)?(\/[A-G][#b]?)?$/.test(c.chord)||!Number.isFinite(c.beatLength)||c.beatLength<.25)throw new Error('即兴和弦或拍长无效');beats+=c.beatLength}if(Math.abs(beats-4)>1e-6)throw new Error('每小节须填满四拍')}
 }
 return JSON.parse(JSON.stringify(x));
}
export function validateScore(input:unknown):SongScore {
 const s=input as SongScore;
 if(!s||typeof s.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(s.id)||typeof s.key!=='string'||s.key.length>24||!Number.isFinite(s.bpm)||s.bpm<40||s.bpm>200||!['[4,4]','[3,4]','[6,8]','[2,4]','[12,8]'].includes(JSON.stringify(s.timeSignature))||!Array.isArray(s.bars)||s.bars.length<1||s.bars.length>1024||!Array.isArray(s.sections)||s.sections.length<1||s.sections.length>128)throw new Error('曲谱须有 id、40–200 BPM、key、4/4 拍及 sections / bars');
 const sections=new Map<string,SongSection>();
 for(const section of s.sections){if(!section||typeof section.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(section.id)||sections.has(section.id)||typeof section.name!=='string'||section.name.length>100||!Number.isInteger(section.startBar)||!Number.isInteger(section.endBar)||section.startBar<0||section.endBar<section.startBar||section.endBar>=s.bars.length||(section.mode!==undefined&&!['instrumental','vocal'].includes(section.mode)))throw new Error('段落定义无效');sections.set(section.id,section)}
 let phrase=-1,phraseLength=0;
 for(let i=0;i<s.bars.length;i++){
  const b=s.bars[i],section=sections.get(b?.sectionId);
  if(!b||b.index!==i||!section||i<section.startBar||i>section.endBar||!Number.isInteger(b.phraseIndex)||b.phraseIndex<0||b.phraseIndex>phrase+1||b.phraseIndex<phrase||(!i&&b.phraseIndex!==0)||!Array.isArray(b.chords)||!b.chords.length||b.chords.length>8)throw new Error(`第 ${i+1} 小节的位置或乐句不连续`);
  if(i&&b.sectionId!==s.bars[i-1].sectionId&&b.phraseIndex===phrase)throw new Error(`bar ${i}（第 ${i+1} 小节）：新段落必须从新乐句开始，phraseIndex 必须递增`);
  phraseLength=b.phraseIndex===phrase?phraseLength+1:1;if(phraseLength>16)throw new Error('每个乐句最多 16 小节');phrase=b.phraseIndex;
  let beat=0;
  for(const c of b.chords){if(!c||!/^([A-G][#b]?)(maj9|maj7|m7b5|dim7|7sus4|sus2|sus4|add9|m6|m7|m|6|7|9|aug)?(\/[A-G][#b]?)?$/.test(c.chord)||!Number.isFinite(c.beatStart)||!Number.isFinite(c.beatLength)||Math.abs(c.beatStart-beat)>1e-6||c.beatLength<.25)throw new Error(`第 ${i+1} 小节和弦不支持或拍数不连续；支持 ${Object.keys(VOICINGS).join(' / ')}`);beat+=c.beatLength}
  if(Math.abs(beat-(section.timeSignature??s.timeSignature)[0]*4/(section.timeSignature??s.timeSignature)[1])>1e-6)throw new Error(`第 ${i+1} 小节须填满 4 拍`);
  if(b.lyricCue!==undefined&&(typeof b.lyricCue!=='string'||b.lyricCue.length>500))throw new Error('歌词提示每小节最多 500 字');
 }
 for(const section of sections.values())if(s.bars.slice(section.startBar,section.endBar+1).some(b=>b.sectionId!==section.id))throw new Error('段落范围不能重叠');
 // Authored performance fields stay intact on the private browser path; never projected upstream.
 const result=JSON.parse(JSON.stringify(s));
 const checkArrangement=(a:any)=>{if(a)validateArrangement(a)};checkArrangement(result.arrangement);
 for(const sec of result.sections){sec.mode=sectionMode(sec);checkArrangement(sec.arrangement);if(sec.bpm!=null&&(!Number.isFinite(sec.bpm)||sec.bpm<40||sec.bpm>200))throw Error('段落BPM无效');if(sec.timeSignature&&!['[4,4]','[3,4]','[6,8]','[2,4]','[12,8]'].includes(JSON.stringify(sec.timeSignature)))throw Error('段落拍号无效')}
 for(const b of result.bars){checkArrangement(b.arrangement);if(b.notes){if(!Array.isArray(b.notes)||b.notes.length>64)throw Error('音符数量无效');for(const n of b.notes){if(n.phrase_accent!=null&&(!Number.isFinite(n.phrase_accent)||n.phrase_accent<.5||n.phrase_accent>1.5))throw Error('phrase_accent 须为0.5–1.5');if(n.pitch!=null)pitchMidi(n.pitch);else if(!Number.isInteger(n.string)||n.string<1||n.string>6||!Number.isInteger(n.fret)||n.fret<0||n.fret>19)throw Error('弦品无效');if(!Number.isFinite(n.beat)||n.beat<0||!Number.isFinite(n.dur)||n.dur<=0||n.dur>32)throw Error('音符时值无效')}}}
 return result;
}
export function editScore(input:SongScore,bpm:number,semitones:number,sections:{start:number;name:string;mode?:SectionMode}[],phraseStarts:number[]):SongScore {
 if(!Number.isInteger(semitones)||Math.abs(semitones)>12)throw new Error('移调范围为上下 12 个半音');
 const s=validateScore(input),length=s.bars.length;if(semitones&&(s.arrangement||s.sections.some(x=>x.arrangement)||s.bars.some(b=>b.notes||b.arrangement)))throw Error('逐音/编配谱请在谱中移调音高后重新导入，避免只移和弦而改变旋律和声关系');
 const validStarts=(xs:number[])=>xs.length>0&&xs[0]===1&&xs.every((x,i)=>Number.isInteger(x)&&x>=1&&x<=length&&(!i||x>xs[i-1]));
 if(!validStarts(sections.map(x=>x.start))||!validStarts(phraseStarts))throw new Error('段落和乐句须从第 1 小节开始，按升序填写且不重复');
 const starts=[...new Set([...phraseStarts,...sections.map(x=>x.start)])].sort((a,b)=>a-b);
 s.bpm=bpm;s.key=transposeChord(s.key,semitones);
 s.sections=sections.map((x,i)=>({...s.sections.find(old=>old.startBar===x.start-1),id:'section'+(i+1),name:x.name,startBar:x.start-1,endBar:(sections[i+1]?.start??length+1)-2,mode:x.mode??s.sections.find(old=>old.startBar===x.start-1)?.mode}));
 s.bars=s.bars.map((b,i)=>({...b,sectionId:s.sections.find(x=>i>=x.startBar&&i<=x.endBar)!.id,phraseIndex:starts.filter(x=>x<=i+1).length-1,chords:b.chords.map(c=>({...c,chord:transposeChord(c.chord,semitones)}))}));
 return validateScore(s);
}
export function demoScore():SongScore {
 const sections:SongSection[]=[],bars:SongBar[]=[];
 for(const [id,name,length] of [['intro','前奏',4],['verse1','第一段',24],['chorus1','副歌',24],['interlude','间奏',8],['verse2','第二段',24],['chorus2','再唱一次',24],['outro','尾声',4]] as const){
  const startBar=bars.length;sections.push({id,name,startBar,endBar:startBar+length-1});
  for(let n=0;n<length;n++){const index=bars.length;bars.push({index,sectionId:id,phraseIndex:Math.floor(index/4),chords:[{chord:(['G','Em7','Cadd9','D'] as const)[n%4],beatStart:0,beatLength:4}]})}
 }
 // Original generic accompaniment; no commercial melody or lyrics.
 return validateScore({id:'midautumn-original',title:'月下，慢慢唱',bpm:84,key:'G',timeSignature:[4,4],sections,bars});
}
