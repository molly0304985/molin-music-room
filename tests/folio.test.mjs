import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(process.env.MOLIN_PAGE||new URL('../public/index.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0];
new vm.Script(source);
function block(x,y){let i=source.indexOf(x),j=source.indexOf(y,i);assert.ok(i>=0&&j>i,x);return source.slice(i,j)}
const js=block('// R20 practice','/* R19 •')+block('// D-FOLLOW CORE BEGIN','// D-FOLLOW CORE END')+block('// R19.1 •','function tick()')+block('function groupStrokes','function drumGuide')+block('function startCoach','function learning');
function exercise(){
 const ctx={FAMS:['piano'],clamp:(x,a,b)=>Math.max(a,Math.min(x,b)),state:{context:{currentTime:0},instruments:{piano:{rt:{},entry:0}}},clock:null,queue:[],stage:{resetTimeline(){},setSession(){},setPlaying(){}},melody:[[0,55],[4,60],[5.5,62],[8,64]],beatGroups:[],customTitle:'',runCoach:null};
 for(const k of ['closeSheet','stopGuide','stopPlayAlongVoices','setMotion','silence','sayRole'])ctx[k]=()=>{};
 const run=s=>vm.runInContext(s,ctx,{timeout:1500});vm.createContext(ctx,{codeGeneration:{strings:false,wasm:false}});
 run(js+';clock=new SongClock({now:0,bpm:120,endBeat:12});queue=[0,4,5.5,7.95,8,10].map(scoreBeat=>({scoreBeat,fam:"piano"}));');
 return {ctx,run}
}
test('selection includes the first beat and excludes lookahead past last bar',()=>{
 const {run}=exercise();run('applyRange({a:1,b:1,loop:true},0);startCoach(true)');
 assert.equal(run('queue.map(n=>n.scoreBeat).join()'),'4,5.5,7.95');
 assert.equal(run('runCoach.targets.map(x=>x.at).join()'),'4,5.5');
 assert.equal(run('clock.beat'),4);assert.equal(run('clock.end'),8)
});
test('100 consecutive passes fire the first note once per pass with no late events',()=>{
 const {run}=exercise();run('applyRange({a:1,b:1,loop:true},0);let fired=[];for(let j=0;j<200000;j+=13){clock.advance(j/1000);rewindPass(j/1000);cursor=dueEvents(clock,queue,cursor,n=>fired.push(n.scoreBeat))}');
 assert.equal(run('fired.length'),300);assert.equal(run('fired.join()'),Array(100).fill('4,5.5,7.95').join())
});
test('paused browsing does not advance the playhead and a new selection can restore the full queue',()=>{
 const {run}=exercise();run('applyRange({a:1,b:1,loop:true},0);clock.advance(.5);clock.pause(true,.5);clock.advance(33)');
 assert.equal(run('clock.beat'),5);run('applyRange({a:0,b:1,loop:false},33);clock.pause(false,33)');
 assert.equal(run('queue.length'),6);assert.equal(run('clock.end'),12);
 run('clock.advance(39);clock.advance(41)');assert.equal(run('clock.done'),true)
});
test('delayed guitar, fractional piano pickup and a drum at the same time',()=>{
 const {run}=exercise();run('const scored=scoreEvents({wood:[{atMs:0}],piano:[{atMs:1.5*60000/84}]},{wood:4,piano:4},12);const data={count:4,notes:scored.notes.concat({fam:"percussion",scoreBeat:5.5,pad:2})}');
 assert.equal(run('folioGroups(data,"wood")[4][0].scoreBeat'),4);assert.equal(run('folioGroups(data,"piano")[5][0].scoreBeat'),5.5);assert.equal(run('folioGroups(data,"drums")[5][0].pad'),2)
});
test('loop wait and resume preserve the selection and drum events are limited to the same bars',()=>{
 const {run}=exercise();run('queue.push(...[1,4,4.01,8].map(scoreBeat=>({scoreBeat,fam:"percussion",pad:2})));applyRange({a:1,b:1,loop:true},0);clock.waiting=true;clock.autoWait=true;clock.waitStart=0;clock.advance(.3)');
 assert.equal(run('clock.beat'),4);assert.equal(run('beatGroups.length'),1);
 run('clock.resume(.3);clock.advance(.8)');assert.equal(run('clock.beat'),5)
});
test('open and browse a paused score, change views, restore position, leave loop',()=>{
 const {ctx,run}=exercise();
 class El{
  constructor(){this.children=[];this.classList={toggle(){}};this.scrollTop=0}
  append(e){this.children.push(e)}
  setAttribute(k,v){this[k]=String(v)}
  replaceChildren(...nodes){this.children=nodes[0]?.frag?nodes[0].children:nodes}
  getBoundingClientRect(){return {top:0}}
  showModal(){this.open=true} close(){this.open=false}
 }
 const ids={},get=id=>ids[id]??=new El();
 Object.assign(ctx,{$:get,document:{createElement:t=>Object.assign(new El(),{tagName:t}),createDocumentFragment:()=>Object.assign(new El(),{frag:true})},Option:class{},partIDs:['piano'],FAMS:['piano'],partOn:k=>k==='piano',partLabel:()=>'钢琴',focusPart:()=>'piano',noteName:()=> 'C4',labelFor:()=> 'A',scoreKit:()=>'',demoBars:Array.from({length:3},()=>({chords:[{beatStart:0,chord:'C'}]})),music:{piano:[{atMs:0,midi:60},{atMs:0,midi:64},{atMs:60000/84*.5,midi:67}]},presetTitle:'测试',pauseSong:on=>ctx.clock.pause(on,ctx.clock.last)});
 ctx.state.playing=true;
 run('initFolio();clock.advance(2.5);openFolio()');
 assert.ok(ctx.clock.paused);assert.equal(get('folioPages').children.length,3);
 const beats=()=>get('folioPages').children[0].children[1].children;
 assert.equal(beats().length,4);
 const pair=()=>beats()[0].children[1].children;
 assert.equal(pair()[0].children[1].children.length,2);
 assert.equal(pair()[1].children[0].textContent,'&');
 assert.equal(pair()[1].children[1].children[0].textContent,'C4');
 assert.equal(pair()[1].children[1].children[0].tagName,'span');
 get('readAs').value='key';get('readAs').onchange();
 assert.equal(pair()[0].children[1].children[0].textContent,'A');
 get('folioPages').children[2].onclick();assert.equal(get('barA').value,2);get('folioPart').onchange();
 get('resumeBook').onclick();assert.equal(ctx.clock.beat,5);assert.ok(!ctx.clock.paused);
 run('applyRange({a:1,b:1,loop:true},3);clock.advance(3.5);openFolio()');get('leaveLoop').onclick();
 assert.equal(ctx.clock.beat,5);assert.equal(ctx.clock.end,12);assert.equal(ctx.clock.range.loop,false);assert.equal(run('queue[cursor].scoreBeat'),5.5)
});
