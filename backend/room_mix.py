"""Centered dry signal with parallel room mix. Block convolution keeps long scores bounded in RAM."""
from pathlib import Path
import json,math,re,subprocess,tempfile
import numpy as np
from scipy import signal
CHAIN='highpass=f=55,equalizer=f=180:t=q:w=0.7:g=1.5,equalizer=f=700:t=q:w=0.8:g=-1.0,highshelf=f=1900:t=q:w=0.7:g=-3.0,acompressor=threshold=0.035:ratio=2:attack=12:release=140:knee=3:makeup=1:mix=0.7'
RATE=48000

def run(args):
    return subprocess.run(['ffmpeg','-hide_banner','-nostdin','-y',*args],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=180)

def encode_room(source,destination):
    source=Path(source);destination=Path(destination)
    with tempfile.TemporaryDirectory(prefix='.room-',dir=source.parent) as tmp:
        tmp=Path(tmp);bodyfile=tmp/'body.f32';wetfile=tmp/'wet.f32';mixfile=tmp/'mix.f32'
        run(['-i',str(source),'-af',CHAIN,'-ar',str(RATE),'-ac','1','-f','f32le',str(bodyfile)])
        body=np.memmap(bodyfile,dtype='<f4',mode='r');n=len(body);window=min(n,int(30.6*RATE))
        rng=np.random.default_rng(926);length=int(.65*RATE);t=np.arange(length)/RATE;irs=[]
        for channel in range(2):
            ir=rng.normal(size=length)*np.exp(-6.9078*np.maximum(t-.027,0)/.48);ir[t<.027]=0
            ir=signal.sosfilt(signal.butter(2,4200,fs=RATE,output='sos'),ir)
            ir=signal.sosfilt(signal.butter(2,180,btype='highpass',fs=RATE,output='sos'),ir)
            ir/=np.sqrt(np.sum(ir**2));ir*=.75
            for delay,amp in zip([.018,.029,.041,.056,.073,.094],[.48,.35,.27,.2,.14,.1]):
                ir[int((delay+channel*.0017+rng.uniform(-.001,.001))*RATE)]+=amp
            ir[-480:]*=np.linspace(1,0,480);irs.append(ir)
        with wetfile.open('wb') as output:
            history=np.zeros(length-1)
            for pos in range(0,n,65536):
                chunk=np.asarray(body[pos:pos+65536],dtype=float);joined=np.concatenate([history,chunk])
                wet=np.column_stack([signal.fftconvolve(joined,ir)[length-1:length-1+len(chunk)] for ir in irs])
                output.write(wet.astype('<f4').tobytes());history=joined[-(length-1):]
        wet=np.memmap(wetfile,dtype='<f4',mode='r',shape=(n,2))
        body_energy=np.mean(np.asarray(body[:window],dtype=float)**2);wet_energy=np.mean(np.asarray(wet[:window],dtype=float)**2)
        scale=10**(-14/20)*math.sqrt(body_energy/max(wet_energy,1e-30));peak=0
        with mixfile.open('wb') as output:
            for pos in range(0,n,65536):
                mixed=np.asarray(body[pos:pos+65536],dtype=float)[:,None]+np.asarray(wet[pos:pos+65536],dtype=float)*scale
                peak=max(peak,float(np.max(abs(mixed))));output.write(mixed.astype('<f4').tobytes())
        raw=['-f','f32le','-ar',str(RATE),'-ac','2','-i',str(mixfile)]
        measured=run([*raw,'-t','30.6','-af','loudnorm=print_format=json','-f','null','-'])
        loud=json.loads(re.findall(rb'\{[^{}]+\}',measured.stderr)[-1]);level=float(loud['input_i'])
        gain=0 if not math.isfinite(level) else min(12.,-23-level)
        # Preserve headroom on material louder than this reference, without hard limiting.
        if peak>0:gain=min(gain,-1.5-20*math.log10(peak))
        run([*raw,'-af',f'volume={gain}dB','-codec:a','libmp3lame','-b:a','192k','-f','mp3',str(destination)])
        destination.chmod(0o600)
        del body,wet
        return {'preset':'room-v2','gain_db':gain,'calibration_seconds':min(30.6,n/RATE),'sample_rate':RATE,'channels':2}

if __name__=='__main__':
    import sys
    print(json.dumps(encode_room(sys.argv[1],sys.argv[2])))
