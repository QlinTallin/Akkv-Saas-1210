/**
 * 订单邮件通知的单测。
 *
 * 这里**绝不联网发信**：
 *  - renderOrderMail 是纯函数，只测渲染；
 *  - sendOrderCreatedMail 传第二个参数（测试注入配置）时只走「配置判断 → 跳过」分支，
 *    不读写 settings、不写 order_logs、不建 SMTP 连接。
 * 真正发信链路由人工在桌面端「测试发信」里验证（需要真实 SMTP 授权码）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAIL_DEFAULTS,
  formatYuan,
  maskPhone,
  normalizeMailConfig,
  renderOrderMail,
  sendOrderCreatedMail,
  sendTestMail,
} from '../src/lib/mail'

const ORDER = {
  id: '01JABCDEFGHJKMNPQRSTVWXY0',
  order_no: '20261206-001',
  package_name: '正片A',
  total_amount: 23800, // 分 → 238.00 元
  scheduled_date: '2026-12-20',
  slot_start: '10:00',
  slot_end: '12:00',
  location_type: 'comic_con',
  location_detail: '国家会展中心 3 号馆',
  contact_name: '张三',
  contact_phone: '13800001234',
}

test('renderOrderMail：主题按模板拼接，金额由分转元（23800 → ¥238.00）', () => {
  const mail = renderOrderMail(ORDER)
  assert.equal(mail.subject, '【两小只摄影】新订单 20261206-001 · 正片A')
  assert.match(mail.text, /金额：¥238\.00/)
  // html 里也是元，不是分
  assert.match(mail.html, /¥238\.00/)
})

test('renderOrderMail：客户手机号只留尾号 4 位，全量号码不出现在 text/html 里', () => {
  const mail = renderOrderMail(ORDER)
  const all = `${mail.subject}\n${mail.text}\n${mail.html}`
  assert.ok(!all.includes('13800001234'), '正文不能出现客户手机号全量')
  assert.ok(!all.includes('1380000'), '前缀也不能出现')
  assert.ok(all.includes('1234'), '尾号 4 位要保留')
  assert.match(mail.text, /手机尾号 1234/)
})

test('renderOrderMail：时间、地点、订单号与处理指引齐全（纯文本 + 简单 HTML）', () => {
  const mail = renderOrderMail(ORDER)
  assert.match(mail.text, /拍摄时间：2026-12-20 10:00–12:00/)
  assert.match(mail.text, /地点：漫展 · 国家会展中心 3 号馆/)
  assert.match(mail.text, /订单号：20261206-001/)
  assert.match(mail.text, /订单ID：01JABCDEFGHJKMNPQRSTVWXY0/)
  assert.match(mail.text, /打开桌面端或商家端 App 处理这张单/)
  assert.match(mail.html, /<div/)
  assert.match(mail.html, /国家会展中心 3 号馆/)
  // HTML 特殊字符要转义，别把客户填的备注当标签渲染
  const escaped = renderOrderMail({ ...ORDER, contact_name: '<b>张三&Co</b>' })
  assert.ok(escaped.html.includes('&lt;b&gt;张三&amp;Co&lt;/b&gt;'))
  assert.ok(!escaped.html.includes('<b>张三'))
})

test('sendOrderCreatedMail：未启用 / 配置不全时返回 {skipped:true, reason}，不抛也不联网', async () => {
  // 1) enabled=false
  const disabled = normalizeMailConfig({ ...MAIL_DEFAULTS, enabled: false })
  const skip1 = await sendOrderCreatedMail(ORDER.id, disabled)
  assert.equal(skip1.skipped, true)
  assert.equal(skip1.reason, 'mail_disabled')

  // 2) enabled 但缺 user/pass/host → 配置不全
  const incomplete = normalizeMailConfig({ enabled: true, host: '', port: 465 })
  const skip2 = await sendOrderCreatedMail(ORDER.id, incomplete)
  assert.equal(skip2.skipped, true)
  assert.match(String(skip2.reason), /^config_incomplete:/)
  assert.match(String(skip2.reason), /host/)
  assert.match(String(skip2.reason), /pass/)

  // 3) 脏数据（字符串 JSON / null）归一化后等同于默认配置（未启用）
  assert.deepEqual(normalizeMailConfig(null), normalizeMailConfig({}))
  assert.equal(normalizeMailConfig('{"enabled":"1","port":"abc"}').enabled, true)
  assert.equal(normalizeMailConfig('{"enabled":"1","port":"abc"}').port, 465)
})

test('sendTestMail：配置不全时直接给出失败原因，不去连 SMTP', async () => {
  const r = await sendTestMail(normalizeMailConfig({}), 'someone@example.com')
  assert.equal(r.ok, false)
  assert.match(r.message, /配置不完整/)
})

test('formatYuan / maskPhone：金额两位小数为元，手机号只露尾号', () => {
  assert.equal(formatYuan(23800), '238.00')
  assert.equal(formatYuan(0), '0.00')
  assert.equal(maskPhone('13800001234'), '尾号 1234')
  assert.equal(maskPhone(''), '未留手机号')
  assert.equal(maskPhone(null), '未留手机号')
})
