import type { Request } from 'express'

/**
 * 内存版限流 / 失败锁定。
 *
 * 单进程内有效，重启清零；多实例部署时每个实例各算一份。
 * 用途是挡脚本刷接口、挡验证码暴力猜（不是计费，也不是安全边界），
 * 所以不引入 Redis，先把明显的洞堵上。
 */

/** 固定窗口计数：windowMs 内同一 key 最多 limit 次 */
export class FixedWindowLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** 返回 true = 允许本次请求；false = 已超限 */
  take(key: string, now = Date.now()): boolean {
    const hit = this.hits.get(key)
    if (!hit || hit.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs })
      this.sweep(now)
      return true
    }
    if (hit.count >= this.limit) return false
    hit.count += 1
    return true
  }

  /** 表太大时顺手清过期项，避免被随机 IP 撑爆内存 */
  private sweep(now: number): void {
    if (this.hits.size < 10_000) return
    for (const [k, v] of this.hits) {
      if (v.resetAt <= now) this.hits.delete(k)
    }
  }
}

/**
 * 失败次数锁定：同一 key 连续失败 maxFailures 次，锁 lockMs 毫秒。
 * 成功后调用 reset 清零，避免"白天错 4 次、晚上再错 1 次就被锁"。
 */
export class FailureLock {
  private state = new Map<string, { count: number; lockedUntil: number }>()

  constructor(
    private readonly maxFailures: number,
    private readonly lockMs: number,
  ) {}

  /** 还没解封就返回剩余毫秒数，0 = 没锁 */
  lockedFor(key: string, now = Date.now()): number {
    const st = this.state.get(key)
    if (!st || st.lockedUntil <= now) return 0
    return st.lockedUntil - now
  }

  fail(key: string, now = Date.now()): void {
    const st = this.state.get(key) ?? { count: 0, lockedUntil: 0 }
    st.count += 1
    if (st.count >= this.maxFailures) {
      st.lockedUntil = now + this.lockMs
      st.count = 0
    }
    this.state.set(key, st)
  }

  reset(key: string): void {
    this.state.delete(key)
  }
}

/** 真实客户端 IP：index.ts 已 app.set('trust proxy', 1)，req.ip 会取 X-Forwarded-For */
export function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown'
}
