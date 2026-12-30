// Offline performance of an authored score using the exact browser rule engine.
import {readFile,writeFile,open} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {GuitarSynth} from '../public/engine/synth.js';
import {compileComposition} from '../public/engine/composition.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const folder=process.argv[2],request=JSON.parse(await readFile(resolve(folder,'render-input.json'),'utf8'));
const manifest=JSON.parse(await readFile(resolve(root,'public/samples/expressive.json'),'utf8')),regions=[];
for(const r of manifest.samples){
 const wav=await readFile(resolve(root,'public/samples',r.path));let offset=12,pcm,sampleRate;
 while(offset+8<=wav.length){const tag=wav.toString('ascii',offset,offset+4),len=wav.readUInt32LE(offset+4);
  if(tag==='fmt '){if(wav.readUInt16LE(offset+8)!==1||wav.readUInt16LE(offset+10)!==1||wav.readUInt16LE(offset+22)!==16)throw Error('Expected mono PCM16 sample');sampleRate=wav.readUInt32LE(offset+12)}
  if(tag==='data')pcm=Float32Array.from({length:len/2},(_,i)=>wav.readInt16LE(offset+8+i*2)/32768);
  offset+=8+len+(len%2);
 }
 if(!pcm||!sampleRate)throw Error('Invalid sample');regions.push({...r,pcm,sampleRate});
}
let seed=request.seed>>>0;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
const rate=48000,engine=new GuitarSynth(rate,regions),plan=compileComposition(request.score,request.style,request.energy,random),pcm=Buffer.alloc(4096*2),entries=plan.log;
if(plan.durationMs>1260000)throw Error('Render duration exceeded');
let next=0;const total=Math.ceil(plan.durationMs*rate/1000);
const output=await open(resolve(folder,'guitar.wav'),'w',0o600);let frames=0,peak=0;
await output.write(Buffer.alloc(44));
try{
 while(frames<total){
  const count=Math.min(4096,total-frames);
  for(let i=0;i<count;i++){
   const now=(frames+i)*1000/rate;
   while(next<plan.notes.length&&plan.notes[next].atMs<=now)engine.pluck(plan.notes[next++]);
   const sample=engine.sample();if(!Number.isFinite(sample))throw Error('Invalid audio');peak=Math.max(peak,Math.abs(sample));pcm.writeInt16LE(Math.round(Math.max(-1,Math.min(1,sample))*32767),i*2);
  }
  await output.write(pcm,0,count*2);frames+=count;
 }
 const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(frames*2+36,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(rate*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(frames*2,40);await output.write(h,0,44,0);
}finally{await output.close()}
await writeFile(resolve(folder,'engine-log.json'),JSON.stringify({version:1,session_id:request.render_id,song_id:request.score.id,sample_rate:rate,truncated:false,entries}),{mode:0o600});
await writeFile(resolve(folder,'render-result.json'),JSON.stringify({duration_ms:frames/rate*1000,peak,finishReason:'score_end',seed:request.seed}),{mode:0o600});
