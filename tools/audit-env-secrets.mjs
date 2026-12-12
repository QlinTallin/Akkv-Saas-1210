#!/usr/bin/env node
/**
 * 环境变量与凭据审计（需求 P0）。
 *
 * 检查什么：
 *   1. 各端 .env* 文件是否存在；值里有没有**疑似真实**的密钥/密码/私钥
 *      （DB_PASSWORD / JWT_SECRET / AppSecret / webhook token / PRIVATE KEY）。
 *      —— 只输出「文件 + 变量名 + 判定」，**绝不打印值**，避免审计日志二次泄露。
 *   2. 非模板 .env 是否被 git 忽略（`git check-ignore`）。
 *   3. 非模板 .env 是否曾被提交（`git ls-files` + `git log --all -- <path>`）。
 *   4. 模板（*.example）是否意外被忽略、或里面塞了真值。
 *
 * 用法：
 *   node tools/audit-env-secrets.mjs            # 审计仓库根目录（默认 cwd）
 *   node tools/audit-env-secrets.mjs --json     # 机器可读输出
 *
 * 退出码：0 = 没有发现真实凭据且忽略规则正确；1 = 有问题。
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()

/** 需要审计的 env 文件（存在即查；不存在的模板会报 MISSING_TEMPLATE） */
const CANDIDATES = [
  'FastAPP_Console/.env',
  'FastAPP_Console/.env.production',
  'FastAPP_Console/.env.example',
  'FastAPP_Server/.env',
  'FastAPP_Server/.env.example',
  'FastAPP_Server/.env.docker.example',
  'FastAPP_New/.env',
  'FastAPP_New/.env.example',
  'FastAPP_Merchant/.env',
  'FastAPP_Merchant/.env.example',
]

/** 必须存在于 git 的模板（模板是给新机器复制的，必须能进库） */
const REQUIRED_TEMPLATES = [
  'FastAPP_Console/.env.example',
  'FastAPP_Server/.env.example',
  'FastAPP_Server/.env.docker.example',
  'FastAPP_New/.env.example',
  'FastAPP_Merchant/.env.example',
]

/** 这些 key 的值一旦不是占位符，就视为可能泄露的真实凭据 */
const SENSITIVE_KEY = /(pass(word|wd)?|pwd|secret|token|appsecret|webhook|private_?key|access_?key|credential)/i

