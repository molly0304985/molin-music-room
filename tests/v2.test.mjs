import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AcousticGate} from '../public/engine/acoustics.js';
import {SessionRuntime} from '../public/engine/session.js';
import {GuitarSynth} from '../public/engine/synth.js';
import {demoScore,editScore,validateScore} from '../public/engine/score.js';
import {agentProjection} from '../public/engine/bridge.js';
import {makeBar,transposeChord} from '../public/engine/brain.js';
const sr=8000,pcm=Float32Array.from({length:sr*4},(_,i)=>Math.sin(i*.2)*.3*Math.exp(-i/sr));
const region={path:'fixture.wav',rootMidi:52,lowMidi:35,highMidi:90,release:.2,pcm,sampleRate:sr};
const create=()=>{const r=new SessionRuntime(sr,[region],()=>.5,()=>123);const s=demoScore();s.sections.forEach(x=>x.mode='vocal');s.bpm=120;r.configure(s,'v2');r.start();return r};
function run(r,seconds,voice){for(let n=0;n<seconds*sr;n+=80){if(voice!==undefined)r.acoustic(voice,80);r.render(new Float32Array(80))}}
test('local singing duck precedes any Agent interaction, silence vamp freezes, singing resumes exactly',()=>{
 const r=create(),plain=create();r.microphone(true);run(r,.25,true);run(plain,.25);assert.equal(r.session.listening.active,true);assert.equal(r.events().filter(e=>e.type==='user_started_singing').length,1);
 const a=new Float32Array(800),b=new Float32Array(800);r.render(a);plain.render(b);const energy=x=>x.reduce((s,v)=>s+v*v,0);assert(energy(a)<energy(b)*.8);
 run(r,10,false);assert.equal(r.session.playback,'vamping');const position={...r.session.position},played=r.synth.played;run(r,20,false);assert.deepEqual(r.session.position,position);assert(r.synth.played>played);
 run(r,2,true);assert.equal(r.session.playback,'playing');assert.equal(r.session.position.barIndex,position.barIndex+1);assert.equal(r.events().filter(e=>e.type==='user_resumed_singing').length,1);
});
test('manual wait is not cancelled by speech; mic failure restores only auto vamp',()=>{
 const r=create();r.microphone(true);run(r,1,true);r.wait();run(r,3,true);assert.equal(r.session.playback,'vamping');r.microphone(false);run(r,3);assert.equal(r.session.playback,'vamping');r.resume();run(r,2);assert.equal(r.session.playback,'playing');
 const auto=create();auto.microphone(true);run(auto,1,true);run(auto,10,false);auto.microphone(false);run(auto,2);assert.equal(auto.session.playback,'playing');
});
test('instrumental intro does not freeze before first detected voice, short breath has no event',()=>{const r=create();r.microphone(true);run(r,25,false);assert.equal(r.session.playback,'playing');run(r,1,true);const n=r.events().length;run(r,2,false);run(r,1,true);assert.equal(r.events().length,n)});
test('event compression <=16 per complete session even pathological repeated pauses, gapless cursor',()=>{const r=create();r.microphone(true);for(let i=0;i<20;i++){run(r,2,true);run(r,10,false)}r.microphone(false);run(r,300);const events=r.events();assert(events.length<=16);assert.equal(events.at(-1).type,'song_finished');assert.deepEqual(events.map(x=>x.localSeq),events.map((_,i)=>i+1));assert(events.every(e=>['user_started_singing','user_stopped_for_long','section_started','user_resumed_singing','song_finished'].includes(e.type)))});
test('high-level actions wait for phrase end; late requests queue next phrase and duplicates reject',()=>{
 for(const type of ['fill','hold','tease']){const r=create();run(r,1);r.action(type);assert.throws(()=>r.action('fill'));run(r,5.9);assert(r.session.pendingAction);run(r,.7);assert.equal(r.session.pendingAction,undefined);assert.equal(r.session.position.phraseIndex,0);run(r,1);assert.equal(r.session.position.phraseIndex,1)}
 const r=create();run(r,7.6);r.action('fill');assert.equal(r.session.pendingAction.phrase,1);run(r,8);assert.equal(r.session.pendingAction,undefined);
 const tease=create();tease.action('tease');run(tease,7.6);assert.equal(tease.session.guitar.currentChord,'Dm');run(tease,.5);assert.equal(tease.session.guitar.currentChord,'G');
});
test('transpose, BPM, section and phrase edits preserve lyrics and validate before save',()=>{
 const s=demoScore();s.bars[0].lyricCue='LOCAL_CANARY';const t=editScore(s,110,2,[{start:1,name:'我的前奏'},{start:17,name:'主歌'}],Array.from({length:28},(_,i)=>1+i*4));assert.equal(t.bars[0].chords[0].chord,'A');assert.equal(t.bars[0].lyricCue,'LOCAL_CANARY');assert.equal(t.bars[16].sectionId,'section2');assert.equal(t.bpm,110);assert.equal(s.bpm,84);assert.equal(transposeChord('Bbmaj7',2),'Cmaj7');assert.throws(()=>editScore(s,20,0,[{start:1,name:'x'}],[1]));assert.throws(()=>editScore(s,84,0,[{start:1,name:'x'}],[1,1]));assert.throws(()=>editScore(s,84,0,[{start:1,name:'x'}],[1]));validateScore(t);
 const r=create();r.microphone(true);r.acoustic(true,80);const wire=JSON.stringify(agentProjection({...r.snapshot(),acoustic:{energy:.1,echo:.2},rawAudio:'PRIVATE'}));assert(!wire.includes('rawAudio'));assert(!wire.includes('echo'));assert(wire.includes('currentChord'));assert(!wire.includes('LOCAL_CANARY'));
});
test('five styles have distinct gestures, muted hits and all transposed voicings are playable',()=>{const styles=['gentle_strum','normal_strum','open_strum','fingerpick','muted_strum'];const outputs=styles.map(pattern=>makeBar({chord:'Cmaj7',pattern,energy:.5},100,()=>.5));assert.equal(new Set(outputs.map(JSON.stringify)).size,5);assert(outputs[4].some(x=>x.articulation==='mute'));for(let i=-12;i<=12;i++){const es=makeBar({chord:transposeChord('G',i),pattern:'open_strum',energy:.5},100);assert(es.every(e=>e.midi>=40&&e.midi<=88))}});
test('real velocity zones and two distinct round robin takes select independently',()=>{
 const regions=[0,1].flatMap(layer=>[0,1].map(rr=>({...region,path:`${layer}-${rr}`,lowVelocity:layer/2,highVelocity:layer?.99999:.5,roundRobin:rr,pcm:Float32Array.from(pcm,x=>x*(1+.1*rr))})));
 const synth=new GuitarSynth(sr,regions),event={string:1,midi:52,note:'E3',velocity:.3,durationMs:10};synth.pluck(event);assert.equal(synth.voices.at(-1).region.path,'0-0');synth.pluck(event);assert.equal(synth.voices.at(-1).region.path,'0-1');synth.pluck({...event,velocity:.8});assert.equal(synth.voices.at(-1).region.path,'1-0');
});
test('echo gate rejects delayed instrument and detects unrelated sustained voice deterministically',()=>{
 const reference=Float32Array.from({length:sr*8},(_,i)=>.05*Math.sin(i*.13)+.035*Math.sin(i*.21));
 function replay(withVoice){const gate=new AcousticGate(sr);let first=-1,active=0;
 for(let offset=0;offset<reference.length;offset+=80){const ref=reference.slice(offset,offset+80),mic=Float32Array.from(ref,(_,i)=>{const n=offset+i;return (reference[n-584]??0)*.55+(withVoice&&n>sr*3&&n<sr*5?.09*Math.sin(n*.177+Math.sin(n/sr*25)) : 0)});const state=gate.process(mic,ref);if(state.active){if(first<0)first=offset/sr;active++}}
 return {first,active,state:gate.state}}
 assert.equal(replay(false).active,0);const a=replay(true);assert(a.first>=3&&a.first<3.5);assert.equal(a.state.active,false);assert.deepEqual(a,replay(true));
});

