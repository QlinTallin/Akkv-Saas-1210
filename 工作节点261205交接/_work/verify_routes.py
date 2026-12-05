#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""逐条核对 routes.tsv 里的路由是否真的存在于 src/routes/*.ts。
做法：在对应文件原文里找 `.get('/orders/:id'` 这类调用（允许单双引号/反引号）。
输出：_work/verify_result.tsv + 汇总统计。
"""
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(os.path.dirname(BASE), "FastAPP_Server", "src", "routes")
ROUTES = os.path.join(BASE, "_work", "routes.tsv")
OUT = os.path.join(BASE, "_work", "verify_result.tsv")

rows = []
with open(ROUTES, encoding="utf-8") as fh:
    for line in fh:
        line = line.rstrip("\n")
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) < 5:
            continue
        rows.append(parts)

# 挂载前缀（来自 src/index.ts 的 app.use）
MOUNT = {
    "adminRouter": "/api/admin",
    "adminContentRouter": "/api/admin/content",
    "comicMediaRouter": "/api/admin/comic-cons",
    "contentDraftRouter": "/api/admin/content/draft",
    "adminCouponsRouter": "/api/admin/coupons",
    "adminPrefsRouter": "/api/admin",
    "adminStatsRouter": "/api/admin/stats",
    "adminTemplatesRouter": "/api/admin/schedule-templates",
    "authRouter": "/api/auth",
    "bindPhoneRouter": "/api",
    "backupRouter": "/api/admin/backup",
    "staffRouter": "/api/admin/staff",
    "couponsRouter": "/api/coupons",
    "miscRouter": "/api",
    "ordersRouter": "/api/orders",
    "payRouter": "/api/pay",
    "platformRouter": "/api/platform",
    "previewRouter": "/api/preview",
    "schedulesRouter": "/api/schedules",
    "siteRouter": "/api/site",
}

cache = {}
results = []
ok = miss = 0
for file_, lineno, router, method, path_, guard in rows:
    if method == "USE":
        continue
    key = file_
    if key not in cache:
        with open(os.path.join(SRC, file_), encoding="utf-8") as fh:
            cache[key] = fh.read()
    text = cache[key]
    m = method.lower()
    pat = r"\.%s\(\s*['\"`]%s['\"`]" % (m, re.escape(path_))
    hit = re.search(pat, text)
    full = MOUNT.get(router, "?") + ("" if path_ == "/" else path_)
    if hit:
        ok += 1
        line_of_hit = text[: hit.start()].count("\n") + 1
        results.append((file_, lineno, method, full, guard, "OK", str(line_of_hit)))
    else:
        miss += 1
        results.append((file_, lineno, method, full, guard, "MISS", "-"))

with open(OUT, "w", encoding="utf-8") as fh:
    fh.write("文件\t声明行\t方法\t完整路径\t单条鉴权\t核对\t命中行\n")
    for r in results:
        fh.write("\t".join(r) + "\n")

print("路由总数(含 router.use 前的业务路由):", len(results))
print("核对通过:", ok)
print("核对失败:", miss)
if miss:
    print("失败明细:")
    for r in results:
        if r[5] == "MISS":
            print("  ", r)

# 额外：每个 router 在 index.ts 里是否真的挂了
idx = open(os.path.join(os.path.dirname(SRC), "index.ts"), encoding="utf-8").read()
routers = sorted({r[2] for r in rows})
missing_mount = [x for x in routers if x not in idx]
print("router 变量在 index.ts 中出现的缺失:", missing_mount or "无")
print("index.ts 中 app.use 条数:", len(re.findall(r"app\.use\(", idx)))
