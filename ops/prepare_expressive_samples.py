"""Build a small CC0 acoustic-only bank. Never modifies the upstream repository."""
import concurrent.futures, hashlib, io, json, urllib.request, wave
from pathlib import Path
import numpy as np

ROOT=Path(__file__).resolve().parents[1]
COMMIT='57243cca85277dbcc120ce17c6178032f93c80f3'
BASE=f'https://raw.githubusercontent.com/sfzinstruments/karoryfer.shinyguitar/{COMMIT}/'
DEST=ROOT/'public/samples/expressive';DEST.mkdir(parents=True,exist_ok=True)
LICENSE=urllib.request.urlopen(BASE+'LICENSE',timeout=30).read()
assert b'CC0' in LICENSE
(ROOT/'licenses/Shinyguitar-CC0.txt').write_bytes(LICENSE)
regions=[];jobs={}
roots=[('db2',37),('e2',40),('gb2',42),('a2',45),('c3',48),('eb3',51),('gb3',54),('a3',57),('c4',60),('eb4',63),('gb4',66),('a4',69),('c5',72),('eb5',75),('gb5',78),('a5',81),('c6',84)]
for i,(note,midi) in enumerate(roots):
    low=35 if i==0 else (roots[i-1][1]+midi)//2+1
    high=88 if i==len(roots)-1 else (midi+roots[i+1][1])//2
    for layer in range(1,5):
        for rr in [1,2]:
            name=f'{note}_vl{layer}_rr{rr}_1.wav';jobs[name]=None
            regions.append(dict(path='expressive/'+name,rootMidi=midi,lowMidi=low,highMidi=high,lowVelocity=(layer-1)/4,highVelocity=layer/4 if layer<4 else 1.001,roundRobin=rr,release=.25,articulation='pluck',gain=1.5))
    for rr in [1,2]:
        name=f'{note}_release_rr{rr}_1.wav';jobs[name]=.5
        regions.append(dict(path='expressive/'+name,rootMidi=midi,lowMidi=low,highMidi=high,roundRobin=rr,release=.07,articulation='release'))
for rr in [1,2]:
    name=f'mute_strings1_rr{rr}_1.wav';jobs[name]=.3
    regions.append(dict(path='expressive/'+name,rootMidi=60,lowMidi=0,highMidi=127,roundRobin=rr,release=.06,articulation='mute'))
    # Actual recorded string release, used quietly on fingering changes; not a synthetic hiss.
    name=f'gb3_release_rr{rr}_1.wav'
    regions.append(dict(path='expressive/'+name,rootMidi=54,lowMidi=0,highMidi=127,roundRobin=rr,release=.08,articulation='noise'))
def download(item):
    name,seconds=item;data=urllib.request.urlopen(BASE+'Samples/acoustic/'+name,timeout=60).read()
    with wave.open(io.BytesIO(data)) as f:
        width=f.getsampwidth();rate=f.getframerate();channels=f.getnchannels();raw=f.readframes(f.getnframes() if seconds is None else min(f.getnframes(),int(seconds*rate)))
    if width==3:
        b=np.frombuffer(raw,dtype=np.uint8).reshape(-1,3).astype(np.int32);x=b[:,0]|(b[:,1]<<8)|(b[:,2]<<16);x=np.where(x>=8388608,x-16777216,x)/8388608
    else:x=np.frombuffer(raw,dtype='<i2').astype(float)/32768
    x=x.reshape(-1,channels).mean(axis=1);fade=min(len(x),int(rate*.06));x[-fade:]*=np.linspace(1,0,fade)
    with wave.open(str(DEST/name),'wb') as f:f.setnchannels(1);f.setsampwidth(2);f.setframerate(rate);f.writeframes((np.clip(x,-1,.9999)*32767).astype('<i2').tobytes())
    return name,dict(durationSeconds=len(x)/rate,sourceSha256=hashlib.sha256(data).hexdigest(),wavSha256=hashlib.sha256((DEST/name).read_bytes()).hexdigest())
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:hashes=dict(pool.map(download,jobs.items()))
manifest=dict(instrument='Shinyguitar acoustic — D. Smolken / Karoryfer',license='CC0-1.0',sourceCommit=COMMIT,samples=regions)
(ROOT/'public/samples/expressive.json').write_text(json.dumps(manifest,indent=2))
martin=json.loads((ROOT/'public/samples/manifest.json').read_text())
martin['samples']=[r for r in martin['samples'] if not r.get('articulation')]+[r for r in regions if r['articulation']!='pluck']
for r in martin['samples']:
    if r['path']=='MartinGM2_068_Ab4_1.wav':r['highMidi']=88
(ROOT/'public/samples/manifest.json').write_text(json.dumps(martin,indent=2))
(ROOT/'licenses/Shinyguitar-provenance.json').write_text(json.dumps(dict(repository='https://github.com/sfzinstruments/karoryfer.shinyguitar',commit=COMMIT,license='CC0-1.0',modifications='Acoustic microphone channel only. Mono 16-bit WAV at original sample rate; full recorded pluck tails, 0.5 s releases, 0.3 s mutes; 60 ms end fade. Four genuine velocity layers, two distinct recorded takes each. Seventeen genuine roots Db2-C6. MIDI 35-86 shifts at most 2 semitones; legacy MIDI 87-88 shifts 3-4. No string-separated recordings. Release samples also used as quiet string noise; no fabricated fret-slide recording.',files=hashes),indent=2))
print('Built',len(jobs),'WAV files;',sum(p.stat().st_size for p in DEST.glob('*.wav')),'bytes')
