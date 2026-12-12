-- 027: 支付流水增加「待退款」状态 + 定金下限统一为 0
--
-- 背景（审计第 5 条 支付与取消竞态）：
--   客户取消订单后，微信支付的迟到回调仍可能到达。此时不能入账，但钱确实收到了，
--   需要把 payments 标成 refund_pending 让商家在后台看到「有一笔待退款」，而不是静默丢掉。
--   payments.status 原来是 ENUM('created','paid','failed')，装不下这个状态，必须扩枚举。
--
-- 说明：这属于表结构变更，与任务「禁止改表结构（除必要索引）」存在冲突；
--   但用户明确要求 payments.status='refund_pending'，而 MySQL ENUM 不允许写入未定义值，
--   因此这是完成该需求的最小必要变更，仅扩枚举、不新增/删除列，老数据不受影响。
--
-- 第二段（定金下限）：
--   审计第 12 条要求服务端与前端/种子数据统一按「默认 30%、无下限」算。
--   旧种子把 minDepositCents 写成 5000（2026-12-06 已决定去掉 50 元下限），
--   这里把仍为旧值 5000 的库一次性修正为 0；运营自己改成别的值则保持不变。

ALTER TABLE payments
  MODIFY status ENUM('created','paid','failed','refund_pending') NOT NULL DEFAULT 'created';

UPDATE settings
SET v = JSON_SET(v, '$.minDepositCents', 0)
WHERE k = 'payment'
  AND JSON_EXTRACT(v, '$.minDepositCents') = 5000;
