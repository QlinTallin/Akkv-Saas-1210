-- 026: 历史订单的交付时间回填
--
-- 背景：`delivered_at` 是后加的字段。在它之前的版本里，`confirm_offline_payment(balance)`
-- 与 `send_delivery` 只写 status='delivered'，不写 delivered_at，于是：
--   · 交期准点率（admin/stats 的 ontimeRate）把这些单算成"未交付"
--   · 客户侧拿不到交付时间
--
-- 回填规则（按可信度从高到低）：
--   1) finalized_at  —— 完单时写的时间，最准
--   2) 最后一条 delivered / finalize 日志的时间
--   3) updated_at    —— 兜底，近似但不为空
--
-- 只动 status='delivered' 且 delivered_at IS NULL 的行，重复执行无副作用。

UPDATE orders o
SET o.delivered_at = COALESCE(
  o.finalized_at,
  (
    SELECT MAX(l.created_at)
    FROM order_logs l
    WHERE l.order_id = o.id
      AND l.action IN ('delivered', 'finalize', 'send_delivery', 'confirm_offline_payment')
  ),
  o.updated_at
)
WHERE o.status = 'delivered'
  AND o.delivered_at IS NULL;
