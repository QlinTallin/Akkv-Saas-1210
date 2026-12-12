/**
 * 环境变量 / 凭据守护测试（P0）。
 *
 * 目标不是"跑一下脚本看看"，而是把上线的底线钉在 CI 里：
 *  1. 各子项目真实 .env*（除 *.example 模板）必须被 git 忽略；
 *  2. 模板文件（.env.example / .env.docker.example）必须还能进库；
 *  3. 被跟踪的文件里不允许出现私钥头、真实 AppSecret / S3 密钥；
 *  4. 密钥轮换清单文档必须存在（防止有人删了就忘）。
 *
 * 注意：真实 .env 的内容**由 git ignore 保护**，本测试只检查"是否被忽略"，
 * 不读取其内容——开发者本机可以放真密钥，只要它不进库。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 从 FastAPP_Server 往上找仓库根（含 .git 与 FastAPP_Server 目录） */
function repoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, '.git')) && existsSync(join(dir, 'FastAPP_Server'))) return dir
    const parent = join(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  throw new Error(`找不到仓库根（cwd=${process.cwd()}）`)
}

const ROOT = repoRoot()

/** git check-ignore：true = 被忽略 */
function ignored(relPath: string): boolean {
  const r = spawnSync('git', ['check-ignore', '-q', relPath], { cwd: ROOT })
  if (r.status === 0) return true
  if (r.status === 1) return false
  throw new Error(`git check-ignore 失败：${relPath} ${r.stderr?.toString() ?? ''}`)
}

/** git 跟踪的文件列表（相对仓库根，NUL 分隔以兼容中文路径） */
function trackedFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return out.split('\0').filter(Boolean)
}

function parseEnv(text: string): Map<string, string> {
  const env = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1] as string
    const value = (m[2] as string).trim().replace(/^["']|["']$/g, '')
    env.set(key, value)
  }
  return env
}

/** 占位符判定：空 / 明显假值 / 本仓库沿用的 dev 值 */
function isPlaceholder(value: string): boolean {
  if (value === '') return true
  const v = value.toLowerCase()
  return ['change', 'placeholder', 'dev-only', 'your-', 'xxx', '<', 'example', 'todo', 'dummy', 'test'].some((s) =>
    v.includes(s),
  )
}

test('真实 .env* 全部被 git 忽略（Console/Server/New/Merchant）', () => {
  const real = [
    'FastAPP_Server/.env',
    'FastAPP_Console/.env',
    'FastAPP_Console/.env.production',
    'FastAPP_New/.env',
    'FastAPP_Merchant/.env',
  ].filter((p) => existsSync(join(ROOT, p)))
  assert.ok(real.length >= 4, `实际存在的 .env 太少（${real.length}），检查是否在错误目录运行`)
  for (const p of real) assert.equal(ignored(p), true, `${p} 没有被 .gitignore 忽略，密钥会进库`)
})

test('模板 .env.example / .env.docker.example 可进库（放行规则有效）', () => {
  const examples = [
    'FastAPP_Server/.env.example',
    'FastAPP_Server/.env.docker.example',
    'FastAPP_Console/.env.example',
    'FastAPP_Merchant/.env.example',
  ].filter((p) => existsSync(join(ROOT, p)))
  assert.ok(examples.length >= 3)
  for (const p of examples) assert.equal(ignored(p), false, `${p} 被误忽略：新环境部署时会找不到模板`)
})

test('被 git 跟踪的文件里没有私钥文件 / PEM 私钥头', () => {
  const tracked = trackedFiles()
  const keyish = tracked.filter((p) => /\.(pem|key|p12|pfx|jks|keystore)$/i.test(p))
  assert.deepEqual(keyish, [], `发现私钥类文件被跟踪：${keyish.join(', ')}`)

  // git grep 跳过二进制、只查被跟踪内容；退出码 1 = 没有任何命中，正是期望
  const g = spawnSync(
    'git',
    ['grep', '-lI', '-E', 'BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY', '--', '.', ':(exclude)pnpm-lock.yaml'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  )
  assert.notEqual(g.status, null, 'git grep 执行失败')
  assert.equal(g.status, 1, `发现 PEM 私钥内容：${g.stdout}`)
})

test('被跟踪的 env 模板里不含真实 AppSecret / S3 密钥', () => {
  const templates = trackedFiles().filter((p) => /(^|\/)\.env[^/]*\.example$/.test(p))
  assert.ok(templates.length >= 3, `模板太少：${templates.join(', ')}`)
  const secretKeys = /(APPSECRET|APP_SECRET|ACCESS_KEY|SECRET_KEY|API_V3_KEY|MCHID|SERIAL_NO|DB_PASSWORD|MYSQL_ROOT_PASSWORD|JWT_SECRET)/i
  for (const rel of templates) {
    const env = parseEnv(readFileSync(join(ROOT, rel), 'utf8'))
    for (const [key, value] of env) {
      if (!secretKeys.test(key)) continue
      assert.ok(
        isPlaceholder(value),
        `模板 ${rel} 的 ${key} 不是占位符（值长度 ${value.length}），真实密钥不能进模板`,
      )
    }
  }
})

test('密钥轮换清单文档存在且覆盖关键项', () => {
  const doc = join(ROOT, '文档', '密钥轮换清单.md')
  assert.equal(existsSync(doc), true, '缺少 文档/密钥轮换清单.md，上线前不知道要换哪些密钥')
  const text = readFileSync(doc, 'utf8')
  for (const key of ['JWT_SECRET', 'DB_PASSWORD', 'WX_APPSECRET', 'WXPAY_API_V3_KEY', 'S3_ACCESS_KEY', 'DEV_LOGIN']) {
    assert.ok(text.includes(key), `轮换清单没提到 ${key}`)
  }
})
