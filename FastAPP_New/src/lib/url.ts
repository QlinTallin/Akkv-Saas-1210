import { API_BASE } from '@/api/http'

/**
 * 后端返回的图片/下载地址 → 小程序真能加载的完整地址。
 *
 * 后端（FastAPP_Server）本地存储返回的 url 形如
 *   http://192.168.100.249:3000/uploads/orders/xxx.jpg
 * 但历史上也出现过「相对路径 /uploads/x.jpg」「协议相对 //host/x.jpg」
 * 「PUBLIC_BASE 配成 127.0.0.1」三种情况。小程序 Image / previewImage 只认
 * 带协议的完整地址，这里统一收口，页面里不要再自己拼字符串。
 *
 * 不做网络请求、不依赖 URL 构造函数（部分小程序基础库没有全局 URL）。
 */

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '0.0.0.0', '::1', '[::1]'])

interface AbsoluteParts {
  protocol: 'http' | 'https'
  host: string
  rest: string
}

function splitAbsolute(value: string): AbsoluteParts | null {
  const match = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(value)
  if (!match) return null
  return {
    protocol: match[1].toLowerCase() as 'http' | 'https',
    host: match[2],
    rest: match[3] || '/',
  }
}

function baseOrigin(): string {
  const absolute = splitAbsolute(API_BASE)
  return absolute ? `${absolute.protocol}://${absolute.host}` : ''
}

function isLoopback(hostWithPort: string): boolean {
  const host = hostWithPort.toLowerCase().replace(/:\d+$/, '')
  return LOCAL_HOSTS.has(host) || host.endsWith('.localhost')
}

/**
 * 统一把后端给的资源地址转成小程序可加载的完整地址。
 * - `https://` / `http://`：原样保留；只有 host 是 loopback（127.0.0.1 等）而接口
 *   不在 loopback 时，换成接口同源（真机永远访问不到电脑自己的 127.0.0.1）
 * - `//cdn.example.com/x.jpg`：按 API 地址的协议补全（Image 不吃协议相对地址）
 * - `/uploads/x.jpg`、`uploads/x.jpg`：拼到 TARO_APP_API_BASE 后面
 * - `data:`、`blob:`、`wxfile:`、`file:`（本地临时文件）：原样返回
 */
export function absoluteUrl(url?: string | null): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''

  const absolute = splitAbsolute(raw)
  if (absolute) {
    const apiOrigin = baseOrigin()
    const apiBase = splitAbsolute(API_BASE)
    // 后端把 PUBLIC_BASE 配成了 127.0.0.1/localhost：真机加载不了，换成接口域名
    if (isLoopback(absolute.host) && apiOrigin && apiBase && !isLoopback(apiBase.host)) {
      return `${apiOrigin}${absolute.rest}`
    }
    return raw
  }

  if (/^(data|blob|wxfile|file):/i.test(raw)) return raw

  if (raw.startsWith('//')) {
    const apiBase = splitAbsolute(API_BASE)
    return `${apiBase?.protocol ?? 'https'}:${raw}`
  }

  if (!API_BASE) return raw
  return `${API_BASE.replace(/\/+$/, '')}/${raw.replace(/^\/+/, '')}`
}
