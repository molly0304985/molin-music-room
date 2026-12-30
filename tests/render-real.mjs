import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {SessionRuntime} from '../public/engine/session.js';
import {demoScore} from '../public/engine/score.js';
const manifest=JSON.parse(await readFile('public/samples/manifest.json','utf8'));
const regions=[];
for(const r of manifest.samples){
 const wav=await readFile('public/samples/'+r.path);let offset=12,pcm,sampleRate;
 while(offset+8<wav.length){const name=wav.toString('ascii',offset,offset+4),length=wav.readUInt32LE(offset+4);if(name==='fmt '){assert.equal(wav.readUInt16LE(offset+8),1);assert.equal(wav.readUInt16LE(offset+10),1);sampleRate=wav.readUInt32LE(offset+12);assert.equal(wav.readUInt16LE(offset+22),16)}if(name==='data'){pcm=Float32Array.from({length:length/2},(_,i)=>wav.readInt16LE(offset+8+i*2)/32768)}offset+=8+length+(length%2)}
 assert(pcm&&sampleRate);regions.push({...r,pcm,sampleRate});
}
let seed=42;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
const sr=44100,session=new SessionRuntime(sr,regions,random),out=new Float32Array(128),seconds=324;
const demo=Buffer.alloc(sr*24*2);let peak=0,zeroBlocks=0,clipped=0;const boundaryRms=[];let lastBar=-1;
session.configure(demoScore(),'real-render');session.start();
for(let frame=0;frame<seconds*sr;frame+=128){session.render(out);let square=0;for(let i=0;i<128;i++){assert(Number.isFinite(out[i]));square+=out[i]**2;peak=Math.max(peak,Math.abs(out[i]));if(Math.abs(out[i])>=.999)clipped++;if(frame+i<sr*24)demo.writeInt16LE(Math.round(Math.max(-1,Math.min(1,out[i]))*32767),(frame+i)*2)}const rms=Math.sqrt(square/128);if(rms<1e-7&&session.session.playback==='playing')zeroBlocks++;if(session.session.position.barIndex!==lastBar){if(lastBar>=0)boundaryRms.push(rms);lastBar=session.session.position.barIndex}}
session.stop();for(let i=0;i<sr*.1/128;i++)session.render(out);assert(out.every(x=>x===0));assert.equal(session.synth.activeVoices,0);assert.equal(session.session.playback,'ended');assert.equal(clipped,0);assert(zeroBlocks<5);assert(Math.min(...boundaryRms)>1e-5);
const header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(demo.length+36,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(sr,24);header.writeUInt32LE(sr*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(demo.length,40);
await writeFile('evidence/phase1/martin-demo.wav',Buffer.concat([header,demo]));
const report={seconds,peak,clipped,zeroBlocks,minimumChordBoundaryRms:Math.min(...boundaryRms),boundaries:boundaryRms.length,state:session.snapshot(),source:'Real bundled CC0 WAV, same SessionRuntime as AudioWorklet; offline render, not device listening test'};
await writeFile('evidence/phase1/real-render.json',JSON.stringify(report,null,2));console.log(report);
