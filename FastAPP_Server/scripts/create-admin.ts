/**
 * 建一个商家（或客户）账号。
 *
 * 用法：
 *   npm run admin:create -- --phone 17333537970 --role admin
 *   npm run admin:create -- --phone 17333537970 --role photographer --photographer qinglin
 *   npm run admin:create -- --phone 17333537970 --role customer
 *
 * --role        admin | photographer | customer（默认 admin）
 * --photographer  photographer 角色必填：qinglin | xiaqi
 * --name        显示名（默认用手机号后四位）
 *
 * 为什么用手机号而不是用户名：这个系统只有一种身份入口——微信/手机号。
 * 商家用同一套登录（微信扫码或手机号验证码），只是 role 不同，不需要另一套密码体系。
 */
import { parseArgs } from 'node:util'
import { exec, one } from '../src/db'
import { newId } from '../src/lib/id'

const ROLES = ['admin', 'photographer', 'customer'] as const
type Role = (typeof ROLES)[number]

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      phone: { type: 'string' },
      role: { type: 'string', default: 'admin' },
      photographer: { type: 'string' },
      name: { type: 'string' },
    },
    allowPositionals: false,
  })

  const phone = (values.phone ?? '').trim()
  const role = (values.role ?? 'admin').trim() as Role
  const photographer = (values.photographer ?? '').trim() || null

  if (!/^1[3-9]\d{9}$/.test(phone)) {
    console.error('✗ --phone 必须是 11 位手机号，例如 --phone 17333537970')
    process.exit(1)
  }
  if (!ROLES.includes(role)) {
    console.error(`✗ --role 只能是 ${ROLES.join(' / ')}`)
    process.exit(1)
  }
  if (role === 'photographer' && !['qinglin', 'xiaqi'].includes(photographer ?? '')) {
    console.error('✗ photographer 角色需要 --photographer qinglin 或 xiaqi')
    process.exit(1)
  }

  const existing = await one<{ id: string }>('SELECT id FROM users WHERE phone = ? LIMIT 1', [phone])
  const nickname = (values.name ?? '').trim() || `商家${phone.slice(-4)}`

  if (existing) {
    await exec(
      `UPDATE users
          SET role = ?, photographer = ?, nickname = COALESCE(NULLIF(nickname, ''), ?)
        WHERE id = ?`,
      [role, role === 'photographer' ? photographer : null, nickname, existing.id],
    )
    console.log(`✓ 已更新 ${phone} → role=${role}${photographer ? ` (${photographer})` : ''}`)
  } else {
    await exec(
      `INSERT INTO users (id, nickname, phone, role, photographer)
       VALUES (?, ?, ?, ?, ?)`,
      [newId(), nickname, phone, role, role === 'photographer' ? photographer : null],
    )
    console.log(`✓ 已创建 ${phone} → role=${role}${photographer ? ` (${photographer})` : ''}`)
  }

  console.log('')
  console.log('下一步：用这个手机号在小程序里走「手机号登录」，')
  console.log('        拿到的 token 就能调 /api/admin/* 接口。')
  console.log('        （开发模式验证码见后端日志，或 npm run dev 时手机号满 11 位自动回显）')
}

main().catch((err) => {
  console.error('[admin:create] 失败：', err instanceof Error ? err.message : err)
  process.exit(1)
})
