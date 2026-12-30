"""Acquire only the selected CC0 guitar, with immutable source and hashes."""
import hashlib, json, os, re, urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
proxy=os.environ.get('HTTPS_PROXY')
opener=urllib.request.build_opener(urllib.request.ProxyHandler({'https':proxy}) if proxy else urllib.request.ProxyHandler())
def get(url):
    with opener.open(urllib.request.Request(url,headers={'User-Agent':'stringhand-Spike'}),timeout=90) as r:return r.read()
repo='https://api.github.com/repos/sfzinstruments/Discord-SFZ-GM-Bank'
pin='7a9c478fe331f94f246d33332f0adedb25bbbe27'
base=f'https://raw.githubusercontent.com/sfzinstruments/Discord-SFZ-GM-Bank/{pin}/Discord%20GM/Melodic/026-Acoustic%20Guitar%20(steel)/'
sfz=get(base+'_MartinGM2-loop-sw.sfz')
assert b'License: Creative Commons CC0' in sfz
(ROOT/'licenses/Martin-original.sfz').write_bytes(sfz)
regions=[]; hashes={}; release=.5
for line in sfz.decode().splitlines():
    if '<group>' in line:release=float(re.search(r'ampeg_release=([\d.]+)',line)[1])
    if '<region>' not in line or 'sw_last=21' not in line:continue
    fields=dict(re.findall(r'(\w+)=([^ ]+)',line))
    if int(fields['pitch_keycenter'])>68:continue
    name=fields['sample']; audio=get(base+name)
    assert audio[:4]==b'RIFF' and audio[8:12]==b'WAVE'
    (ROOT/'public/samples'/name).write_bytes(audio)
    hashes[name]=hashlib.sha256(audio).hexdigest()
    regions.append(dict(path=name,rootMidi=int(fields['pitch_keycenter']),lowMidi=int(fields['lokey']),highMidi=int(fields['hikey']),release=release,lowVelocity=0,highVelocity=1))
manifest=dict(instrument='Martin HD28 — Jeff Learman',license='CC0-1.0',sourceCommit=pin,samples=regions)
(ROOT/'public/samples/manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding='utf-8')
(ROOT/'licenses/provenance.json').write_text(json.dumps(dict(repository=repo,commit=pin,sfzSha256=hashlib.sha256(sfz).hexdigest(),wavSha256=hashes,modifications='Original WAV bytes; SFZ key ranges retained. No embedded sustain loops used. Only guitar range E2–A4 bundled.',roundRobin='Source supplies one take per note; loader supports optional round-robin regions.'),indent=2),encoding='utf-8')
print(json.dumps(dict(samples=len(regions),bytes=sum((ROOT/'public/samples'/r['path']).stat().st_size for r in regions),commit=pin)))
