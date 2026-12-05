/**
 * 给"当前线上内容"拍一版快照
 *
 * 用途：cron 每天跑一次，防止"改了一周才发现坏了"。
 * 手动用：npm run content:snapshot
 *
 * 为什么不是接口调用：接口要带登录 token，cron 里放 token 是给自己挖坑。
 * 这个脚本直接连库，跑在容器里，只在服务器上可用。
 */
import { snapshotCurrent, listVersions } from '../src/services/content'
import { pool } from '../src/db'

async function main() {
  const note = process.argv[2] ?? `定时快照 ${new Date().toISOString().slice(0, 10)}`
  const { version } = await snapshotCurrent(note)
  const versions = await listVersions(5)
  console.log(`[snapshot] 已存档 v${version}：${note}`)
  console.log('[snapshot] 最近版本：', versions.map((v) => `v${v.version}`).join(' '))
  await pool.end()
}

main().catch(async (err) => {
  console.error('[snapshot] 失败：', err instanceof Error ? err.message : err)
  await pool.end().catch(() => undefined)
  process.exit(1)
})
