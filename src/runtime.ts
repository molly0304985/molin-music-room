import {loadSamples} from './samples.js';
import {Recorder} from './recording.js';
import type {GuitarSession,GuitarEvent,SongScore,HarmonyPhrase} from './score.js';
export interface RuntimeState {session:GuitarSession|null;events:GuitarEvent[];diagnostics:Record<string,number>;harmony?:HarmonyPhrase[];acoustic?:{active:boolean;energy:number;echo:number;calibrated:boolean}|null}
export class GuitarRuntime {
 private node:AudioWorkletNode|undefined;private loading:Promise<void>|undefined;
 private stream:MediaStream|undefined;private source:MediaStreamAudioSourceNode|undefined;private micEpoch=0;
 private pending=new Map<string,{resolve:()=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
 state:RuntimeState={session:null,events:[],diagnostics:{}};onState:(state:RuntimeState)=>void=()=>{};
 recorder=new Recorder(false);
 constructor(readonly context:AudioContext,readonly onError:()=>void,private manifest='./samples/manifest.json'){}
 async preload(){if(!this.loading)this.loading=this.load().catch(e=>{this.loading=undefined;throw e});return this.loading}
 private async load(){
  await this.context.audioWorklet.addModule(new URL('./worklet.js',import.meta.url));
  const regions=await loadSamples(this.context,this.manifest);
  const node=new AudioWorkletNode(this.context,'stringhand',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit'});this.node=node;
  node.onprocessorerror=()=>this.onError();node.port.onmessage=({data})=>{
   if(['pcm','record_start','record_done','telemetry'].includes(data.type)){this.recorder.message(data);return}
   if(data.type==='reply'){if(data.state){this.state=data.state;this.onState(this.state)}const p=this.pending.get(data.id);if(p){clearTimeout(p.timer);this.pending.delete(data.id);if(data.ok)p.resolve();else p.reject(new Error(data.error))}}
   else if(data.type==='state'){this.state=data;this.onState(data)}else if(data.type==='error'){console.error('[stringhand-worklet]',data.message??'渲染异常');this.onError()}
  };
  await this.rpc({type:'load',regions},regions.map(r=>r.pcm.buffer));node.connect(this.context.destination);
 }
 rpc(data:Record<string,unknown>,transfer:Transferable[]=[]):Promise<void>{
  if(!this.node)return Promise.reject(new Error('吉他尚未加载'));
  const id=String(data.id??crypto.randomUUID());
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('音频线程没有确认命令'))},8000);this.pending.set(id,{resolve,reject,timer});this.node!.port.postMessage({...data,id},transfer)});
 }
 configure(score:SongScore,sessionId:string,cursor:number,recordVocal=false){return this.rpc({type:'configure',score,sessionId,cursor,recordVocal})}
 configureImprov(bpm:number,barsPerPhrase:number,sessionId:string,cursor:number,recordVocal=false){return this.rpc({type:'configure_improv',bpm,barsPerPhrase,sessionId,cursor,recordVocal})}
 command(type:string,fields:Record<string,unknown>={}){return this.rpc({type,sessionId:this.state.session?.sessionId,...fields})}
 lease(until:number){this.node?.port.postMessage({type:'lease',until})}
 ack(localSeq:number,cursor:number){this.node?.port.postMessage({type:'ack',localSeq,cursor})}
 async enableMicrophone(){
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('此浏览器无法使用麦克风，仍可手动伴奏');
  const epoch=++this.micEpoch;
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false},video:false});
  if(epoch!==this.micEpoch||this.context.state==='closed'){stream.getTracks().forEach(t=>t.stop());return}
  this.stream?.getTracks().forEach(t=>t.stop());this.source?.disconnect();this.stream=stream;
  this.source=this.context.createMediaStreamSource(stream);this.source.connect(this.node!);
  if(this.context.state==='suspended')await this.context.resume();
  stream.getAudioTracks().forEach(t=>{t.onended=()=>this.disableMicrophone();t.onmute=()=>{this.command('microphone',{enabled:false}).catch(()=>{})};t.onunmute=()=>{this.command('microphone',{enabled:true}).catch(()=>{})}});
  await this.command('microphone',{enabled:true});
 }
 disableMicrophone(){this.micEpoch++;this.source?.disconnect();this.source=undefined;this.stream?.getTracks().forEach(t=>t.stop());this.stream=undefined;return this.command('microphone',{enabled:false}).catch(()=>{})}
 async close(){await this.disableMicrophone();this.node?.disconnect();await this.context.close()}
}
