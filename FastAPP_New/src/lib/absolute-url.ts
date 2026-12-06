/**
 * 纯函数版资源地址解析：不依赖任何运行时，方便用 Node 直接跑单测。
 *
 * 这是唯一需要"判断地址该怎么拼"的地方，`lib/url.ts` 只是把 API_BASE 注入进来。
 * 规则（顺序很重要，先判断绝对地址，绝不改写它）：
 *   1. `http://` / `https://` 绝对地址：**原样返回**，一个字符都不动；
 *   2. `data:` / `blob:` / `wxfile:` / `file:`（本地临时文件）：原样返回；
 *   3. `//host/x.jpg` 协议相对：按 apiBase 的协议补全（没有 apiBase 时默认 https）；
 *   4. `/uploads/x.jpg`、`uploads/x.jpg` 相对路径：拼到 apiBase 后面；
 *   5. 其它（空串、只有空格）：空串返回，apiBase 缺失时原样返回。
 *
 * 历史坑：旧实现会在"绝对地址的 host 是 127.0.0.1/localhost"时重写 host 拼 rest，
 * 如果 rest/切分逻辑再出问题就会把 `/uploads/t-default/delivery/2026/12/xxx.jpg`
 * 这种深路径拼坏（真机出现过 `uploads/t-default.xxx.jpg` 的畸形地址）。
 * 现在的原则是绝对地址不做任何重写，宁可让地址原样失败，也不偷偷改路径。
 */
const PASSTHROUGH = /^(data|blob|wxfile|file):/i

export function resolveAbsoluteUrl(url?: string | null, apiBase?: string | null): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''

  // 1) 已经是 http(s) 绝对地址：原样返回（深路径、查询串、hash 全部保留）
  if (/^https?:\/\//i.test(raw)) return raw

  // 2) 本地临时文件 / data / blob：原样返回
  if (PASSTHROUGH.test(raw)) return raw

  const base = String(apiBase ?? '')
    .trim()
    .replace(/\/+$/, '')

  // 3) 协议相对地址：按接口地址的协议补全
  if (raw.startsWith('//')) {
    const protocol = /^http:\/\//i.test(base) ? 'http' : 'https'
    return `${protocol}:${raw}`
  }

  // 4) 相对路径：拼到接口地址后面
  if (!base) return raw
  return `${base}/${raw.replace(/^\/+/, '')}`
}
