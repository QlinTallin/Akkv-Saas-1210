import 'dotenv/config'

function num(v: string | undefined, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function str(v: string | undefined, fallback = ''): string {
  return (v ?? '').trim() || fallback
}

export const config = {
  port: num(process.env.PORT, 3000),
  host: str(process.env.HOST, '0.0.0.0'),
  isDev: (process.env.NODE_ENV ?? 'development') !== 'production',

  jwtSecret: str(process.env.JWT_SECRET, 'dev-only-please-change-this'),
  jwtTtl: str(process.env.JWT_TTL, '30d'),

  db: {
    host: str(process.env.DB_HOST, '127.0.0.1'),
    port: num(process.env.DB_PORT, 3306),
    user: str(process.env.DB_USER, 'root'),
    password: process.env.DB_PASSWORD ?? '',
    database: str(process.env.DB_NAME, 'fastapp'),
    connectionLimit: num(process.env.DB_CONNECTION_LIMIT, 10),
  },

  wechat: {
    appId: str(process.env.WX_APPID),
    appSecret: str(process.env.WX_APPSECRET),
  },

  wxpay: {
    mchId: str(process.env.WXPAY_MCHID),
    serialNo: str(process.env.WXPAY_SERIAL_NO),
    apiV3Key: str(process.env.WXPAY_API_V3_KEY),
    privateKeyPath: str(process.env.WXPAY_PRIVATE_KEY_PATH),
    notifyUrl: str(process.env.WXPAY_NOTIFY_URL),
  },

  /**
   * 单租户阶段：所有数据都属于这个租户。
   * 多租户时改成"从登录用户身上取"，这里的默认值只作兜底。
   */
  tenantId: str(process.env.TENANT_ID, 't-default'),

  upload: {
    dir: str(process.env.UPLOAD_DIR, 'uploads'),
    // 真机实测：相机直出 jpg 单张 11–25MB，10MB 上限会把整批上传打成 500。
    // 30MB 覆盖 iPhone 4800 万像素直出 + 桌面 LrC 导出的原图。
    maxMb: num(process.env.UPLOAD_MAX_MB, 30),
  },

  /**
   * 存储：local = 本地盘，s3 = 对象存储（OSS/COS/R2/MinIO 通用）。
   * 业务代码不碰这里，只走 `src/storage`。
   */
  storage: {
    driver: (str(process.env.STORAGE_DRIVER, 'local').toLowerCase() === 's3'
      ? 's3'
      : 'local') as 'local' | 's3',
    /** 默认租户：现在是单租户，但对象键里已经带上它，将来开租户不用改 key 规则 */
    tenant: str(process.env.STORAGE_TENANT, 't-default'),
    s3: {
      endpoint: str(process.env.S3_ENDPOINT),
      region: str(process.env.S3_REGION, 'auto'),
      bucket: str(process.env.S3_BUCKET),
      accessKeyId: str(process.env.S3_ACCESS_KEY),
      secretAccessKey: str(process.env.S3_SECRET_KEY),
      /** 对外访问域名（桶的公有域名或 CDN 域名），不带结尾斜杠 */
      publicBase: str(process.env.S3_PUBLIC_BASE),
      /** MinIO 等需要路径风格；阿里云 OSS / 腾讯云 COS 用虚拟主机风格 */
      forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? '0') === '1',
      /** 是否用 `x-oss-process` 现算缩略图（换厂商要关掉） */
      imageProcess: (process.env.S3_IMAGE_PROCESS ?? '1') === '1',
    },
  },

  /**
   * 对外可访问的根地址，用于拼图片绝对地址
   */
  publicBase: str(process.env.PUBLIC_BASE, `http://127.0.0.1:${num(process.env.PORT, 3000)}`),

  /**
   * 1 = 开发登录：验证码固定 1234 并回显（**默认关闭**）。
   *
   * 以前默认 '1'：部署时忘了写 DEV_LOGIN=0，任何人用 1234 就能登录任意手机号。
   * 现在本地联调必须在 `.env` 里显式写 DEV_LOGIN=1，生产不写就是关。
   */
  devLogin: devLoginEnabled(),
}

/** 独立出来便于测试：不依赖进程环境也能验默认值 */
export function devLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.DEV_LOGIN ?? '0') === '1'
}

/** 启动时检查明显有问题的配置，早失败好过线上 500 */
export function assertConfig(): void {
  const problems: string[] = []
  if (!config.isDev && config.jwtSecret === 'dev-only-please-change-this') {
    problems.push('JWT_SECRET 仍是默认值，生产环境必须更换')
  }
  if (!config.isDev && config.devLogin) {
    if (process.env.ALLOW_DEV_LOGIN === '1') {
      console.warn('[config] 警告：DEV_LOGIN 开启，验证码固定 1234，只允许内网使用，公网部署前必须设 DEV_LOGIN=0')
    } else {
      problems.push('DEV_LOGIN=1 但没设 ALLOW_DEV_LOGIN=1（内网测试请显式放行；公网部署请设 DEV_LOGIN=0）')
    }
  }
  if (config.storage.driver === 's3') {
    const s = config.storage.s3
    if (!s.bucket) problems.push('STORAGE_DRIVER=s3 但没配 S3_BUCKET')
    if (!s.accessKeyId || !s.secretAccessKey) {
      problems.push('STORAGE_DRIVER=s3 但没配 S3_ACCESS_KEY / S3_SECRET_KEY')
    }
    if (!s.endpoint) problems.push('STORAGE_DRIVER=s3 但没配 S3_ENDPOINT')
    if (!s.publicBase) problems.push('STORAGE_DRIVER=s3 但没配 S3_PUBLIC_BASE（图片地址拼不出来）')
  }
  if (problems.length) {
    console.error('[config] 配置有问题：\n - ' + problems.join('\n - '))
    process.exit(1)
  }
}
