import test from 'node:test';
import assert from 'node:assert/strict';
import {compileComposition,chooseFrets,TUNINGS} from '../public/engine/composition.js';
import {SessionRuntime} from '../public/engine/session.js';
const score=(n=1)=>({id:'original',bpm:120,key:'C',timeSignature:[4,4],sections:[{id:'a',name:'A',startBar:0,endBar:n-1}],bars:Array.from({length:n},(_,index)=>({index,sectionId:'a',phraseIndex:Math.floor(index/4),chords:[{chord:['C','Am','F','G'][index%4],beatStart:0,beatLength:4}]}))});
test('authored Travis notes preserve exact string/fret/beat/voice, thirds and final Cmaj7',()=>{
 const s=score();s.bars[0].chords[0].chord='Cmaj7';s.bars[0].notes=[{beat:0,string:5,fret:3,dur:1,voice:'bass'},{beat:0,string:2,fret:1,dur:2,voice:'melody',vel:.7},{beat:1/3,string:3,fret:0,dur:1,voice:'inner'}];
 const p=compileComposition(s,'fingerpick');assert.equal(p.notes.length,3);for(const n of s.bars[0].notes)assert(p.log.some(e=>e.type==='note'&&e.string===n.string&&e.fret===n.fret&&e.beat===n.beat&&e.voice===n.voice));assert.equal(p.log.filter(x=>x.type==='chord').at(-1).chord,'Cmaj7');assert(!p.notes.some(x=>x.atMs>=2000));
});
test('all textures include high string, chords voice lead near open position',()=>{
 for(const texture of ['travis','monotonic','arp_pima','arp_pimi','arp_pimami','block','sparse','waltz','barcarolle']){const s=score(8);s.sections[0].texture=texture;const p=compileComposition(s,'fingerpick');assert(p.notes.some(n=>n.string===1),texture);assert(p.notes.every(n=>n.midi>=35&&n.midi<=88));}
 assert.deepEqual(chooseFrets('Dm7',TUNINGS.standard),[-1,-1,0,2,1,1]);assert.deepEqual(chooseFrets('Bbmaj7',TUNINGS.standard),chooseFrets('A#maj7',TUNINGS.standard));
 for(const chord of ['C6','Am6','C9','Cmaj9','Dsus2','G7sus4','Bdim7','Bm7b5','Caug','Am/C','Dm7/G'])assert(chooseFrets(chord,TUNINGS.standard).some(x=>x>=0),chord);
});
test('section dynamics, rit, compound meters, swing, fermata and alternate tuning',()=>{
 const s=score(4);s.sections[0].rit={from:2,to:3,target_bpm:60};s.bars[0].dyn='f';s.bars[1].dyn='pp';const p=compileComposition(s);assert(p.notes.find(x=>x.bar===0).velocity/p.notes.find(x=>x.bar===1).velocity>2);const bars=p.log.filter(x=>x.type==='bar');assert.equal(bars[3].duration_ms,4000);
 const t=score();t.timeSignature=[6,8];t.bars[0].chords[0].beatLength=3;t.sections[0].texture='barcarolle';assert.equal(compileComposition(t).log.find(x=>x.type==='bar').duration_ms,1500);
 t.bars[0].notes=[{beat:.5,string:6,fret:0,dur:1,voice:'bass',fermata:true}];t.tuning='drop_d';t.capo=2;t.sections[0].feel='swing';t.sections[0].swing=.6;const q=compileComposition(t);assert.equal(q.notes[0].midi,40);assert.equal(q.notes[0].atMs,300);assert(q.log.find(x=>x.type==='bar').duration_ms>1500);
});
test('overlay reserves melody strings while unrelated accompaniment remains',()=>{
 const s=score();s.sections[0].texture='travis';s.bars[0].notes_mode='overlay';s.bars[0].notes=[{beat:0,string:1,fret:3,dur:4,voice:'melody'}];const p=compileComposition(s);assert.equal(p.notes.filter(n=>n.string===1).length,1);assert(p.notes.some(n=>n.voice==='bass'));
});
test('improv start tempo, two-phrase material repeats and still rejects N+3',()=>{
 const r=new SessionRuntime(1000,[{path:'test',rootMidi:60,lowMidi:35,highMidi:88,release:.1,sampleRate:1000,pcm:Float32Array.from({length:4000},(_,i)=>Math.sin(i/10)*.2)}],()=>.5);
 r.configureImprov(60,4,'test-session');r.start('fingerpick',.32,120,1,[4,4]);assert.equal(r.score.bpm,120);assert.equal(r.session.phraseQueue.current.endBar,0);
 const progression=[{chords:[{chord:'Bbmaj7',beatLength:4}],notes:[{beat:0,string:1,fret:1,dur:1,voice:'melody'}],dyn:'p',texture:'travis'}];
 r.intent({apply_at:'next_phrase',session_id:'test-session',target_phrase:1,progression});
 assert.throws(()=>r.intent({apply_at:'next_phrase',session_id:'test-session',target_phrase:3,progression}));
 r.render(new Float32Array(2100));assert.equal(r.session.guitar.currentChord,'Bbmaj7');assert.equal(r.current.bars.get(1).length,1);
 r.render(new Float32Array(2000));assert.equal(r.current.bars.get(2).length,1);assert.equal(r.current.bars.get(2)[0].midi,65);
 r.wait();r.render(new Float32Array(2100));assert.equal(r.session.playback,'vamping');r.stop();r.render(new Float32Array(6000));assert.equal(r.session.playback,'ended');
});
test('opening progression is phrase zero, repeats, and invalid opening remains idle',()=>{
 const r=new SessionRuntime(1000,[{path:'test',rootMidi:60,lowMidi:35,highMidi:88,release:.1,sampleRate:1000,pcm:Float32Array.from({length:4000},(_,i)=>Math.sin(i/10)*.2)}],()=>.5);
 r.configureImprov(60,4,'opening');
 const progression=[{chords:[{chord:'Dm7',beatLength:4}],notes:[{beat:0,string:1,fret:1,dur:2,voice:'melody'}]},{chords:[{chord:'G7',beatLength:4}]}];
 assert.throws(()=>r.start('fingerpick',.32,120,1,[4,4],progression));assert.equal(r.session.playback,'idle');
 r.start('fingerpick',.32,120,2,[4,4],progression);assert.equal(r.session.guitar.currentChord,'Dm7');assert.equal(r.session.position.phraseIndex,0);assert.equal(r.current.bars.get(0)[0].midi,65);
 r.render(new Float32Array(2100));assert.equal(r.session.guitar.currentChord,'G7');r.render(new Float32Array(2000));assert.equal(r.session.guitar.currentChord,'Dm7');assert.equal(r.current.bars.get(2)[0].midi,65);
});
