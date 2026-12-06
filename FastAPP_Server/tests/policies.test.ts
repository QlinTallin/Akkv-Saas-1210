import test from 'node:test'
import assert from 'node:assert/strict'
import { readPolicies } from '../src/lib/policies'

test('缺省：policies 为空 / null / 坏 JSON 时补默认值（交期 5/15），其余键原样保留', () => {
  for (const raw of [undefined, null, {}, '{not json', []]) {
    assert.deepEqual(readPolicies(raw), {
      locationLockDays: 5,
      downloadExpireDays: 7,
      slaSelectDays: 5,
      slaDeliverDays: 15,
    })
  }
  // 只有别的 policies 键时，两条规则仍然补默认值，且不丢其它键
  assert.deepEqual(readPolicies({ notifyRetouch: '0' }), {
    notifyRetouch: '0',
    locationLockDays: 5,
    downloadExpireDays: 7,
    slaSelectDays: 5,
    slaDeliverDays: 15,
  })
})

test('越界：写入端会 400，但读侧遇到脏数据按边界收敛，绝不返回越界值', () => {
  assert.deepEqual(readPolicies({ locationLockDays: '99', downloadExpireDays: '3' }), {
    locationLockDays: 60,
    downloadExpireDays: 7,
    slaSelectDays: 5,
    slaDeliverDays: 15,
  })
  assert.deepEqual(readPolicies({ locationLockDays: '-5', downloadExpireDays: '9999' }), {
    locationLockDays: 0,
    downloadExpireDays: 730,
    slaSelectDays: 5,
    slaDeliverDays: 15,
  })
  // 边界值本身是合法的：0 表示不额外限制，730 是两年
  assert.deepEqual(readPolicies({ locationLockDays: '0', downloadExpireDays: '730' }), {
    locationLockDays: 0,
    downloadExpireDays: 730,
    slaSelectDays: 5,
    slaDeliverDays: 15,
  })
  // 交期两条：越界同样收敛到边界（1–90 / 1–180）
  assert.deepEqual(readPolicies({ slaSelectDays: '0', slaDeliverDays: '999' }), {
    locationLockDays: 5,
    downloadExpireDays: 7,
    slaSelectDays: 1,
    slaDeliverDays: 180,
  })
})

test('字符串输入：纯数字字符串转成数字，非整数/非数字回退默认值', () => {
  assert.deepEqual(readPolicies({ locationLockDays: '10', downloadExpireDays: '365' }), {
    locationLockDays: 10,
    downloadExpireDays: 365,
    slaSelectDays: 5,
    slaDeliverDays: 15,
  })
  // 也兼容 JSON 字符串整包传入
  assert.deepEqual(readPolicies('{"locationLockDays":"12","downloadExpireDays":"90","slaSelectDays":"7","slaDeliverDays":"20"}'), {
    locationLockDays: 12,
    downloadExpireDays: 90,
    slaSelectDays: 7,
    slaDeliverDays: 20,
  })
  for (const bad of ['abc', '1.5', '10天', '', true, null]) {
    assert.deepEqual(readPolicies({ locationLockDays: bad, downloadExpireDays: bad }), {
      locationLockDays: 5,
      downloadExpireDays: 7,
      slaSelectDays: 5,
      slaDeliverDays: 15,
    })
  }
})
