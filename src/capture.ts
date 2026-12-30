/** Bounded audio-thread capture. 24 kHz PCM, no encoder or network on the clock. */
export class Capture {
 private phase=0;private sumG=0;private sumV=0;private samples=0;private used=0;private total=0;
 private g=new Int16Array(24000);private v=new Int16Array(24000);
 readonly rate=24000;truncated=false;
 constructor(private inputRate:number,private vocal:boolean,private send:(g:Int16Array,v:Int16Array|null)=>void){}
 process(guitar:Float32Array,mic?:Float32Array){
  for(let i=0;i<guitar.length;i++){
   if(this.total>=24000*1200){this.truncated=true;return}
   this.sumG+=guitar[i];this.sumV+=mic?.[i]??0;this.samples++;this.phase+=this.rate;
   if(this.phase<this.inputRate)continue;this.phase-=this.inputRate;
   const pcm=(x:number)=>Math.round(Math.max(-1,Math.min(1,x))*32767);
   this.g[this.used]=pcm(this.sumG/this.samples);if(this.vocal)this.v[this.used]=pcm(this.sumV/this.samples);
   this.sumG=0;this.sumV=0;this.samples=0;this.used++;this.total++;if(this.used===this.g.length)this.flush();
  }
 }
 flush(){if(!this.used)return;this.send(this.g.slice(0,this.used),this.vocal?this.v.slice(0,this.used):null);this.used=0}
}
