import hashlib, json, os, shutil, sys, zipfile

ROOT = r"D:\Saas(DeepSeek)"
HAND = os.path.join(ROOT, "工作节点261205交接")
OUT = os.path.join(HAND, "源码快照")
PKGS = ["FastAPP_Server", "FastAPP_Console", "FastAPP_New", "FastAPP_Merchant"]
EXDIR = {"node_modules", "dist", "dist-h5", ".swc", "target", "data", "uploads",
         "发布包", "归档", ".git", ".backup", ".expo", ".cache", "coverage",
         ".pnpm-store", ".next", ".turbo"}
ENV_EXAMPLES = {".env.example", ".env.docker.example"}


def keep(name):
    if name in EXDIR:
        return False
    if name.startswith(".env"):
        return name in ENV_EXAMPLES
    if name.endswith((".log", ".zip", ".tsbuildinfo")):
        return False
    return True


def scrub(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            lines = f.readlines()
    except UnicodeDecodeError:
        return
    out = []
    for ln in lines:
        s = ln.strip()
        if s and not s.startswith("#") and "=" in s:
            k = s.split("=", 1)[0]
            out.append(f"{k}=<已配置>\n")
        else:
            out.append(ln)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.writelines(out)


def sha_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


stats = {}
if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)
for pkg in PKGS:
    src = os.path.join(ROOT, pkg)
    dst = os.path.join(OUT, pkg)
    n = 0
    total = 0
    entries = []
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = sorted(d for d in dirnames if keep(d))
        rel = os.path.relpath(dirpath, src)
        for f in sorted(filenames):
            if not keep(f):
                continue
            sp = os.path.join(dirpath, f)
            relf = f if rel == "." else os.path.join(rel, f)
            dp = os.path.join(dst, relf)
            os.makedirs(os.path.dirname(dp), exist_ok=True)
            shutil.copy2(sp, dp)
            if f in ENV_EXAMPLES:
                scrub(dp)
            sz = os.path.getsize(dp)
            entries.append((relf.replace(os.sep, "/"), sz))
            n += 1
            total += sz
    dig = hashlib.sha256()
    for relf, sz in sorted(entries):
        dp = os.path.join(dst, relf.replace("/", os.sep))
        dig.update(relf.encode() + b"\0" + sha_file(dp).encode() + b"\0" + str(sz).encode() + b"\n")
    stats[pkg] = {"files": n, "bytes": total, "sha256": dig.hexdigest()}
    print(pkg, n, total, dig.hexdigest())

json.dump(stats, open(os.path.join(HAND, "_work", "snapshot_stats.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

# zip
zpath = os.path.join(HAND, "源码快照-20261205.zip")
if os.path.exists(zpath):
    os.remove(zpath)
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for dirpath, dirnames, filenames in os.walk(OUT):
        dirnames.sort()
        for f in sorted(filenames):
            full = os.path.join(dirpath, f)
            arc = os.path.relpath(full, HAND).replace(os.sep, "/")
            z.write(full, arc)
zsize = os.path.getsize(zpath)
print("ZIP", zsize, sha_file(zpath))
stats["_zip"] = {"path": os.path.basename(zpath), "bytes": zsize, "sha256": sha_file(zpath)}
json.dump(stats, open(os.path.join(HAND, "_work", "snapshot_stats.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
