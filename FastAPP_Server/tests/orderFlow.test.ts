import assert from 'node:assert/strict'
import test from 'node:test'
import { assertTransition } from '../src/lib/order-status'
import {
  assertFlowTransitions,
  canUploadRetouchFrom,
  COPY_DONE_NEXT_STATUS,
  selectSubmitNextStatus,
} from '../src/lib/orderFlow'

/**
 * 2026-12-06 真机问题对应的三条流程规则（纯函数，不碰数据库）：
 *   1. 拷贝完成 → 直接进「客户选图」（不点「开放选图」）
 *   2. 客户选完片 → 自动进「试修待确认」（不点「通知」）
 *   3. 试修图上传：copied / selecting 推进，retouch_review 允许补传
 * 真正的落库/日志靠 curl 集成验证（tests/ 里没有测试库）。
 */

test('拷贝完成：直接落到 selecting，状态机允许 copying → selecting', () => {
  assert.equal(COPY_DONE_NEXT_STATUS, 'selecting')
  assert.doesNotThrow(() => assertTransition('copying', COPY_DONE_NEXT_STATUS, 'merchant'))
  // 老方向保留（历史数据 / 关闭选图后回落），但不再是 copy_done 的落点
  assert.doesNotThrow(() => assertTransition('copying', 'copied', 'merchant'))
})

test('客户提交选图：选中数 > 0 才自动推进 retouch_review，0 张保持不动', () => {
  assert.equal(selectSubmitNextStatus('selecting', 3), 'retouch_review')
  assert.equal(selectSubmitNextStatus('selecting', 1), 'retouch_review')
  assert.equal(selectSubmitNextStatus('selecting', 0), null)
  assert.equal(selectSubmitNextStatus('selecting', -2), null)
  assert.equal(selectSubmitNextStatus('selecting', Number.NaN), null)
  // 已经越过选图阶段的重复提交，不许把状态往回改
  assert.equal(selectSubmitNextStatus('retouch_review', 3), null)
  assert.equal(selectSubmitNextStatus('copying', 3), null)
  assert.doesNotThrow(() => assertTransition('selecting', 'retouch_review', 'merchant'))
})

test('上传试修图：copied / selecting / retouch_review 都能直接传（试修阶段补传幂等）', () => {
  for (const s of ['copied', 'selecting', 'retouch_review'] as const) {
    assert.equal(canUploadRetouchFrom(s), true, `${s} 应允许上传试修图`)
  }
  for (const s of [
    'pending_deposit',
    'waiting_shoot',
    'copying',
    'pending_balance',
    'delivered',
    'cancelled',
  ] as const) {
    assert.equal(canUploadRetouchFrom(s), false, `${s} 不该允许上传试修图`)
  }
})

test('流程迁移表与自动推进目标一致', () => {
  assert.doesNotThrow(() => assertFlowTransitions())
})
