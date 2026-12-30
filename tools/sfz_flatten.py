#!/usr/bin/env python3
"""sfz 展平器:#define 宏 + #include 递归内联 → 单文件 flat.sfz。

用法: python tools/sfz_flatten.py <主.sfz> <输出.flat.sfz>
注意:输出请放在与子 sfz 相同的目录(相对 sample 路径才能保持有效)。
"""
import re, sys
from pathlib import Path

def flatten(path, macros=None, depth=0, drop_dyn=None, current_dyn=None):
    if depth > 8:
        sys.exit('include 嵌套过深')
    macros = dict(macros or {})
    out = []
    for raw in Path(path).read_text(encoding='utf-8', errors='replace').splitlines():
        line = raw.split('//')[0].strip()
        if not line: continue
        if line.startswith('#define'):
            # define 行不做宏展开(否则 $DYN 的重定义会被旧值污染)
            m = re.match(r'#define\s+\$(\w+)\s+(.*)', line)
            if m:
                macros[m.group(1)] = m.group(2).strip()
                if m.group(1) == 'DYN' and drop_dyn:
                    current_dyn = m.group(2).strip()
            continue
        line = re.sub(r'\$(\w+)', lambda m: macros.get(m.group(1), '$' + m.group(1)), line)
        if line.startswith('#include'):
            if drop_dyn and current_dyn in drop_dyn:
                continue  # 按力度层丢弃(如 PP/MP 减载)
            inc = line[len('#include'):].strip().strip('"')
            out.append(flatten(Path(path).parent / inc, macros, depth + 1, drop_dyn, current_dyn))
            continue
        out.append(line)
    return '\n'.join(out)

def main():
    src, dst = sys.argv[1], sys.argv[2]
    drop = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
    text = flatten(src, drop_dyn=drop)
    Path(dst).write_text(text, encoding='utf-8')
    n_region = text.count('<region>')
    print(f'展平完成: {dst}({n_region} regions,{len(text)} bytes,丢弃层:{drop or "无"})')

if __name__ == '__main__':
    main()
