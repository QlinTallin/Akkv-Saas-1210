#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Parse Express route registrations from FastAPP_Server/src/routes/*.ts.
Read-only. Emits TSV: file \t line \t router \t method \t path \t middleware
"""
import os, re, sys, json

BASE = r"D:\Saas(DeepSeek)\FastAPP_Server\src\routes"
files = sorted(f for f in os.listdir(BASE) if f.endswith('.ts'))

def scan_call(src, start_paren):
    """Given index of '(' return index of matching ')' and inner text, quote-aware."""
    depth = 0
    i = start_paren
    n = len(src)
    in_s = None
    while i < n:
        c = src[i]
        if in_s:
            if c == '\\':
                i += 2
                continue
            if c == in_s:
                in_s = None
            i += 1
            continue
        if c in "'\"`":
            in_s = c
            i += 1
            continue
        if c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return i, src[start_paren+1:i]
        i += 1
    return -1, ''

rows = []
for fn in files:
    p = os.path.join(BASE, fn)
    src = open(p, encoding='utf-8').read()
    # router-level .use
    for m in re.finditer(r'([A-Za-z]+Router)\.use\(([^)]*)\)', src):
        line = src.count('\n', 0, m.start()) + 1
        rows.append((fn, line, m.group(1), 'USE', m.group(2).strip(), '(router-level)'))
    for m in re.finditer(r'([A-Za-z]+Router)\.(get|post|put|patch|delete)\(', src):
        router, method = m.group(1), m.group(2).upper()
        paren = src.index('(', m.start())
        end, inner = scan_call(src, paren)
        line = src.count('\n', 0, m.start()) + 1
        # first argument = path
        mm = re.match(r"\s*(['\"])(.+?)\1", inner, re.S)
        if not mm:
            rows.append((fn, line, router, method, '???UNPARSED', inner[:120]))
            continue
        path = mm.group(2)
        rest = inner[mm.end():].lstrip()
        rest = rest.lstrip(',').strip()
        # middleware ends at first `h(` or `async` at depth 0; also strip trailing handler
        mw = []
        # split top-level args
        args = []
        depth = 0
        cur = ''
        in_s = None
        i = 0
        while i < len(rest):
            c = rest[i]
            if in_s:
                cur += c
                if c == '\\':
                    cur += rest[i+1] if i+1 < len(rest) else ''
                    i += 2
                    continue
                if c == in_s:
                    in_s = None
                i += 1
                continue
            if c in "'\"`":
                in_s = c
                cur += c
            elif c in '([{':
                depth += 1
                cur += c
            elif c in ')]}':
                depth -= 1
                cur += c
            elif c == ',' and depth == 0:
                args.append(cur.strip())
                cur = ''
            else:
                cur += c
            i += 1
        if cur.strip():
            args.append(cur.strip())
        # middleware = args that are simple identifiers / known guards
        for a in args:
            if re.fullmatch(r'[A-Za-z_$][\w$]*', a):
                mw.append(a)
        rows.append((fn, line, router, method, path, ','.join(mw) if mw else '-'))

for r in rows:
    print('\t'.join(str(x) for x in r))
print(f"\nTOTAL_ROWS={len(rows)}", file=sys.stderr)
