import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 需求 1（P0）：环境变量与凭据。
 *
 * 验收方式：用仓库根目录的可复现审计脚本 `tools/audit-env-secrets.mjs` 断言
 *   - 没有任何疑似真实的密钥/密码/私钥（脚本只报文件+键名，不打印值）
 *   - 非模板 .env 被各 .gitignore 覆盖、从未进过 git 索引与历史
 *   - 模板（*.example）齐全且没有被误忽略
 * 另外直接读 .gitignore 兜底断言规则文本仍在（防止有人删规则后脚本被绕过）。
 */

const REPO_ROOT = join(import.meta.dirname, '..', '..')

const REAL_ENV_FILES = [
  'FastAPP_Console/.env',
  'FastAPP_Console/.env.production',
  'FastAPP_Server/.env',
  'FastAPP_New/.env',
  'FastAPP_Merchant/.env',
]

const TEMPLATE_FILES = [
  'FastAPP_Console/.env.example',
  'FastAPP_Server/.env.example',
  'FastAPP_Server/.env.docker.example',
  'FastAPP_New/.env.example',
  'FastAPP_Merchant/.env.example',
]

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): { exitCode: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(cmd, args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env })
    return { exitCode: 0, stdout, stderr: '' }
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string }
    return { exitCode: err.status ?? -1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' }
  }
}

function git(args: string[]) {
  return run('git', args)
}

test('审计脚本判定：未发现真实密钥/密码/私钥', () => {
  const result = run(process.execPath, [join(REPO_ROOT, 'tools', 'audit-env-secrets.mjs')])
  assert.equal(result.exitCode, 0, `审计失败：\n${result.stderr}`)
  assert.match(result.stdout, /结论：未发现真实密钥\/密码\/私钥/)
  // 表里每一行都是 real/template 判定，不允许出现 POSSIBLE_REAL_SECRET / COMMITTED_IN_HISTORY
  assert.doesNotMatch(result.stdout, /POSSIBLE_REAL_SECRET|TEMPLATE_HAS_REAL_VALUE|COMMITTED_IN_HISTORY|NOT_IGNORED|TRACKED_IN_GIT/)
})

test('审计脚本 JSON 模式：ok=true 且 findings 为空', () => {
  const result = run(process.execPath, [join(REPO_ROOT, 'tools', 'audit-env-secrets.mjs'), '--json'])
  assert.equal(result.exitCode, 0, result.stderr)
  const parsed = JSON.parse(result.stdout) as { ok: boolean; findings: Array<{ file: string; key: string; verdict: string }> }
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.findings, [])
})

test('所有真实 .env 都被 git 忽略（git check-ignore 生效）', () => {
  for (const rel of REAL_ENV_FILES) {
    assert.ok(existsSync(join(REPO_ROOT, rel)), `缺少本地 ${rel}（本机环境文件，不应提交）`)
    const r = git(['check-ignore', '-q', rel])
    assert.equal(r.exitCode, 0, `${rel} 未被 .gitignore 覆盖`)
  }
})

test('真实 .env 从未进入 git 索引，也从未被提交', () => {
  const tracked = git(['ls-files'])
  assert.equal(tracked.exitCode, 0)
  for (const file of tracked.stdout.split(/\r?\n/).filter(Boolean)) {
    // 中文路径会被 git 以 "..." + 八进制转义输出，末尾可能带一个引号，这里做容错
    const isEnv = /(^|\/)\.env(\.|"?$)/.test(file)
    const isTemplate = /\.example"?$/.test(file)
    assert.ok(!isEnv || isTemplate, `git 索引里出现了非模板环境文件：${file}`)
  }
  for (const rel of REAL_ENV_FILES) {
    const history = git(['log', '--all', '--oneline', '--', rel])
    assert.equal(history.exitCode, 0)
    assert.equal(history.stdout.trim(), '', `${rel} 出现在 git 历史中，需评估密钥轮换（不重写历史）：\n${history.stdout}`)
  }
})

test('模板文件齐全且没有被 .gitignore 误忽略', () => {
  for (const rel of TEMPLATE_FILES) {
    assert.ok(existsSync(join(REPO_ROOT, rel)), `缺少模板 ${rel}`)
    const r = git(['check-ignore', '-q', rel])
    assert.equal(r.exitCode, 1, `模板 ${rel} 被 .gitignore 忽略了，新机器无法复制`)
  }
})

test('各 .gitignore 规则文本仍然覆盖 .env*（除 *.example）', () => {
  const ignoreFiles = [
    '.gitignore',
    'FastAPP_Console/.gitignore',
    'FastAPP_Server/.gitignore',
    'FastAPP_New/.gitignore',
    'FastAPP_Merchant/.gitignore',
  ]
  for (const rel of ignoreFiles) {
    const abs = join(REPO_ROOT, rel)
    assert.ok(existsSync(abs), `缺少 ${rel}`)
    const text = readFileSync(abs, 'utf8')
    const lines = text.split(/\r?\n/).map((l) => l.trim())
    assert.ok(lines.includes('.env'), `${rel} 缺少 .env 规则`)
    assert.ok(lines.includes('.env.*'), `${rel} 缺少 .env.* 规则`)
    assert.ok(
      lines.some((l) => l === '!.env.example' || l === '!.env*.example'),
      `${rel} 缺少 !.env.example / !.env*.example 负向规则`,
    )
  }
})

test('模板里写的是占位值，不含真实密钥（不打印值）', () => {
  const json = run(process.execPath, [join(REPO_ROOT, 'tools', 'audit-env-secrets.mjs'), '--json'])
  const parsed = JSON.parse(json.stdout) as {
    files: Array<{ file: string; isTemplate?: boolean; entries?: Array<{ key: string; verdict: string }> }>
  }
  for (const f of parsed.files) {
    if (!f.isTemplate) continue
    for (const entry of f.entries ?? []) {
      assert.notEqual(entry.verdict, 'TEMPLATE_HAS_REAL_VALUE', `模板 ${f.file} 的 ${entry.key} 疑似真实值`)
    }
  }
})
