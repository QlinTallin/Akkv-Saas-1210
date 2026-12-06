import { useEffect, useRef } from 'react'

/**
 * 只在「页面可见」时按间隔刷新；页面切到后台立刻停，回到前台/窗口聚焦立刻拉一次。
 *
 * 为什么不用全站 setInterval：
 *  - 后台标签页里继续打接口纯浪费，笔记本合盖/切走时还会把 token 刷进日志；
 *  - 只给"当前路由真正需要的接口"挂轮询（订单详情 15s、订单列表 30s），
 *    别的地方一律手动/事件驱动。
 *
 * `task` 每次渲染都会更新到 ref 里，所以闭包永远拿最新的 props/state，
 * 不需要调用方 useCallback 包一层（乱加依赖反而容易把定时器重启成 1 次/渲染）。
 */
export function useVisiblePoll(task: () => void | Promise<void>, intervalMs: number, enabled = true) {
  const taskRef = useRef(task)
  taskRef.current = task

  useEffect(() => {
    if (!enabled) return
    let timer: number | undefined
    let stopped = false

    const run = () => {
      if (stopped || document.visibilityState !== 'visible') return
      try {
        void taskRef.current()
      } catch {
        // 轮询失败静默：用户主动操作时报错，轮询不弹红条
      }
    }
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const start = () => {
      stop()
      if (document.visibilityState === 'visible') timer = window.setInterval(run, intervalMs)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        run() // 切回前台立即拉一次，不等下一个间隔
        start()
      } else {
        stop()
      }
    }
    const onFocus = () => run()

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    start()
    return () => {
      stopped = true
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [intervalMs, enabled])
}
