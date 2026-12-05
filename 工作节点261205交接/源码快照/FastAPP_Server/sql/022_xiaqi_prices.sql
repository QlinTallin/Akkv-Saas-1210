-- 夏七价 = 青麟价 × 75%，向下取整到元（/100 后再 ×100 回分）
-- 只在为空时填，避免覆盖后台手工调过的价
UPDATE packages
SET price_xiaqi = FLOOR(price * 0.75 / 100) * 100
WHERE price_xiaqi IS NULL AND active = 1;
