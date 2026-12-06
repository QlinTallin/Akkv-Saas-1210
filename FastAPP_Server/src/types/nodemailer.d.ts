/**
 * 最小化的 nodemailer 类型声明。
 *
 * 为什么不用 @types/nodemailer：本项目对新增依赖有硬约束 —— 只允许装
 * nodemailer 这一个（纯 JS，不带服务端二进制）。类型包只影响编译期，
 * 但仍是 package.json 里多出来的一项，所以这里手写用到的两个 API 即可。
 * 用到新 API 时按实际用法补，别图省事写成 `any` 满天飞。
 */
declare module 'nodemailer' {
  export interface MailAddress {
    name?: string
    address: string
  }

  export interface SendMailOptions {
    from?: string | MailAddress
    to?: string | MailAddress | Array<string | MailAddress>
    cc?: string | string[]
    bcc?: string | string[]
    subject?: string
    text?: string
    html?: string
    replyTo?: string
  }

  export interface TransportOptions {
    host?: string
    port?: number
    secure?: boolean
    auth?: { user: string; pass: string }
    /** 连接超时（毫秒） */
    connectionTimeout?: number
    /** 握手/SMTP 问候超时（毫秒） */
    greetingTimeout?: number
    /** 单次 socket 空闲超时（毫秒） */
    socketTimeout?: number
    tls?: { rejectUnauthorized?: boolean }
    /** 调试时打印 SMTP 交互 */
    logger?: boolean
    debug?: boolean
  }

  export interface SentMessageInfo {
    messageId?: string
    response?: string
    accepted?: string[]
    rejected?: string[]
    envelope?: unknown
  }

  export interface Transporter {
    sendMail(options: SendMailOptions): Promise<SentMessageInfo>
    verify(): Promise<true>
    close(): void
  }

  export function createTransport(options: TransportOptions): Transporter
}
