import {readFile,writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {SessionRuntime} from '../public/engine/session.js';
import {AcousticGate} from '../public/engine/acoustics.js';
import {demoScore} from '../public/engine/score.js';
await mkdir('evidence/phase2',{recursive:true});
async function load(manifest){const data=JSON.parse(await readFile('public/samples/'+manifest,'utf8')),regions=[];
for(const r of data.samples){const wav=await readFile('public/samples/'+r.path);let offset=12,pcm,sampleRate;while(offset+8<wav.length){const name=wav.toString('ascii',offset,offset+4),length=wav.readUInt32LE(offset+4);if(name==='fmt '){assert.equal(wav.readUInt16LE(offset+10),1);sampleRate=wav.readUInt32LE(offset+12);assert.equal(wav.readUInt16LE(offset+22),16)}if(name==='data')pcm=Float32Array.from({length:length/2},(_,i)=>wav.readInt16LE(offset+8+i*2)/32768);offset+=8+length+(length%2)}regions.push({...r,pcm,sampleRate})}return regions}
const sr=8000,report={};
for(const bank of ['manifest.json','expressive.json']){
const regions=await load(bank),r=new SessionRuntime(sr,regions,()=>.5),reference=new Float32Array(sr*22);r.configure(demoScore(),'audio-'+bank);r.start(bank==='expressive.json'?'open_strum':'gentle_strum',.4);
let peak=0,silent=0,clipped=0;
for(let n=0;n<sr*324;n+=128){const out=new Float32Array(128);r.render(out);for(let i=0;i<128;i++){const v=out[i];assert(Number.isFinite(v));peak=Math.max(peak,Math.abs(v));if(Math.abs(v)>=.999)clipped++;if(n+i<reference.length)reference[n+i]=v}if(r.session.playback==='playing'&&out.every(v=>Math.abs(v)<1e-7))silent++}
assert.equal(r.session.playback,'ended');assert.equal(r.synth.activeVoices,0);assert.equal(clipped,0);assert(silent<5);
const cases=[];
for(const delay of [24,73,171,245])for(const voice of [false,true]){
const gate=new AcousticGate(sr),delayFrames=Math.round(sr*delay/1000);let active=0,first=-1,after=0;
for(let n=0;n<reference.length;n+=80){const ref=reference.slice(n,n+80),mic=Float32Array.from(ref,(_,i)=>{const k=n+i;const echo=(reference[k-delayFrames]??0)*.65+(reference[k-delayFrames-72]??0)*.13;const human=voice&&k>sr*5&&k<sr*9?.11*(Math.sin(k*.169+Math.sin(k/sr*31)*.4)+.35*Math.sin(k*.338)):0;return Math.tanh(echo)+human+.0002*Math.sin(k*1.73)});const state=gate.process(mic,ref);if(state.active){active++;if(first<0)first=n/sr;if(n>sr*11)after++}}
if(!voice)assert.equal(active,0,`instrument-only ${bank} ${delay} ms`);else{assert(first>=5&&first<5.6,`${bank} onset ${first}`);assert.equal(after,0)}cases.push({delay,voice,activeFrames:active,firstActiveSeconds:first});}
report[bank]={seconds:324,peak,clipped,unintendedSilentBlocks:silent,notes:r.synth.played,events:r.events().length,echoCases:cases};
}
await writeFile('evidence/phase2/audio.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
