# -*- coding: utf-8 -*-
"""把 sql/*.sql 解析成紧凑的「表-字段-索引-外键」摘要，供人工核对，不改动源文件。"""
import re, glob, os, io, json

ROOT = r"D:\Saas(DeepSeek)\FastAPP_Server\sql"
files = sorted(glob.glob(os.path.join(ROOT, "*.sql")))
lines_out = []
tables = {}
order = []
alters = []

def strip_comments(sql):
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    sql = re.sub(r"--[^\n]*", "", sql)
    return sql

for f in files:
    name = os.path.basename(f)
    raw = open(f, encoding="utf-8").read()
    sql = strip_comments(raw)
    lines_out.append("## %s (%d lines)" % (name, raw.count("\n") + 1))
    # CREATE TABLE ... ( ... )
    for m in re.finditer(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\((.*?)\)\s*ENGINE", sql, flags=re.S | re.I):
        t = m.group(1)
        body = m.group(2)
        cols = []
        keys = []
        for part in re.split(r",\n", body):
            p = part.strip().rstrip(",")
            if not p:
                continue
            pm = re.match(r"`?(\w+)`?\s+([A-Za-z]+(?:\([^)]*\))?)", p)
            if pm and not re.match(r"(PRIMARY|UNIQUE|KEY|CONSTRAINT|INDEX)\b", p, re.I):
                col, typ = pm.group(1), pm.group(2)
                extra = ""
                if re.search(r"\bNOT NULL\b", p, re.I):
                    extra += " NOT NULL"
                dm = re.search(r"DEFAULT\s+([^,\s]+)", p, re.I)
                if dm:
                    extra += " DEFAULT " + dm.group(1)
                cm = re.search(r"COMMENT\s+'([^']*)'", p)
                if cm and cm.group(1):
                    extra += "  // " + cm.group(1)
                cols.append("%s %s%s" % (col, typ, extra))
            else:
                keys.append(re.sub(r"\s+", " ", p))
        if t not in tables:
            tables[t] = {"cols": [], "keys": [], "file": name, "comment": ""}
            order.append(t)
        tables[t]["cols"].extend(cols)
        tables[t]["keys"].extend(keys)
    cm = re.search(r"\)\s*ENGINE.*?COMMENT='([^']*)'", sql, re.I | re.S)
    for m in re.finditer(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\((.*?)\)\s*ENGINE[^;]*?COMMENT='([^']*)'", sql, flags=re.S | re.I):
        if m.group(1) in tables:
            tables[m.group(1)]["comment"] = m.group(3)
    # ALTER TABLE
    for m in re.finditer(r"ALTER\s+TABLE\s+`?(\w+)`?\s+([^;]+);", sql, flags=re.S | re.I):
        t = m.group(1)
        clause = re.sub(r"\s+", " ", m.group(2)).strip()
        alters.append((name, t, clause))
        if t in tables:
            cm2 = re.search(r"ADD\s+COLUMN\s+`?(\w+)`?\s+([A-Za-z]+(?:\([^)]*\))?)", clause, re.I)
            if cm2:
                tables[t]["cols"].append("%s %s  [%s]" % (cm2.group(1), cm2.group(2), name))

print("FILES: %d" % len(files))
print("TABLES: %d" % len(order))
for t in order:
    info = tables[t]
    print("\n### %s  (from %s)%s" % (t, info["file"], ("  // " + info["comment"]) if info["comment"] else ""))
    for c in info["cols"]:
        print("  - " + c)
    for k in info["keys"]:
        print("  * " + k)
print("\n\n## ALTER 摘要")
for a in alters:
    print("- %s: ALTER %s %s" % (a[0], a[1], a[2]))
