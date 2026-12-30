import test from 'node:test';import assert from 'node:assert/strict';
import {compileComposition,seededRandom} from '../public/engine/composition.js';
import {arrangeScore} from '../public/engine/arranger.js';
import {openHarmonyPcs,metricalAccent,innerMoments,scoreClock} from '../public/engine/accompaniment.js';
import {decay18Seconds} from '../public/engine/sample_decay.js';
const fixture=(n=2,a={})=>({id:'v6-test',bpm:120,key:'C',timeSignature:[4,4],arrangement:{bass_motion:'pedal',upper_motion:'drone',density:.55,melody:[],...a},sections:[{id:'a',name:'a',startBar:0,endBar:n-1}],bars:Array.from({length:n},(_,index)=>({index,sectionId:'a',phraseIndex:Math.floor(index/4),chords:[{chord:'C',beatStart:0,beatLength:4}]}))});
test('pedal attacks occur only at phrase/chord boundaries or measured -18 dB decay',()=>{
 const s=fixture(5);s.bars[2].chords[0].chord='Am';const p=compileComposition(s,'fingerpick');const attacks=p.log.filter(n=>n.type==='arrangement'&&n.decision==='bass');assert(attacks.length>0);
 let prev;for(const e of attacks){assert(['phrase_start','chord_change','decayed_18db'].includes(e.reason));if(e.reason==='phrase_start')assert(e.bar===0||e.bar===4);if(e.reason==='chord_change')assert(e.bar===2||e.bar===3);if(e.reason==='decayed_18db'){assert(prev);const n=p.notes.find(n=>n.voice==='bass'&&Math.abs(n.atMs-prev.at_ms)<1);assert(e.at_ms-prev.at_ms>=decay18Seconds(n.midi)*1000-.01)}prev=e}
 assert(p.notes.filter(n=>n.voice==='bass'&&n.bar===0).length<4);
});
test('density increases nested candidates, including during a busy melody',()=>{
 const build=d=>{const s=fixture(1,{density:d});delete s.arrangement.melody;s.bars[0].notes=Array.from({length:8},(_,i)=>({beat:i*.5,dur:.5,string:1,fret:0,voice:'melody'}));return compileComposition(s,'fingerpick')};
 const low=build(.55),high=build(.8),count=p=>p.log.filter(n=>n.type==='arrangement'&&n.decision==='candidate'&&n.voice==='inner').length;
 assert(count(high)>count(low));assert(high.notes.filter(n=>n.voice==='inner').length>2);assert(!high.log.some(n=>n.reason==='melody_busy'));assert(innerMoments(4,1,'drone').length<16);
});
test('open extensions follow major/minor rules using concert pitches, including capo',()=>{
 assert.deepEqual(new Set(openHarmonyPcs('C')),new Set([0,4,7,2,9,11]));assert.deepEqual(new Set(openHarmonyPcs('Am')),new Set([9,0,4,11,2]));assert(!openHarmonyPcs('Am').includes(6));
 const s=fixture(1);s.capo=2;s.bars[0].chords[0].chord='D';const p=compileComposition(s,'fingerpick');for(const n of p.notes.filter(n=>n.voice==='inner')){assert.equal(n.fret,0);assert(openHarmonyPcs('D').includes(n.midi%12))}
});
test('resonance is damped before a future minor-second melody, release tail included',()=>{
 const s=fixture(1,{upper_motion:'open_resonance',density:.25});delete s.arrangement.melody;s.bars[0].notes=[{beat:0,dur:1,string:1,fret:0,voice:'melody'},{beat:2,dur:2,string:1,fret:4,voice:'melody'}];
 // Force G open resonance first, then G# melody on string 4.
 s.bars[0].notes[1]={beat:2,dur:2,string:4,fret:6,voice:'melody'};
 const p=compileComposition(s,'fingerpick'),g=p.notes.find(n=>n.voice==='inner'&&n.midi===55);assert(g);assert(g.atMs+g.durationMs+(g.releaseMs??0)<=1000+.001);assert(p.log.some(n=>n.decision==='damp'&&n.reason==='minor_second'));
});
test('local conflict omissions name the reason and never erase authored notes',()=>{
 const s=fixture(1,{density:1});delete s.arrangement.melody;s.bars[0].notes=[{beat:.5,dur:1,string:5,fret:5,voice:'melody'}];
 const p=compileComposition(s,'fingerpick');assert(p.notes.some(n=>n.voice==='melody'&&n.midi===50));const omissions=p.log.filter(n=>n.decision==='omit');assert(omissions.length);assert(omissions.every(n=>['same_string','above_melody_onset','hand_span','minor_second','duplicate_unison','breath'].includes(n.reason)));assert(omissions.some(n=>n.reason==='above_melody_onset'));
});
test('melody phrase accent beats meter; authored velocity remains sovereign',()=>{
 const s=fixture(1,{density:0});delete s.arrangement.melody;s.bars[0].notes=[{beat:0,dur:.5,string:1,fret:0,voice:'melody'},{beat:1.5,dur:1,string:1,fret:1,voice:'melody',phrase_accent:1.4},{beat:3,dur:1,string:1,fret:0,voice:'melody',vel:.31,phrase_accent:1.5}];
 const p=compileComposition(s,'fingerpick'),ms=p.notes.filter(n=>n.voice==='melody');assert(ms[1].velocity>ms[0].velocity);assert.equal(ms[2].velocity,.31);assert.notEqual(metricalAccent('bass',1,[4,4]),metricalAccent('inner',1,[4,4]));
});
test('musical time used by decay checks follows rit, swing and fermata',()=>{
 const s=fixture(3);s.sections[0].rit={from:0,to:2,target_bpm:60};s.sections[0].feel='swing';s.bars[1].chords[0].fermata=true;const clock=scoreClock(s),p=compileComposition(s,'fingerpick');for(const b of p.log.filter(x=>x.type==='bar')){assert(Math.abs(clock(b.bar,0)*1000-b.at_ms)<.001);assert(Math.abs((clock(b.bar,4)-clock(b.bar,0))*1000-b.duration_ms)<.001)}
});
test('each of same-string, hand-span and minor-second produces an individual omission reason',()=>{
 const scenarios=[
  ['same_string','C',[{beat:0,dur:4,string:6,fret:12,voice:'melody'},{beat:0,dur:4,string:5,fret:10,voice:'melody'}]],
  ['hand_span','Db',[{beat:0,dur:4,string:1,fret:19,voice:'melody'}]],
  ['minor_second','Db',[{beat:0,dur:4,string:4,fret:0,voice:'melody'}]],
 ];
 for(const [reason,chord,notes] of scenarios){const s=fixture(1,{density:0});delete s.arrangement.melody;s.bars[0].chords[0].chord=chord;s.bars[0].notes=notes;const p=compileComposition(s,'fingerpick');assert(p.log.some(e=>e.decision==='omit'&&e.reason===reason),reason);assert.equal(p.notes.filter(n=>n.voice==='melody').length,notes.length)}
});
