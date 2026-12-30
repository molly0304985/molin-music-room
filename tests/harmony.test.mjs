import {compileComposition,seededRandom} from '../public/engine/composition.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SessionRuntime} from '../public/engine/session.js';
import {validateScore,editScore} from '../public/engine/score.js';
import {makeBar,transposeChord,VOICINGS} from '../public/engine/brain.js';
import {agentProjection} from '../public/engine/bridge.js';
import {lyricWindow} from '../public/engine/lyrics.js';
const sr=1000;
function score(){return validateScore({id:'fixture',title:'PRIVATE_TITLE_CANARY',bpm:120,key:'C',timeSignature:[4,4],sections:[{id:'intro',name:'PRIVATE_SECTION_CANARY',startBar:0,endBar:3,mode:'instrumental'},{id:'verse',name:'演唱',startBar:4,endBar:11,mode:'vocal'},{id:'interlude',name:'间奏',startBar:12,endBar:19,mode:'instrumental'},{id:'verse2',name:'演唱二',startBar:20,endBar:27,mode:'vocal'}],bars:Array.from({length:28},(_,i)=>({index:i,sectionId:i<4?'intro':i<12?'verse':i<20?'interlude':'verse2',phraseIndex:Math.floor(i/4),chords:[{chord:'C',beatStart:0,beatLength:2},{chord:'G',beatStart:2,beatLength:2}],...(i>=4&&i<12?{lyricCue:'PRIVATE_LYRIC_CANARY'}:{})}))})}
function create(){const r=new SessionRuntime(sr,[{path:'fixture.wav',rootMidi:52,lowMidi:35,highMidi:90,release:.1,pcm:Float32Array.from({length:1000},(_,i)=>Math.sin(i)*.1),sampleRate:sr}],()=>.5,()=>0);r.configure(score(),'harmony-session');r.start('fingerpick');return r}
function run(r,seconds,voice){for(let i=0;i<seconds*sr;i+=10){if(voice!==undefined)r.acoustic(voice,10);r.render(new Float32Array(10))}}
const intent=(r,harmony,target=1)=>({apply_at:'next_phrase',session_id:r.session.sessionId,target_phrase:target,harmony});
test('next-phrase harmony changes planned notes and actual chord at boundary, preserves timings and source, expires after phrase',()=>{
 const r=create(),base=JSON.stringify(r.score);const before=r.current.bars.get(0);
 r.intent(intent(r,[{bar_offset:0,chord_index:0,chord:'Cmaj7'},{bar_offset:0,chord_index:1,chord:'Gsus4'},{bar_offset:1,chord_index:0,chord:'Cm'}]));
 assert.deepEqual(r.current.bars.get(0),before);assert.equal(r.session.guitar.currentChord,'C');
 const preview=r.harmonyPreview()[1].bars[0].chords;assert.deepEqual(preview.map(c=>c.chord),['Cmaj7','Gsus4']);assert.deepEqual(preview.map(c=>c.beatLength),[2,2]);assert.deepEqual(preview.map(c=>c.originalChord),['C','G']);
 const changed=JSON.parse(JSON.stringify(r.score));changed.bars[4].chords[0].chord='Cmaj7';changed.bars[4].chords[1].chord='Gsus4';changed.bars[5].chords[0].chord='Cm';const expected=compileComposition(changed,'fingerpick',.32,seededRandom(42)).notes.filter(n=>n.bar===4&&n.atMs<9000).map(n=>({...n,offsetMs:n.atMs-8000}));
 assert.deepEqual(r.next.bars.get(4).filter(n=>n.offsetMs<1000),expected);
 r.intent({apply_at:'next_phrase',energy:.5});assert(r.session.pendingIntent.harmony);
 run(r,8.01);assert.equal(r.session.position.phraseIndex,1);assert.equal(r.session.guitar.currentChord,'Cmaj7');assert.equal(r.session.pendingIntent,undefined);assert.equal(r.session.guitar.energy,.5);
 run(r,1);assert.equal(r.session.guitar.currentChord,'Gsus4');run(r,1);assert.equal(r.session.guitar.currentChord,'Cm');
 run(r,6);assert.equal(r.session.position.phraseIndex,2);assert.equal(r.session.guitar.currentChord,'C');assert.equal(JSON.stringify(r.score),base);
});
test('rejects stale/session-mismatched, out-of-phrase, duplicate, changed roots and unsupported harmony atomically',()=>{
 const r=create();const edit={bar_offset:0,chord_index:0,chord:'Cmaj7'};
 for(const x of [{...intent(r,[edit]),session_id:'old'},intent(r,[edit],0),intent(r,[edit],3),intent(r,[{...edit,bar_offset:4}]),intent(r,[edit,edit]),intent(r,[{...edit,chord:'D'}]),intent(r,[{...edit,chord:'lyrics'}])])assert.throws(()=>r.intent(x));
 assert.equal(r.session.pendingIntent,undefined);run(r,8.01);assert.throws(()=>r.intent(intent(r,[edit],1)));assert.equal(r.session.pendingIntent,undefined);
});
test('pending harmony survives manual vamp; next phrase begins once at resume, manual wait wins',()=>{
 const r=create();r.intent(intent(r,[{bar_offset:0,chord_index:0,chord:'Cmaj7'}]));run(r,6.5);r.wait();run(r,2);assert.equal(r.session.playback,'vamping');const frozen={...r.session.position};run(r,20,true);assert.deepEqual(r.session.position,frozen);r.resume();run(r,2);assert.equal(r.session.position.phraseIndex,1);assert.equal(r.session.guitar.currentChord,'Cmaj7');
});
test('intro and long interlude ignore silence AND detected voice; vocal reflex re-arms after instrumental',()=>{
 const r=create();r.microphone(true);run(r,4,true);assert.equal(r.session.listening.heard,false);run(r,4.01,false);assert.equal(r.session.position.sectionId,'verse');assert.equal(r.session.playback,'playing');run(r,.1,true);assert.equal(r.session.listening.active,true);
 run(r,15.9,true);assert.equal(r.session.position.sectionId,'interlude');assert.equal(r.session.listening.active,false);const n=r.events().length;run(r,15.9,false);assert.equal(r.session.playback,'playing');assert.equal(r.events().length,n);run(r,.2,false);assert.equal(r.session.position.sectionId,'verse2');run(r,9.9,false);assert.equal(r.session.playback,'vamping');
 r.microphone(false);run(r,2);assert.equal(r.session.playback,'playing');
});
test('UI lyrics and position are local; projected preview strips even nested injected private fields',()=>{
 const r=create();run(r,8.01);const local=lyricWindow(r.score,r.session.position.barIndex);assert.equal(local.current,'PRIVATE_LYRIC_CANARY');assert.equal(local.progress,'第 5 / 28 小节');const snap=r.snapshot();snap.harmony[0].bars[0].chords[0].lyricCue='PRIVATE_NESTED';const projection=agentProjection(snap),wire=JSON.stringify(projection);
 assert(!wire.includes('PRIVATE_'));assert.equal(projection.guitar.currentChord,'C');assert.deepEqual(projection.harmony.map(p=>p.phraseIndex),[1,2,3]);assert(!wire.includes('beatStart'));
 const edited=editScore(r.score,96,2,r.score.sections.map(s=>({start:s.startBar+1,name:s.name,mode:s.mode})),[1,5,9,13,17,21,25]);assert.equal(edited.bars[4].lyricCue,'PRIVATE_LYRIC_CANARY');assert.equal(edited.sections[0].mode,'instrumental');
});
test('sus4 and transposed supported slash chords generate real voicings with correct bass',()=>{
 assert.equal(transposeChord('Gsus4',2),'Asus4');assert.equal(transposeChord('Dm7/G',2),'Em7/A');assert.equal(transposeChord('E7/G',2),'F#7/A');
 for(const original of ['Gsus4','Dm7/G','E7/G','Em/G'])for(let n=-12;n<=12;n++){const chord=transposeChord(original,n);assert(VOICINGS[chord]);const notes=makeBar({chord,pattern:'open_strum',energy:.4},84,()=>.5);assert(notes.every(e=>e.midi>=40&&e.midi<=88));if(chord.includes('/')){const bass=notes.find(e=>e.string===6);assert.equal(bass.note.replace(/\d/,''),chord.split('/')[1])}}
});
