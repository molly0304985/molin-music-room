import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(process.env.MOLIN_PAGE||new URL('../public/index.html',import.meta.url),'utf8');
const src=html.split('<script>')[1].split('</script>')[0];
new vm.Script(src);
function block(x,y){const i=src.indexOf(x),j=src.indexOf(y,i);assert.ok(i>=0&&j>i,x);return src.slice(i,j)}
const program=block('// D-FOLLOW CORE BEGIN','// D-FOLLOW CORE END')+block('// R20 practice','/* R19 •')+block('// R19.1 •','function tick()')+block('function groupStrokes','function drumGuide')+block('function startCoach','function learning')+block('function recordStrike','function coachTick');
function create(){
 const ctx={performance:{now:()=>100},FAMS:['piano','bass','wood','electric'],melody:[[0,64,1],[1,64,.5],[2,67,2]],state:{context:{currentTime:0},instruments:{piano:{rt:{},entry:0},wood:{},bass:{},electric:{}}},music:{bass:Array.from({length:16},(_,i)=>({atMs:i*60000/84,midi:36}))},demoBars:[1,2,3,4],customTitle:'',runCoach:null,clock:null,queue:[],cursor:0,beatGroups:[],stage:{resetTimeline(){},setSession(){},setPlaying(){}},hits:[],bar:null};
 for(const k of ['closeSheet','stopGuide','stopPlayAlongVoices','setMotion','silence','sayRole','sync','tip','applyMix','tick'])ctx[k]=()=>{};
 ctx.partLabel=k=>k;ctx.partOn=k=>!!ctx.state.instruments[k].rt;
 ctx.hand=async f=>{ctx.state.instruments[f].rt={}};
 ctx.unhand=f=>{ctx.state.instruments[f].rt=null};
 const c=vm.createContext(ctx,{codeGeneration:{strings:false,wasm:false}});
 const run=s=>vm.runInContext(s,c,{timeout:1200});
 run(program+';clock=new SongClock({now:0,bpm:120,endBeat:16});queue=scoreEvents(music,{bass:0},16).notes.map(n=>({...n,fam:"wood"}));function step(t){clock.advance(t);rewindPass(t);cursor=dueEvents(clock,queue,cursor,n=>hits.push(n.fam+n.scoreBeat))}');
 return {run,ctx}
}
test('R20 timed guide covers rest, repeated key, half beat, hold and loop pickup',()=>{
 const {run}=create();
 assert.equal(run('timingAt(melody,.5,0,4,false).remain'),.5);
 assert.equal(run('timingAt(melody,.5,0,4,false).next[1]'),64);
 assert.equal(run('timingAt(melody,1.5,0,4,false).now'),null);
 assert.equal(run('timingAt(melody,1.5,0,4,false).gap'),.5);
 assert.equal(run('timingAt(melody,3.5,0,4,true).gap'),.5);
 assert.equal(run('timingAt(melody,3.5,0,4,false).next'),null);
});
test('R20 wait indefinitely, reject wrong pitches, never score, release a downbeat once',()=>{
 const {run,ctx}=create();
 run('lesson.wait=true;resetTargets(clock);startCoach();step(0);step(20);learnKey(65);recordStrike("piano",65);step(27)');
 assert.equal(ctx.clock.beat,0);assert.ok(ctx.clock.keyStop);assert.equal(ctx.runCoach.taps,0);assert.equal(ctx.hits.length,0);
 run('state.context.currentTime=27;learnKey(64);step(27);step(27.49)');
 assert.deepEqual(ctx.hits,['wood0']);run('step(27.6);step(50)');assert.equal(ctx.clock.beat,1);
 run('state.context.currentTime=50;learnKey(64);step(50);step(50.5)');assert.deepEqual(ctx.hits,['wood0','wood1']);assert.equal(ctx.clock.keyNote,67);
});
test('R20 pause, wait, normal tempo resume and wrong note stability',()=>{
 const {run,ctx}=create();
 run('lesson.wait=true;resetTargets(clock);step(0);clock.pause(true,0);learnKey(64);clock.pause(false,15);step(16)');
 assert.ok(ctx.clock.keyStop);run('state.context.currentTime=16;tick=()=>step(state.context.currentTime);waitMode();step(16.25)');
 assert.equal(ctx.clock.beat,.5);assert.deepEqual(ctx.hits,['wood0'])
});
test('R20 loop re-arms targets and preserves count-in, no preceding note',()=>{
 const {run,ctx}=create();
 run('lesson.wait=true;melody=[[0,60,1],[4,61,1],[8,62,1]];applyRange({a:1,b:1,loop:true},0);clock.remaining=4;step(1);learnKey(61);step(2)');
 assert.equal(ctx.clock.keyNote,61);assert.ok(ctx.clock.keyStop);
 run('state.context.currentTime=2;learnKey(61);for(let j=0;j<=201;j++)step(2+j/100)');
 assert.equal(ctx.clock.beat,4);assert.ok(ctx.clock.keyStop);assert.equal(ctx.clock.keyNote,61);assert.deepEqual(ctx.hits,['wood4','wood5','wood6','wood7'])
});
test('R20 add bass on the next bar, no restart or double trigger',async()=>{
 const {ctx,run}=create();run('for(let j=0;j<=110;j++)step(j/100)');
 await run('joinVoice("bass")');assert.equal(ctx.state.instruments.bass.joinAt,4);
 run('for(let j=111;j<=210;j++)step(j/100)');
 assert.deepEqual(ctx.hits,['wood0','wood1','wood2','wood3','wood4','bass4'])
});
test('R20 one bar loop accepts late join only on wrap',async()=>{
 const {ctx,run}=create();run('applyRange({a:1,b:1,loop:true},0);step(0)');
 await run('joinVoice("bass")');assert.ok(ctx.queue.every(n=>n.fam==='wood'));
 run('for(let j=1;j<=202;j++)step(j/100)');
 assert.deepEqual(ctx.hits,['wood4','wood5','wood6','wood7','wood4','bass4'])
});
test('R20 no late entry into a completed song',async()=>{
 const {ctx,run}=create();run('clock.beat=13');await run('joinVoice("bass")');assert.ok(!ctx.state.instruments.bass.rt);
});
test('R20 suggested fret positions reproduce the melody and use distinct strings for a chord',()=>{
 const {run}=create();
 const ev=run('positions20("electric",[40,47,52,56,59,64].map(midi=>({scoreBeat:0,midi})))');
 assert.equal(new Set(ev.map(e=>e.pos20.string)).size,6);
 for(const n of ev)assert.equal([64,59,55,50,45,40][n.pos20.string-1]+n.pos20.fret,n.midi);
 assert.equal(run('positions20("bass",[{scoreBeat:0,midi:28}])[0].pos20.string'),4);
 assert.equal(run('positions20("bass",[{scoreBeat:0,midi:24}])[0].pos20'),null)
});
