import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(process.env.MOLIN_PAGE||new URL('../public/index.html',import.meta.url),'utf8');
const src=html.split('<script>')[1].split('</script>')[0];
new vm.Script(src);
function block(a,b){
 const begin=src.indexOf(a),end=src.indexOf(b,begin+a.length);
 assert.ok(begin>=0&&end>begin,a);
 return src.slice(begin,end)
}
const funcs=['applyTrackMute','applyMix','scoreKit','muteKey','toggleDrums','playNote','stopAll','scoreView','trackHere','scoreEvents'].map(name=>{
 const start=src.indexOf('function '+name+'(');
 assert.ok(start>=0,name);
 let n=0,i=src.indexOf('{',start);
 do{if(src[i]==='{')n++;if(src[i]==='}')n--;i++}while(n);
 return src.slice(start,i)
});
const code=block('// R20 practice','/* R19 •')+block('/* R19 •','function stopAll()')+funcs.join('\n')+'\n'+block('const jamKits=','function chosenKit')+'\n'+block('function drumPart(','function paintDrums')+'\n';
function room(){
 const elements={};
 function el(){return {children:[],hidden:false,style:{},classList:{toggle(){}},setAttribute(){},append(x){this.children.push(x);if(x.id)elements[x.id]=x},set innerHTML(s){this.children=Array.from(s.matchAll(/<(button|span)>?/g),()=>el())},getBoundingClientRect(){return{top:600}}}}
 const $=id=>elements[id]||=el();
 const FAMS=['wood','electric','bass','piano'];
 const ctx={$,document:{createElement:el,addEventListener(){}},innerHeight:800,addEventListener(){},FAMS,FAM:{wood:{label:'木吉他'},bass:{label:'电贝斯'},electric:{label:'电吉他'},piano:{label:'钢琴'}},state:{context:{currentTime:0},playing:true,instruments:{}},clock:{beat:0,remaining:0},demoBars:Array.from({length:16},()=>({chords:[{beatStart:0,chord:'C'}]})),music:{},queue:[],voices:new Set(),songParts:{},mutedKits:new Set(),bookKey:'',customTitle:'',presetTitle:'',customNotes:null,practiceMode:'',MIX:{wood:.85,electric:.5,bass:1,piano:.9,drums:1},instrument:()=>'wood',heldFamily:()=>'bass',pianoOpen:()=>false,noteName:n=>'N'+n,stage:{setPlaying(){},setSession(){},weather:{music(){}}},timer:0,hits:0,stops:0};
 for(const k of FAMS){ctx.state.instruments[k]={entry:0,muted:false,rt:{gain:{value:1,setTargetAtTime(v){this.value=v}}}};ctx.music[k]=[{midi:k==='bass'?39:60,atMs:0}]}
 for(const x of ['setBoard','sync','setMotion','paintDrums','showHarmony','readSheet','markPad','finishCoach','clearInterval','groupStrokes','drumGuide','closeSheet','silence','stopPlayAlongVoices','duck','releaseMic','tip'])ctx[x]=()=>{};
 ctx.hitPad=()=>ctx.hits++;ctx.recStop=()=>ctx.stops++;ctx.showMelody=()=>$('melodyCard').hidden=false;ctx.stopGuide=()=>$('melodyCard').hidden=true;
 const c=vm.createContext(ctx,{codeGeneration:{strings:false,wasm:false}});
 const run=s=>vm.runInContext(s,c,{timeout:1000});
 run(code+'\nconst mixOf=f=>MIX[f];queue=scoreEvents(music,{wood:0,electric:0,piano:0,bass:0},64).notes.concat(drumPart("folk"));initParts();');
 return {ctx,run,$,click:(k,j)=>$('part-'+k).children[j].onclick()}
}
test('R19 bass alone shows actual bass pitch, no piano hints',()=>{
 const {run,$}=room();run('for(const k of ["wood","electric","piano"])state.instruments[k].rt=null;scoreView()');
 assert.equal($('melodyCard').hidden,true);assert.match($('partLine').textContent,/电贝斯.*\nN39/);
});
test('R19 selecting a part does not solo it, switching back restores piano',()=>{
 const {run,click,$}=room();click('bass',0);assert.equal(run('soloPart'),'');assert.equal($('melodyCard').hidden,true);
 $('autoPart').onclick();assert.equal($('melodyCard').hidden,false);
 click('drums',0);assert.match($('partLine').textContent,/箱体/);
});
test('R19 switching solos preserves levels, mutes and auto drum state',()=>{
 const {ctx,run,click,$}=room();const v=k=>ctx.state.instruments[k].rt.gain.value;
 click('wood',2);click('bass',3);assert.equal(v('electric'),0);assert.equal(v('bass'),1);
 run('MIX.electric=.62;applyMix("electric");playNote({fam:"percussion",kit:"folk"})');assert.equal(v('electric'),0);assert.equal(ctx.hits,0);
 click('drums',3);run('playNote({fam:"percussion",kit:"folk"})');assert.equal(ctx.hits,1);assert.equal(v('bass'),0);
 $('allParts').onclick();assert.equal(v('electric'),.62);assert.equal(v('wood'),0);assert.equal(v('piano'),.9);
 click('drums',2);click('bass',3);click('bass',3);assert.ok(run('partOff("drums")'));
});
test('R19 end from pause keeps lineup, clears solo and runs original recording stop',()=>{
 const {ctx,click,run,$}=room();click('bass',3);ctx.state.pausedAll=true;$('jamEnd').onclick();
 assert.equal(ctx.stops,1);assert.equal(ctx.state.playing,false);assert.equal(run('soloPart'),'');assert.ok(run('FAMS.every(partOn)'));assert.equal(ctx.clock,null);
});
test('R19 entry, section rests, pause, waiting, natural end and next song',()=>{
 const {run}=room();assert.equal(run('state.instruments.bass.entry=4;queue=scoreEvents(music,{bass:4},64).notes;partIndex();partState("bass")'),'待进入');
 assert.equal(run('clock.beat=4;songParts.bass=[[2,4]];partState("bass")'),'休止');
 assert.equal(run('clock.beat=8;partState("bass")'),'演奏中');assert.equal(run('state.pausedAll=true;partState("bass")'),'暂停');
 assert.equal(run('state.pausedAll=false;clock.waiting=true;partState("bass")'),'等唱');
 assert.equal(run('stopAll();partState("bass")'),'已选');assert.equal(run('bookKey="jasmine";partState("drums")'),'未加入');
});



