import glob, os
from docx import Document
src = r"C:\Users\LinKai\Desktop\备份盘\QTNA标准Sop"
out = r"D:\Saas(DeepSeek)\_proto\sop"
for f in sorted(glob.glob(os.path.join(src, "*.docx"))):
    name = os.path.splitext(os.path.basename(f))[0]
    d = Document(f)
    lines = []
    for p in d.paragraphs:
        t = p.text.strip()
        if t:
            style = p.style.name if p.style is not None else ""
            lines.append(("## " if style.startswith("Heading") else "") + t)
    for i, tb in enumerate(d.tables):
        lines.append(f"\n[TABLE {i+1}]")
        for r in tb.rows:
            cells = [c.text.strip().replace("\n", " ") for c in r.cells]
            lines.append("| " + " | ".join(cells) + " |")
    dst = os.path.join(out, name + ".txt")
    with open(dst, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    print(name, len("\n".join(lines)), "chars")
