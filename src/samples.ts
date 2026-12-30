export interface GuitarSampleRegion {
  path: string; rootMidi: number; lowMidi: number; highMidi: number;
  lowVelocity?: number; highVelocity?: number; roundRobin?: number; release: number;
  articulation?:'pluck'|'release'|'mute'|'noise';gain?:number;
}
export interface GuitarSampleManifest { instrument: string; license: string; samples: GuitarSampleRegion[] }
export interface LoadedRegion extends GuitarSampleRegion { pcm: Float32Array; sampleRate: number }
export async function loadSamples(context: AudioContext, path: string): Promise<LoadedRegion[]> {
  const url = new URL(path,location.href);
  const response=await fetch(url,{cache:'no-store'});
  if(!response.ok) throw new Error('采样授权已失效，请重新打开页面');
  const manifest:GuitarSampleManifest=await response.json();
  const licenseOK=['CC0-1.0','CC-BY-3.0','CC-BY-4.0','CC-BY-SA-4.0'].includes(manifest.license);
  if(!manifest.instrument || !licenseOK || !Array.isArray(manifest.samples) || !manifest.samples.length) throw new Error('Invalid sample manifest');
  const loaded:LoadedRegion[]=[];
  // Sequential decode keeps peak memory small on phones.
  for(const region of manifest.samples) {
    const relative=region.path.split('/').map(s=>/%[0-9a-f]{2}/i.test(s)?s:encodeURIComponent(s)).join('/');
    const sampleURL=new URL(relative,url);
    if(sampleURL.origin!==url.origin || !sampleURL.pathname.startsWith(new URL('.',url).pathname) || !/\.(wav|flac)$/i.test(sampleURL.pathname)) throw new Error('Invalid sample path');
    if(![region.rootMidi,region.lowMidi,region.highMidi,region.release].every(Number.isFinite) || region.lowMidi>region.highMidi || region.release<=0) throw new Error('Invalid sample region');
    const file=await fetch(sampleURL,{cache:'no-store'});
    if(!file.ok) throw new Error('吉他采样加载失败，请重试');
    const buffer=await context.decodeAudioData(await file.arrayBuffer());
    const pcm=new Float32Array(buffer.length);
    for(let ch=0;ch<buffer.numberOfChannels;ch++) {
      const data=buffer.getChannelData(ch);
      for(let i=0;i<pcm.length;i++) pcm[i]+=data[i]/buffer.numberOfChannels;
    }
    loaded.push({...region,pcm,sampleRate:buffer.sampleRate});
  }
  for(let midi=40;midi<=67;midi++) if(!loaded.some(r=>(r.articulation??'pluck')==='pluck'&&midi>=r.lowMidi && midi<=r.highMidi)) throw new Error('Incomplete guitar sample range');
  return loaded;
}
