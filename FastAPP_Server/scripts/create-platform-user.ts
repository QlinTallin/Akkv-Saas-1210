/**
 * 建一个平台账号（我们自己的运营人员），或改它的角色。
 *
 * 用法：
 *   npm run platform:create -- --phone 13800000000 --role owner --name 老板
 *   npm run platform:create -- --phone 13900000000 --role support
 *
 * --role  owner | ops | support（默认 owner）
 *   owner   能改套餐、能暂停租户
 *   ops     能看所有租户与用量，不能改
 *   support 只读
 *
 * 为什么和 admin:create 分开：那是租户内的店长，这是平台方。两套表、两套令牌，
 * 混在一起就会出现"店长能看到别家工作室"这种事故。
 */
import { parseArgs } from 'node:util'
import { exec, one } from '../src/db'
import { newId } from '../src/lib/id'

const ROLES = ['owner', 'ops', 'support'] as const
type Role = (typeof ROLES)[number]

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      phone: { type: 'string' },
      role: { type: 'string', default: 'owner' },
      name: { type: 'string' },
      disable: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })

  const phone = (values.phone ?? '').trim()
  const role = (values.role ?? 'owner').trim() as Role

  if (!/^1[3-9]\d{9}$/.test(phone)) {
    console.error('✗ --phone 必须是 11 位手机号，例如 --phone 13800000000')
    process.exit(1)
  }
  if (!ROLES.includes(role)) {
    console.error(`✗ --role 只能是 ${ROLES.join(' / ')}`)
    process.exit(1)
  }

  const name = (values.name ?? '').trim() || `运营${phone.slice(-4)}`
  const status = values.disable ? 'disabled' : 'active'
  const existing = await one<{ id: string }>('SELECT id FROM platform_users WHERE phone = ? LIMIT 1', [phone])

  if (existing) {
    await exec('UPDATE platform_users SET role = ?, name = ?, status = ? WHERE id = ?', [
      role,
      name,
      status,
      existing.id,
    ])
    console.log(`✓ 已更新平台账号 ${phone} → role=${role}, status=${status}`)
  } else {
    await exec('INSERT INTO platform_users (id, phone, name, role, status) VALUES (?,?,?,?,?)', [
      newId(),
      phone,
      name,
      role,
      status,
    ])
    console.log(`✓ 已创建平台账号 ${phone} → role=${role}`)
  }

  console.log('')
  console.log('登录：POST /api/platform/login  { phone, code }')
  console.log('      开发环境（DEV_LOGIN=1）验证码默认 1234，可用 DEV_SMS_CODE 改')
  console.log('      令牌只对 /api/platform/* 有效，拿去调 /api/admin/* 会被拒。')
}

main().catch((err) => {
  console.error('[platform:create] 失败：', err instanceof Error ? err.message : err)
  process.exit(1)
})
