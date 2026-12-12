import type { Readable } from 'node:stream'

/**
 * 存储驱动契约。
 *
 * 业务代码（路由）只认这个接口，绝不 import 云厂商 SDK。
 * 换 OSS / COS / R2 / MinIO / 本地盘，只改 `src/storage/` 下一个文件。
 */

export type StorageDriverName = 'local' | 's3'

/** 图片用途：决定对象键前缀，将来按租户统计用量、按用途设生命周期都靠它 */
export type StorageKind = 'photos' | 'retouch' | 'delivery' | 'avatars' | 'misc'

export interface PutInput {
  key: string
  /**
   * 大文件上传时给 Readable（边收边转存，服务端内存只占块大小），
   * 小文件给 Buffer。驱动内部两者都要支持。
   */
  body: Buffer | Readable
  contentType: string
  /** 默认一年：图片内容不变，改图会换 key，所以可以长时间缓存 */
  cacheControl?: string
}

export interface UrlOptions {
  /** 需要缩略图时给宽度（像素），驱动支持就返回处理后的地址 */
  width?: number
  /** 需要私有读时给过期秒数，驱动会返回签名地址；不给则按公开读处理 */
  expiresIn?: number
}

export interface StorageDriver {
  readonly name: StorageDriverName

  put(input: PutInput): Promise<void>

  remove(key: string): Promise<void>

  /** 拿到可给前端用的地址（公开读或签名读） */
  url(key: string, opts?: UrlOptions): Promise<string>

  /**
   * 直传：把一次性上传地址给客户端，客户端自己 PUT，服务端不中转流量。
   * 返回 null 表示这个驱动不支持直传（本地盘），调用方应回退到服务端中转上传。
   */
  presignPut(key: string, contentType: string, expiresIn?: number): Promise<string | null>

  /**
   * 读回对象内容，仅供服务端兜底打包导出用（例如订单 ZIP）。
   * 本地盘直接读盘；对象存储不实现（返回 undefined），调用方走 fetch 兜底。
   */
  read?(key: string): Promise<Buffer | null>
}
