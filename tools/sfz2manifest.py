#!/usr/bin/env python3
"""sfz→茉林琴房 manifest 转换器(开源采样库通吃钥匙)。

用法:
  python tools/sfz2manifest.py <in.sfz> --out public/samples/<name>.json \
      --sample-dir public/samples/<name>/ --instrument "Name — Author" \
      --license CC0-1.0 [--credit "来源/作者/许可"] [--release 0.5] [--art pluck] [--copy]

支持两种 sfz 排版:单行式(<region> lokey=29 hikey=31)与多行式(<region> 换行写参数,
FreePats 风格)。支持 <global> 全局默认与 <group> 继承。

规则(对齐 src/samples.ts 校验):
  - path 必须落在 sample-dir 同目录树、.wav 结尾(FLAC 请先 ffmpeg 转 wav);
  - velocity 用 0-1 浮点(sfz 是 0-127,自动换算);
  - license 必须在引擎白名单(CC0-1.0/CC-BY-3.0/CC-BY-4.0/CC-BY-SA-4.0);
  - 低音区 midi 40-67 必须有 pluck 覆盖,输出时报告缺音。
"""
import argparse, json, re, shutil, sys
from pathlib import Path

ALLOWED = ['CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'CC-BY-SA-4.0']

def split_opcodes(text):
    out = {}
    for m in re.finditer(r'([a-zA-Z_0-9]+)=("[^"]*"|\S+)', text):
        out[m.group(1)] = m.group(2).strip('"')
    return out

def parse_blocks(path):
    """逐行扫,<tag> 开新块,裸 opcode 行并入当前块 → [(tag, ops_text)]"""
    blocks = []
    for raw in path.read_text(encoding='utf-8', errors='replace').splitlines():
        line = raw.split('//')[0].strip()
        if not line: continue
        m = re.match(r'^<(\w+)>(.*)$', line)
        if m:
            blocks.append((m.group(1).lower(), m.group(2)))
        elif blocks:
            blocks[-1] = (blocks[-1][0], blocks[-1][1] + ' ' + line)
    return blocks

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('sfz')
    ap.add_argument('--out', required=True)
    ap.add_argument('--sample-dir', required=True)
    ap.add_argument('--instrument', required=True)
    ap.add_argument('--license', default='CC0-1.0', choices=ALLOWED)
    ap.add_argument('--credit', default='')
    ap.add_argument('--release', type=float, default=0.5)
    ap.add_argument('--art', default='pluck', choices=['pluck', 'release', 'mute', 'noise'])
    ap.add_argument('--velmin', type=int, default=0, help='只收 hivel>=此值的力度层(多层大库减载)')
    ap.add_argument('--copy', action='store_true', help='把采样文件拷贝进 --sample-dir')
    a = ap.parse_args()
    if a.license not in ALLOWED:
        sys.exit('license 不在引擎白名单:' + a.license)
    src = Path(a.sfz).resolve(); base = src.parent
    sample_dir = Path(a.sample_dir); sample_dir.mkdir(parents=True, exist_ok=True)
    defaults = {}; group = {}; regions = []
    for tag, ops_text in parse_blocks(src):
        ops = split_opcodes(ops_text)
        if tag == 'global':
            defaults = ops
        elif tag == 'group':
            group = {**defaults, **ops}
        elif tag == 'region':
            r = {**defaults, **group, **ops}
            # sample 值可含空格(如「FF B-1.wav」),从原文行尾整体取
            ms = re.search(r'sample=(.+)$', ops_text, re.M)
            sample = ms.group(1).strip() if ms else r.get('sample')
            key = r.get('pitch_keycenter') or r.get('key')
            if key is None and sample:
                # Karoryfer 式省略:从文件名认音(c4_p_rr1.wav → C4=60)
                m = re.match(r'^([a-gA-G]#?)(-?\d+)', Path(sample.replace('\\', '/')).name)
                if m:
                    semi = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}[m.group(1)[0].lower()]
                    if '#' in m.group(1): semi += 1
                    key = 12 * (int(m.group(2)) + 1) + semi
            if not sample or key is None:
                continue  # 无基准音高的 region 引擎用不了(自动滤掉 noises 等)
            if re.search(r'(release|noises)', sample.replace('\\', '/'), re.I):
                continue  # 释放尾音与指弹噪音不做主音采样
            f = base / sample
            if not f.is_file():
                print('WARN 缺采样文件:', f); continue
            lo = int(float(r.get('lokey', key))); hi = int(float(r.get('hikey', key)))
            root = int(float(key))
            if 'transpose' in r: root -= int(float(r['transpose']))
            if 'tune' in r: root -= int(round(float(r['tune']) / 100))
            lovel = int(float(r.get('lovel', 0))); hivel = int(float(r.get('hivel', 127)))
            if hivel < a.velmin:
                continue  # 力度层减载
            rr = None
            if 'seq_length' in r and 'seq_position' in r and int(float(r['seq_length'])) > 1:
                rr = int(float(r['seq_position']))
            if 'sw_last' in r: rr = int(float(r['sw_last']))
            dest = sample_dir / Path(sample.replace('\\', '/')).name
            if a.copy: shutil.copy2(f, dest)
            regions.append({
                'path': dest.relative_to(sample_dir.parent).as_posix(),
                'rootMidi': max(0, min(127, root)),
                'lowMidi': max(0, min(127, lo)), 'highMidi': max(0, min(127, hi)),
                'release': float(r.get('ampeg_release', a.release)) or a.release,
                'lowVelocity': round(lovel / 127, 4), 'highVelocity': round(hivel / 127, 4),
                **({'roundRobin': rr} if rr else {}), 'articulation': a.art,
                '_lo': float(r.get('lorand', 0)),
            })
    # 随机选样(lorand/hirand)→ roundRobin:同组采样按 lorand 排序依次编号
    from collections import defaultdict
    buckets = defaultdict(list)
    for rg in regions: buckets[(rg['path'], rg['lowMidi'], rg['highMidi'], rg['lowVelocity'], rg['highVelocity'])].append(rg)
    merged = []
    for lst in buckets.values():
        if len(lst) > 1:
            lst.sort(key=lambda x: x['_lo'])
            for i, rg in enumerate(lst): rg['roundRobin'] = i + 1
        merged.extend(lst)
    regions = [{k: v for k, v in rg.items() if k != '_lo'} for rg in merged]
    regions.sort(key=lambda x: (x['rootMidi'], x.get('roundRobin', 0)))
    manifest = {'instrument': a.instrument, 'license': a.license, 'samples': regions}
    if a.credit: manifest['credit'] = a.credit
    Path(a.out).write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding='utf-8')
    pluck = [rg for rg in regions if rg['articulation'] == 'pluck']
    covered = {m for rg in pluck for m in range(rg['lowMidi'], rg['highMidi'] + 1)}
    missing = sorted(set(range(40, 68)) - covered)
    print(f'写出 {a.out}: {len(regions)} regions(乐器 {a.instrument},许可 {a.license})')
    print('低音区(40-67)覆盖:', '完整,可加载' if not missing else f'缺 {missing} —— 引擎会拒绝加载,先补齐再上')

if __name__ == '__main__':
    main()
