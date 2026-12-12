import express from 'express'
import cors from 'cors'
import fs from 'node:fs'
import path from 'node:path'
import { config, assertConfig } from './config'
import { pool } from './db'
import { errorHandler, notFoundHandler } from './http'
import { authRouter, bindPhoneRouter } from './routes/auth'
import { siteRouter } from './routes/site'
import { previewRouter } from './routes/preview'
import { staffRouter } from './routes/staff'
import { backupRouter } from './routes/backup'
import { adminTemplatesRouter } from './routes/adminTemplates'
import { schedulesRouter } from './routes/schedules'
import { couponsRouter } from './routes/coupons'
import { ordersRouter } from './routes/orders'
import { adminRouter } from './routes/admin'
import { adminContentRouter, comicMediaRouter, contentDraftRouter } from './routes/adminContent'
import { adminPrefsRouter } from './routes/adminPrefs'
import { adminCouponsRouter } from './routes/adminCoupons'
import { adminStatsRouter } from './routes/adminStats'
import { payRouter } from './routes/pay'
import { miscRouter } from './routes/misc'
import { createFilesRouter, createUploadsMiddleware } from './routes/files'
import { meRouter } from './routes/me'
import { adminMailRouter } from './routes/adminMail'
import { platformRouter } from './routes/platform'
import { requireAuth, requireMerchant } from './auth'
import { permByPath } from './lib/permGuard'

assertConfig()

process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', e) // 记下来，但别把进程带走
})
process.on('uncaughtException', (e) => {
  console.error('[uncaughtException]', e)
})

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1) // 前面有 nginx 时，req.ip 才是真实客户端 IP

app.use(cors({ origin: true, credentials: false }))

// 支付回调需要原始报文做验签，所以顺手把 rawBody 留下来
app.use(
  express.json({
    limit: '20mb',
    verify: (req, _res, buf) => {
      ;(req as unknown as { rawBody?: string }).rawBody = buf.toString('utf8')
    },
  }),
)
app.use(express.urlencoded({ extended: false }))

// 极简访问日志：只有非 2xx 或慢请求才打，避免把控制台刷满
app.use((req, res, next) => {
  const started = Date.now()
  res.on('finish', () => {
    const ms = Date.now() - started
    if (res.statusCode >= 400 || ms > 500) {
      console.log(`${res.statusCode} ${req.method} ${req.originalUrl} ${ms}ms`)
    }
  })
  next()
})

// 上传后的图片直接由 Node 静态托管；上线更推荐交给 nginx 的 alias。
// 注意：这里只放行 uploads/public/ 与历史公开素材，业务原图由 /api/files/:id 鉴权后输出，
// 见 src/routes/files.ts（原图直链必须 404，否则水印形同虚设）。
const uploadDir = path.isAbsolute(config.upload.dir) ? config.upload.dir : path.join(process.cwd(), config.upload.dir)
app.use('/uploads', createUploadsMiddleware({ uploadsRoot: uploadDir }))
app.use('/api/files', createFilesRouter())
// 演示图（public/demo）—— 客片默认用这批本地图，后台上传真实照片后会写绝对 URL 覆盖
// 后台「小程序预览」用的 H5 包；没有这个目录时说明镜像还没带上 public/，下面的探针会明确告诉前端
const publicDir = path.join(process.cwd(), 'public')
app.get('/static/preview/health', (_req, res) => {
  const hasIndex = fs.existsSync(path.join(publicDir, 'preview', 'index.html'))
  res.json({ data: { ready: hasIndex, dir: publicDir } })
})
app.use('/static', express.static(publicDir, { maxAge: '1d', fallthrough: true }))

app.get('/', (_req, res) => {
  res.json({ name: '两小只摄影 API', version: '0.1.0', health: '/api/site/health' })
})

app.use('/api/platform', platformRouter)
app.use('/api/auth', authRouter)
app.use('/api/preview', previewRouter)
// 兼容：站点排期最早文档写的是 /api/site/schedules，实际实现是 /api/schedules。
// 这里挂同一个路由，两个路径都能用（小程序/后台走 /api/schedules）。
app.use('/api/site/schedules', schedulesRouter)
app.use('/api/site', siteRouter)
app.use('/api/schedules', schedulesRouter)
app.use('/api/coupons', couponsRouter)
app.use('/api/orders', ordersRouter)
// 商家端统一守卫：先登录 + 商家身份，再按路径查权限点。
// 以前 permGuard.ts 写好了但没人挂，等于没生效；挂在这里而不是每个
// 子路由里，是为了以后新增 /api/admin/xxx 路由不会漏掉权限检查。
// 未登记的写操作一律拒绝（fail closed），新增写接口必须先在 AREA 里登记。
app.use('/api/admin', requireAuth, requireMerchant, permByPath)
app.use('/api/admin/backup', backupRouter)
app.use('/api/admin/staff', staffRouter)
// 邮件通知配置：桌面上配 SMTP 发件邮箱，新订单邮件用它发（见 src/lib/mail.ts）
app.use('/api/admin/mail-config', adminMailRouter)
app.use('/api/admin/schedule-templates', adminTemplatesRouter)
app.use('/api/admin', adminRouter)
app.use('/api/admin/coupons', adminCouponsRouter)
app.use('/api/admin/content/draft', contentDraftRouter)
app.use('/api/admin/comic-cons', comicMediaRouter)
app.use('/api/admin', adminPrefsRouter)
app.use('/api/admin/content', adminContentRouter)
app.use('/api/admin/stats', adminStatsRouter)
app.use('/api/pay', payRouter)
app.use('/api/me', meRouter)
app.use('/api', bindPhoneRouter)
app.use('/api', miscRouter)

app.use(notFoundHandler)
app.use(errorHandler)

const server = app.listen(config.port, config.host, () => {
  console.log(`\n  两小只摄影 API 已启动`)
  console.log(`  本机访问      http://127.0.0.1:${config.port}`)
  console.log(`  内网访问      http://<本机内网IP>:${config.port}`)
  console.log(`  健康检查      http://127.0.0.1:${config.port}/api/site/health`)
  console.log(`  数据库        ${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}`)
  console.log(`  开发登录      ${config.devLogin ? '开启（验证码 ' + (process.env.DEV_SMS_CODE ?? '1234') + '）' : '关闭'}`)
  console.log(`  微信支付      ${config.wxpay.mchId ? '已配置' : '未配置（用商家端「确认线下收款」推进订单）'}`)
  console.log(
    `  图片存储      ${config.storage.driver === 's3' ? `对象存储 ${config.storage.s3.bucket}（${config.storage.s3.publicBase}）` : `本地盘 ${config.upload.dir}/`}\n`,
  )
})

// 启动时探一次库，让"MySQL 没起来"在日志里说清楚，而不是等第一个请求 500
void pool
  .query('SELECT 1')
  .then(() => console.log('[db] 连接正常'))
  .catch((e: Error) => {
    console.error(`[db] 连接失败：${e.message}`)
    console.error('     检查 .env 的 DB_* 配置，以及 MySQL 是否已启动、数据库是否已创建（npm run db:create）')
  })

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[server] 收到 ${signal}，正在关闭…`)
  server.close()
  await pool.end().catch(() => undefined)
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
