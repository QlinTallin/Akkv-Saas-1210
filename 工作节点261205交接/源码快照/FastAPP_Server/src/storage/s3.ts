import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { config } from '../config'
import type { PutInput, StorageDriver, UrlOptions } from './types'

/**
 * S3 协议驱动：阿里云 OSS、腾讯云 COS、Cloudflare R2、MinIO、Backblaze 都走这一套。
 *
 * 阿里云 OSS 的 endpoint 形如 `https://oss-cn-beijing.aliyuncs.com`，
 * 打开"兼容 S3 签名"后即可用；region 填 `oss-cn-beijing`（SDK 要求非空）。
 * MinIO 需要 S3_FORCE_PATH_STYLE=1。
 *
 * 这一层只做四件事：写、删、给地址、给直传地址。业务不认识 OSS。
 */

let cached: S3Client | null = null

function client(): S3Client {
  if (cached) return cached
  const s = config.storage.s3
  if (!s.bucket || !s.accessKeyId || !s.secretAccessKey) {
    throw new Error('对象存储未配置：需要 S3_BUCKET / S3_ACCESS_KEY / S3_SECRET_KEY')
  }
  cached = new S3Client({
    region: s.region || 'auto',
    ...(s.endpoint ? { endpoint: s.endpoint } : {}),
    forcePathStyle: s.forcePathStyle,
    credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
  })
  return cached
}

/** OSS 图片处理参数：按宽度缩放 + 转 webp，直接把流量降下来 */
function imageProcess(width: number): string {
  return `x-oss-process=image/resize,w_${Math.round(width)}/format,webp`
}

export function createS3Driver(): StorageDriver {
  return {
    name: 's3',

    async put({ key, body, contentType, cacheControl }: PutInput): Promise<void> {
      await client().send(
        new PutObjectCommand({
          Bucket: config.storage.s3.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: cacheControl ?? 'public, max-age=31536000, immutable',
        }),
      )
    },

    async remove(key: string): Promise<void> {
      await client().send(
        new DeleteObjectCommand({ Bucket: config.storage.s3.bucket, Key: key }),
      )
    },

    async url(key: string, opts: UrlOptions = {}): Promise<string> {
      // 私有读：签名地址（成片这类不该公开的东西走这里）
      if (opts.expiresIn && opts.expiresIn > 0) {
        return getSignedUrl(
          client(),
          new GetObjectCommand({ Bucket: config.storage.s3.bucket, Key: key }),
          { expiresIn: opts.expiresIn },
        )
      }
      const base = config.storage.s3.publicBase.replace(/\/+$/, '')
      if (!base) {
        // 没配置对外域名时，退回签名地址（7 天），至少能用
        return getSignedUrl(
          client(),
          new GetObjectCommand({ Bucket: config.storage.s3.bucket, Key: key }),
          { expiresIn: 7 * 24 * 3600 },
        )
      }
      // 缩略图：交给 OSS 现算，服务器不出图、不占 CPU
      if (opts.width && config.storage.s3.imageProcess) {
        return `${base}/${key}?${imageProcess(opts.width)}`
      }
      return `${base}/${key}`
    },

    async presignPut(key: string, contentType: string, expiresIn = 600): Promise<string | null> {
      return getSignedUrl(
        client(),
        new PutObjectCommand({
          Bucket: config.storage.s3.bucket,
          Key: key,
          ContentType: contentType,
        }),
        { expiresIn },
      )
    },
  }
}
