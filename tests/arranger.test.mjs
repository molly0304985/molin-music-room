import test from 'node:test';
import assert from 'node:assert/strict';
import {compileComposition,chooseFrets,TUNINGS,seededRandom} from '../public/engine/composition.js';
import {placeVoiceNotes} from '../public/engine/arranger.js';
import {SessionRuntime} from '../public/engine/session.js';
const score=(n=4)=>({id:'arranger-test',key:'C',bpm:120,timeSignature:[4,4],arrangement:{bass_motion:'walk',density:.6},sections:[{id:'a',name:'A',startBar:0,endBar:n-1,mode:'instrumental'}],bars:Array.from({length:n},(_,index)=>({index,phraseIndex:Math.floor(index/4),sectionId:'a',chords:[{chord:['C','Am','F','G'][index%4],beatStart:0,beatLength:4}]}))});
const signature=p=>p.notes.map(n=>[n.bar,n.beat,n.midi,n.voice,n.string,n.fret]);
const regions=[{path:'test',rootMidi:60,lowMidi:35,highMidi:88,release:.1,sampleRate:1000,pcm:Float32Array.from({length:4000},(_,i)=>Math.sin(i/10)*.2)}];
test('slash bass is actually lowest, joint placement never shares a simultaneous string',()=>{
 const f=chooseFrets('Fmaj7/C',TUNINGS.standard);assert.equal(Math.min(...f.map((n,i)=>n<0?Infinity:n+TUNINGS.standard[i]))%12,0);
 const ns=placeVoiceNotes([{pitch:'E4',voice:'melody',beat:0,dur:1},{pitch:'C3',voice:'bass',beat:0,dur:1},{pitch:'G3',voice:'inner',beat:0,dur:1},{pitch:'G4',voice:'melody',beat:1,dur:1},{pitch:'A4',voice:'melody',beat:2,dur:1}]);assert.equal(new Set(ns.filter(n=>n.beat===0).map(n=>n.string)).size,3);const melody=ns.filter(n=>n.voice==='melody');assert(melody.every((n,i)=>!i||Math.abs(n.fret-melody[i-1].fret)<=5));
});
test('sovereign melody/bass remain exact; accompaniment never crosses sustained or descending melody',()=>{
 const s=score();for(const b of s.bars){b.notes=[{pitch:'E4',beat:0,dur:2,voice:'melody'},{pitch:'C4',beat:2,dur:2,voice:'melody'},{pitch:'C3',beat:0,dur:1,voice:'bass'}]}
 const p=compileComposition(s,'fingerpick');assert.equal(p.notes.filter(n=>n.voice==='melody').length,8);assert.equal(p.notes.filter(n=>n.voice==='bass').length,4);
 for(const n of p.notes.filter(n=>n.voice!=='melody'))for(const m of p.notes.filter(n=>n.voice==='melody'))if(n.atMs<m.atMs+m.durationMs&&m.atMs<n.atMs+n.durationMs)assert(n.midi<=m.midi);
 const seen=new Set();for(const n of p.notes){const k=n.atMs+':'+n.string;assert(!seen.has(k));seen.add(k)}
});
test('breath/fill decisions audible and logged, target preserved, seed only changes microperformance',()=>{
 const s=score();s.arrangement={density:.7,humanize:true,melody_targets:[{bar:0,beat:0,dur:1,pitch:'E4'}],breath:[{bar:2,beat:2,dur:2}],fill:[{bar:1,beat:3,dur:1}]};const p=compileComposition(s,'fingerpick',.32,seededRandom(42));
 assert(p.notes.some(n=>n.bar===0&&n.beat===0&&n.midi===64&&n.voice==='melody'));assert(!p.notes.some(n=>n.bar===2&&n.beat>=2));assert(p.log.some(d=>d.reason==='breath'));assert(p.log.some(d=>d.decision==='fill'));
 assert.deepEqual(p,compileComposition(s,'fingerpick',.32,seededRandom(42)));const q=compileComposition(s,'fingerpick',.32,seededRandom(43));assert.deepEqual(p.notes.filter(n=>n.voice!=='inner').map(n=>[n.bar,n.beat,n.midi,n.voice]),q.notes.filter(n=>n.voice!=='inner').map(n=>[n.bar,n.beat,n.midi,n.voice]));assert.notDeepEqual(p.notes.map(n=>n.velocity),q.notes.map(n=>n.velocity));
});
test('real-time and offline note plans identical with section meter, fermata, rit and fixed seed',()=>{
 const s=score(8);s.sections[0].rit={from:4,to:7,target_bpm:60};s.sections[0].feel='swing';s.arrangement.humanize=true;s.seed=51;s.bars[1].chords[0].fermata=true;
 const p=compileComposition(s,'fingerpick',.32,seededRandom(51)),r=new SessionRuntime(1000,regions);r.configure(s,'parity');r.start('fingerpick');
 const actual=[...r.current.bars.values(),...r.next.bars.values()].flat().map(({offsetMs,...n})=>n);assert.deepEqual(actual,p.notes.map(({offsetMs,...n})=>n));
 const three=score(4);three.timeSignature=[3,4];three.bars.forEach(b=>b.chords[0].beatLength=3);const t=new SessionRuntime(1000,regions);t.configure(three,'meter');t.start('fingerpick');t.render(new Float32Array(1510));assert.equal(t.session.position.barIndex,1);
});
test('eight live phrases use arrangements, preserve repeat fallback and two-phrase horizon',()=>{
 const r=new SessionRuntime(1000,regions);r.configureImprov(120,1,'eight');const progression=[{chords:[{chord:'C',beatLength:4}]}];r.start('fingerpick',.32,undefined,undefined,undefined,progression,{density:.7});
 let before=r.current.bars.get(0).map(n=>[n.beat,n.midi,n.voice]);
 for(let phrase=1;phrase<=8;phrase++){r.intent({apply_at:'next_phrase',session_id:'eight',target_phrase:phrase,progression,arrangement:{density:.7,breath:[{bar:0,beat:3.5,dur:.5}],fill:[{bar:0,beat:2.5,dur:.5}]}});r.render(new Float32Array(phrase===1?2010:2000));const now=r.current.bars.get(phrase).map(n=>[n.beat,n.midi,n.voice]);assert.notDeepEqual(now,before);before=now;}
 r.render(new Float32Array(2000));assert.deepEqual(r.current.bars.get(9).map(n=>[n.beat,n.midi,n.voice]),before);
 assert(r.drainLog().some(n=>n.type==='arrangement'&&n.reason==='breath'));
});
