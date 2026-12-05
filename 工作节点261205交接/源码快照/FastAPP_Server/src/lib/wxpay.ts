import { createDecipheriv, createSign, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { config } from '../config'
import { ApiError } from '../http'

/**
 * 微信支付 v3（JSAPI）最小实现。
 *
 * 只做三件事：下单拿 prepay_id、把 prepay_id 变成 wx.requestPayment 需要的五个参数、
 * 解密支付回调。其余（退款、对账）等真的要用了再加。
 *
 * 没有配商户号时，这里一律 503 —— 不要返回假参数，
 * 假参数会让小程序调起支付后失败，用户以为"付了没成功"，比直接报错更难排查。
 */

export function isWxpayConfigured(): boolean {
  return Boolean(config.wxpay.mchId && config.wxpay.serialNo && config.wxpay.apiV3Key && config.wxpay.privateKeyPath)
}

let cachedKey: string | null = null
function privateKey(): string {
  if (cachedKey) return cachedKey
  try {
    cachedKey = readFileSync(config.wxpay.privateKeyPath, 'utf8')
    return cachedKey
  } catch {
    throw new ApiError(503, '微信支付私钥读取失败，请检查 WXPAY_PRIVATE_KEY_PATH', 'PAY_KEY_MISSING')
  }
}

function nonce(): string {
  return randomBytes(16).toString('hex')
}

function rsaSign(message: string): string {
  const sign = createSign('RSA-SHA256')
  sign.update(message)
  sign.end()
  return sign.sign(privateKey(), 'base64')
}

/** 商户请求签名：方法\nURL\n时间戳\n随机串\n请求体\n */
function authorization(method: string, urlPath: string, body: string): string {
  const ts = Math.floor(Date.now() / 1000).toString()
  const nc = nonce()
  const message = `${method}\n${urlPath}\n${ts}\n${nc}\n${body}\n`
  const signature = rsaSign(message)
  return (
    'WECHATPAY2-SHA256-RSA2048 ' +
    `mchid="${config.wxpay.mchId}",nonce_str="${nc}",signature="${signature}",` +
    `timestamp="${ts}",serial_no="${config.wxpay.serialNo}"`
  )
}

export interface PrepayResult {
  prepayId: string
}

/** 统一下单（JSAPI） */
export async function createJsapiPrepay(input: {
  openid: string
  outTradeNo: string
  description: string
  amountCents: number
}): Promise<PrepayResult> {
  if (!isWxpayConfigured()) {
    throw new ApiError(503, '微信支付未配置：请在后端 .env 填商户号与私钥；内网测试可让商家端「确认线下收款」', 'PAY_NOT_CONFIGURED')
  }
  const urlPath = '/v3/pay/transactions/jsapi'
  const body = JSON.stringify({
    appid: config.wechat.appId,
    mchid: config.wxpay.mchId,
    description: input.description.slice(0, 127),
    out_trade_no: input.outTradeNo,
    notify_url: config.wxpay.notifyUrl,
    amount: { total: input.amountCents, currency: 'CNY' },
    payer: { openid: input.openid },
  })

  const res = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: authorization('POST', urlPath, body),
    },
    body,
  })
  const text = await res.text()
  if (!res.ok) {
    throw new ApiError(502, `微信下单失败：${text.slice(0, 200)}`, 'PAY_CREATE_FAILED')
  }
  const data = JSON.parse(text) as { prepay_id?: string }
  if (!data.prepay_id) throw new ApiError(502, '微信未返回 prepay_id', 'PAY_NO_PREPAY_ID')
  return { prepayId: data.prepay_id }
}

/** prepay_id → wx.requestPayment 的五个参数（这里的签名用同一把商户私钥） */
export function buildPayParams(prepayId: string) {
  const timeStamp = Math.floor(Date.now() / 1000).toString()
  const nonceStr = nonce()
  const pkg = `prepay_id=${prepayId}`
  const message = `${config.wechat.appId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`
  return {
    timeStamp,
    nonceStr,
    package: pkg,
    signType: 'RSA' as const,
    paySign: rsaSign(message),
  }
}

/** 回调报文解密（AES-256-GCM） */
export function decryptNotifyResource(resource: {
  ciphertext: string
  nonce: string
  associated_data?: string
}): Record<string, unknown> {
  if (!config.wxpay.apiV3Key) throw new ApiError(503, '未配置 APIv3Key', 'PAY_KEY_MISSING')
  const key = Buffer.from(config.wxpay.apiV3Key, 'utf8')
  const data = Buffer.from(resource.ciphertext, 'base64')
  const authTag = data.subarray(data.length - 16)
  const encrypted = data.subarray(0, data.length - 16)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(resource.nonce, 'utf8'))
  decipher.setAuthTag(authTag)
  if (resource.associated_data) {
    decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'))
  }
  const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
  return JSON.parse(plain) as Record<string, unknown>
}

/**
 * 回调验签。
 *
 * 生产环境必须配 WXPAY_PLATFORM_CERT_PATH（微信平台证书），这里用它的公钥验签。
 * 没配时：开发环境放行（便于联调），生产环境直接拒绝 —— 绝不接受"没验签就当付款成功"。
 */
export function verifyNotifySignature(headers: Record<string, unknown>, rawBody: string): void {
  const certPath = process.env.WXPAY_PLATFORM_CERT_PATH ?? ''
  if (!certPath) {
    if (config.isDev) {
      console.warn('[wxpay] 未配置平台证书，开发环境跳过验签（生产必须配置）')
      return
    }
    throw new ApiError(503, '未配置微信平台证书，拒绝处理支付回调', 'PAY_NO_PLATFORM_CERT')
  }
  const { createVerify } = require('node:crypto') as typeof import('node:crypto')
  const timestamp = String(headers['wechatpay-timestamp'] ?? '')
  const nonceStr = String(headers['wechatpay-nonce'] ?? '')
  const signature = String(headers['wechatpay-signature'] ?? '')
  if (!timestamp || !nonceStr || !signature) throw ApiError.badRequest('缺少微信签名头', 'PAY_NO_SIGNATURE')

  const message = `${timestamp}\n${nonceStr}\n${rawBody}\n`
  const verifier = createVerify('RSA-SHA256')
  verifier.update(message)
  verifier.end()
  const ok = verifier.verify(readFileSync(certPath, 'utf8'), signature, 'base64')
  if (!ok) throw ApiError.badRequest('微信回调验签失败', 'PAY_BAD_SIGNATURE')
}
