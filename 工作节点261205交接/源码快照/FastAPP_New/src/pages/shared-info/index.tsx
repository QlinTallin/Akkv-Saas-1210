import { DocView } from '@/components/common/DocView'

const SECTIONS = [
  {
    heading: '微信支付',
    items: [
      '共享信息：订单号、金额、商品描述',
      '用途：完成定金与尾款收款、退款',
      '共享方式：由服务端调用微信支付接口，小程序端仅唤起收银台',
    ],
  },
  {
    heading: '微信登录服务',
    items: [
      '共享信息：登录 code（服务端换取 openid）',
      '用途：账号识别与历史订单归集',
      '共享方式：服务端接口调用，不在客户端保存 AppSecret',
    ],
  },
  {
    heading: '对象存储与 CDN',
    items: [
      '共享信息：客片与成片图片文件',
      '用途：图片存储与访问加速',
      '共享方式：上传后返回访问链接，链接可设置有效期',
    ],
  },
  {
    heading: '短信服务商（可选）',
    items: [
      '共享信息：手机号、验证码内容',
      '用途：登录验证码与档期提醒短信',
      '共享方式：仅在启用短信登录/提醒时调用',
    ],
  },
  {
    heading: '我们的承诺',
    paragraphs: [
      '除上述场景与法律要求外，我们不会向任何第三方提供你的个人信息，也不会用于广告投放或用户画像。',
    ],
  },
]

export default function SharedInfoPage() {
  return (
    <DocView
      title="第三方共享信息清单"
      updatedAt="2026-11-01"
      intro="为完成支付、登录与图片分发，我们需要与以下第三方共享必要信息。清单外的共享不会发生。"
      sections={SECTIONS}
    />
  )
}