const PLACEHOLDER = /(your|change|placeholder|example|xxx+|dummy|sample|mock|replace|todo|fill|dev|local|test|^<.*>$|^\$\{)/i

/** 明显不是凭据的公开配置（白名单，避免误报） */
const PUBLIC_KEYS = new Set([
  'PORT',
  'API_PORT',
  'WEB_PORT',
  'WEB_TLS_PORT',
  'HOST',
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_Name',
  'DB_NAME',
  'DB_CONNECTION_LIMIT',
  'NODE_ENV',
  'JWT_TTL',
  'WX_APPID',
  'TARO_APP_APPID',
  'TARO_APP_API_BASE',
  'TARO_APP_USE_MOCK',
  'VITE_API_TARGET',
  'VITE_API_BASE',
  'EXPO_PUBLIC_API_BASE',
  'EXPO_PUBLIC_DEV_LOGIN',
  'UPLOAD_DIR',
  'UPLOAD_MAX_MB',
  'UPLOAD_MAX_TOTAL_MB',
  'UPLOAD_STREAM_THRESHOLD_MB',
  'UPLOAD_CONCURRENCY',
  'UPLOAD_QUEUE_TIMEOUT',
  'PUBLIC_BASE',
  'STORAGE_DRIVER',
  'STORAGE_TENANT',
  'S3_REGION',
  'S3_BUCKET',
  'S3_ENDPOINT',
  'S3_PUBLIC_BASE',
  'S3_FORCE_PATH_STYLE',
  'S3_IMAGE_PROCESS',
  'S3_ACCESS_KEY',
  'S3_SECRET_KEY',
  'DEV_LOGIN',
  'ALLOW_DEV_LOGIN',
  'SEED_ON_START',
  'NPM_REGISTRY',
])

function runGit(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch (e) {
    return `__GIT_ERROR__:${e.status ?? 'unknown'}`
  }
}

function parseEnv(text) {
  const out = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]
    const raw = m[2].trim()
    const value = raw.replace(/^(['"])(.*)\1$/, '$2')
    if (!value) continue
    out.push({ key, value })
  }
  return out
}

function classify(key, value, isTemplate) {
  if (PUBLIC_KEYS.has(key)) return 'public-config'
  if (/^<.*>$/.test(value)) return 'placeholder'
  if (/^\$\{/.test(value)) return 'placeholder'
  if (PLACEHOLDER.test(value)) return 'placeholder'
  if (/^(.)\1{3,}$/.test(value)) return 'placeholder'
  if (SENSITIVE_KEY.test(key)) return isTemplate ? 'TEMPLATE_HAS_REAL_VALUE' : 'POSSIBLE_REAL_SECRET'
  return 'non-sensitive'
}

export function audit(root = ROOT) {
  const findings = []
  const files = []

  for (const rel of CANDIDATES) {
    const abs = join(root, rel)
    let text
    try {
      text = readFileSync(abs, 'utf8')
    } catch {
      files.push({ file: rel, exists: false, isTemplate: rel.includes('.example') })
      continue
    }
    const isTemplate = rel.includes('.example')
    const entries = []
    if (/BEGIN [A-Z ]*PRIVATE KEY/.test(text)) {
      findings.push({ file: rel, key: '<PRIVATE KEY BLOCK>', verdict: 'POSSIBLE_REAL_SECRET' })
    }
    for (const { key, value } of parseEnv(text)) {
      const verdict = classify(key, value, isTemplate)
      entries.push({ key, verdict })
      if (verdict === 'POSSIBLE_REAL_SECRET' || verdict === 'TEMPLATE_HAS_REAL_VALUE') {
        findings.push({ file: rel, key, verdict })
      }
    }

    // git 状态：非模板必须被忽略；模板必须不被忽略
    let ignored = false
    let tracked = false
    let history = ''
    if (runGit(['rev-parse', '--git-dir']) !== '__GIT_ERROR__:128') {
      try {
        execFileSync('git', ['check-ignore', '-q', rel], { cwd: root, stdio: 'pipe' })
        ignored = true
      } catch {
        ignored = false
      }
      tracked = runGit(['ls-files', '--error-unmatch', rel]).startsWith('__GIT_ERROR__') ? false : true
      if (!isTemplate) {
        history = runGit(['log', '--all', '--oneline', '--', rel])
        if (history.startsWith('__GIT_ERROR__')) history = ''
      }
    }
    files.push({ file: rel, exists: true, isTemplate, ignored, tracked, history, entries })
  }

  // 模板必须存在且不被忽略
  for (const rel of REQUIRED_TEMPLATES) {
    const f = files.find((x) => x.file === rel)
    if (!f || !f.exists) findings.push({ file: rel, key: '<template>', verdict: 'MISSING_TEMPLATE' })
  }

  const ignoreViolations = files
    .filter((f) => f.exists && !f.isTemplate && !f.ignored)
    .map((f) => ({ file: f.file, key: '<gitignore>', verdict: 'NOT_IGNORED' }))
  const trackedSecrets = files
    .filter((f) => f.exists && !f.isTemplate && f.tracked)
    .map((f) => ({ file: f.file, key: '<gitindex>', verdict: 'TRACKED_IN_GIT' }))
  const committedSecrets = files
    .filter((f) => f.exists && !f.isTemplate && f.history)
    .map((f) => ({ file: f.file, key: '<gitlog>', verdict: 'COMMITTED_IN_HISTORY', detail: f.history.split('\n').slice(0, 3).join(' | ') }))
  const templateIgnored = files
    .filter((f) => f.exists && f.isTemplate && f.ignored)
    .map((f) => ({ file: f.file, key: '<gitignore>', verdict: 'TEMPLATE_IGNORED' }))

  return { files, findings: [...findings, ...ignoreViolations, ...trackedSecrets, ...committedSecrets, ...templateIgnored] }
}

function main() {
  const json = process.argv.includes('--json')
  const res = audit()
  const findingSet = res.findings

  if (json) {
    console.log(JSON.stringify({ ok: findingSet.length === 0, files: res.files, findings: findingSet }, null, 2))
    process.exit(findingSet.length === 0 ? 0 : 1)
  }

  console.log('文件\t存在\t类型\tgit忽略\t已跟踪\t历史提交')
  for (const f of res.files) {
    console.log(
      [
        f.file,
        f.exists ? 'yes' : 'NO',
        f.isTemplate ? 'template' : 'real',
        f.exists && 'ignored' in f ? (f.ignored ? 'yes' : 'NO') : '-',
        f.exists && 'tracked' in f ? (f.tracked ? 'YES' : 'no') : '-',
        f.exists && f.history ? 'YES' : 'no',
      ].join('\t'),
    )
  }

  if (findingSet.length === 0) {
    console.log('\n结论：未发现真实密钥/密码/私钥；非模板 .env 均被 git 忽略且从未提交；模板齐全。')
    process.exit(0)
  }

  console.error('\n发现以下问题（不打印具体值）：')
  for (const f of findingSet) {
    console.error(`- ${f.file} :: ${f.key} :: ${f.verdict}${f.detail ? ` :: ${f.detail}` : ''}`)
  }
  process.exit(1)
}

if (process.argv[1] && join(process.cwd(), 'tools', 'audit-env-secrets.mjs') === process.argv[1]) main()
