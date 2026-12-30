#!/usr/bin/env python3
"""wav 采样入库预处理:下混单声道 + 峰值归一化 + 2ms 淡入/30ms 淡出 + 尾部静音裁剪。

用法: python tools/prep_samples.py <目录> [--target 1.0]   # target=目标峰值 dBFS(正数),1.0≈-1dBFS
说明:纯 python(wave+array),不依赖 numpy;大采样库批量跑会慢,功能正确优先。
"""
import argparse, array, wave
from pathlib import Path

def process(p, target_db):
    with wave.open(str(p), 'rb') as w:
        n = w.getnframes(); ch = w.getnchannels(); sw = w.getsampwidth(); sr = w.getframerate()
        if sw != 2:
            print('SKIP(非16bit PCM):', p.name); return False
        raw = w.readframes(n)
    data = array.array('h'); data.frombytes(raw)
    if ch > 1:
        mono = array.array('h', [sum(data[i*ch:(i+1)*ch]) // ch for i in range(n)])
    else:
        mono = data
    m = len(mono)
    if not m: return False
    peak = max(abs(x) for x in mono) or 1
    gain = 32767 * (10 ** (-target_db / 20)) / peak
    thresh = int(peak * 0.001)  # ≈ -60dB 以下算静音
    last = m - 1
    for i in range(m - 1, -1, -1):
        if abs(mono[i]) > thresh:
            last = min(m - 1, i + int(0.05 * sr)); break  # 保留 50ms 余韵
    fade_in = max(1, int(0.002 * sr)); fade_out = max(1, int(0.03 * sr))
    out = array.array('h')
    for i in range(last + 1):
        v = mono[i] * gain
        if i < fade_in: v *= i / fade_in
        if i > last - fade_out: v *= max(0.0, (last - i) / fade_out)
        out.append(int(max(-32768, min(32767, v))))
    with wave.open(str(p), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(out.tobytes())
    return True

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dir'); ap.add_argument('--target', type=float, default=1.0)
    a = ap.parse_args()
    files = sorted(Path(a.dir).rglob('*.wav'))
    ok = sum(1 for p in files if process(p, a.target))
    print(f'预处理完成 {ok}/{len(files)} 个 wav(下混单声道 · 峰值 -{a.target}dBFS · 淡入淡出 · 静音裁剪)')

if __name__ == '__main__':
    main()
