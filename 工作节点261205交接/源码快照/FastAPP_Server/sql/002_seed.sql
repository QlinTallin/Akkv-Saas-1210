-- ============================================================
-- 初始数据（幂等：可重复执行）
-- 只放"内容"，不放排期 —— 排期按月份由服务端自动生成（见 src/services/schedule.ts）
-- ============================================================
SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- ---------- 摄影师 ----------
INSERT INTO photographers (value, label, intro, active, sort) VALUES
  ('qinglin', '青麟', '偏冷调，擅长大光比与夜景', 1, 1),
  ('xiaqi',   '夏七', '偏暖调，擅长柔光与和风',   1, 2)
ON DUPLICATE KEY UPDATE label = VALUES(label), intro = VALUES(intro), active = VALUES(active), sort = VALUES(sort);

-- ---------- 套餐 ----------
INSERT INTO packages (id, name, description, price, price_xiaqi, duration, tags, service_type, per_person, min_guests, active, sort) VALUES
  ('pkg-zp-single', '单人正片', 'Cosplay / 汉服 / 二次元', 23800, 17800, '1-1.5 小时', JSON_ARRAY('正片','单人','精修 9 张'), 'zhengpian', 0, 1, 1, 1),
  ('pkg-zp-double', '双人正片', '双人 CP / 同框合影',      30000, 22500, '1.5-2 小时', JSON_ARRAY('正片','双人','精修 12 张'), 'zhengpian', 0, 2, 1, 2),
  ('pkg-zp-group',  '团片正片', '5 人起，多人团片',         8800, 6600, '2-3 小时',  JSON_ARRAY('正片','团体','按人计'), 'zhengpian', 1, 5, 1, 3),
  ('pkg-cz-single', '单人场照', '漫展现场跟拍',            12800, 9600, '40 分钟',   JSON_ARRAY('场照','单人','现场'), 'changzhao', 0, 1, 1, 4),
  ('pkg-cz-group',  '团片场照', '3 人起，现场多人',         6800, 5100, '1 小时',    JSON_ARRAY('场照','团体','按人计'), 'changzhao', 1, 3, 1, 5)
ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), price = VALUES(price),
  duration = VALUES(duration), tags = VALUES(tags), service_type = VALUES(service_type),
  per_person = VALUES(per_person), min_guests = VALUES(min_guests), active = VALUES(active), sort = VALUES(sort);

-- ---------- 合作品牌（= 客片分类） ----------
INSERT INTO partners (id, name, category, logo_url, icon, sort) VALUES
  ('pt-1', 'CP 同人祭主办', '漫展合作', NULL, 'i-mdi-ticket-confirmation', 1),
  ('pt-2', '青衫汉服馆',   '服装支持', NULL, 'i-mdi-hanger',              2),
  ('pt-3', '柊化妆造工作室', '妆造支持', NULL, 'i-mdi-palette',             3)
ON DUPLICATE KEY UPDATE name = VALUES(name), category = VALUES(category), icon = VALUES(icon), sort = VALUES(sort);

-- ---------- 客片 ----------
INSERT INTO photos (id, url, title, category, brand_id, featured, hero, ratio, sort) VALUES
  ('ph-1', 'https://picsum.photos/seed/qlin-1/750/1000', '青衫入画',   'qinglin', 'pt-2', 1, 1, 0.750, 1),
  ('ph-2', 'https://picsum.photos/seed/qlin-2/750/1050', '月下白衣',   'qinglin', 'pt-2', 1, 0, 0.714, 2),
  ('ph-3', 'https://picsum.photos/seed/xiaqi-1/750/1000','暖光和风',   'xiaqi',   'pt-3', 1, 0, 0.750, 3),
  ('ph-4', 'https://picsum.photos/seed/xiaqi-2/750/1120','庭院即景',   'xiaqi',   'pt-3', 0, 0, 0.670, 4),
  ('ph-5', 'https://picsum.photos/seed/comic-1/750/980', 'CP30 现场',  'comic',   'pt-1', 1, 1, 0.765, 5),
  ('ph-6', 'https://picsum.photos/seed/comic-2/750/1010','展台一角',   'comic',   'pt-1', 0, 0, 0.743, 6),
  ('ph-7', 'https://picsum.photos/seed/cos-1/750/1000',  '异世界来客', 'cos',     'pt-2', 0, 0, 0.750, 7),
  ('ph-8', 'https://picsum.photos/seed/cos-2/750/1080',  '银发骑士',   'cos',     'pt-3', 0, 0, 0.694, 8),
  ('ph-9', 'https://picsum.photos/seed/cos-3/750/960',   '黑塔少女',   'cos',     'pt-3', 1, 0, 0.781, 9)
ON DUPLICATE KEY UPDATE url = VALUES(url), title = VALUES(title), category = VALUES(category),
  brand_id = VALUES(brand_id), featured = VALUES(featured), hero = VALUES(hero), ratio = VALUES(ratio), sort = VALUES(sort);

-- ---------- 漫展计划（日期相对今天，保证演示时有"待开始/进行中/已结束"三种） ----------
INSERT INTO comic_cons (id, name, cover_url, start_date, end_date, location, description, sort) VALUES
  ('cc-1', 'CP30 上海同人祭', 'https://picsum.photos/seed/con-1/750/1000',
   DATE_SUB(CURDATE(), INTERVAL 1 DAY), DATE_ADD(CURDATE(), INTERVAL 1 DAY),
   '上海 · 国家会展中心', '两小只摄影驻场跟拍，可约当日场照', 1),
  ('cc-2', 'CD28 成都同人祭', 'https://picsum.photos/seed/con-2/750/1000',
   DATE_ADD(CURDATE(), INTERVAL 21 DAY), DATE_ADD(CURDATE(), INTERVAL 23 DAY),
   '成都 · 中国西部国际博览城', '现场接单人场照 / 团片场照', 2),
  ('cc-3', '萤火虫漫展 · 广州', 'https://picsum.photos/seed/con-3/750/1000',
   DATE_SUB(CURDATE(), INTERVAL 45 DAY), DATE_SUB(CURDATE(), INTERVAL 43 DAY),
   '广州 · 保利世贸博览馆', '已结束，可查看现场客片', 3)
ON DUPLICATE KEY UPDATE name = VALUES(name), cover_url = VALUES(cover_url), start_date = VALUES(start_date),
  end_date = VALUES(end_date), location = VALUES(location), description = VALUES(description), sort = VALUES(sort);

-- ---------- 设备 ----------
INSERT INTO equipment (id, name, category, brand, icon, sort) VALUES
  ('eq-1', 'Sony A7M4',        'body',  'Sony',    'i-mdi-camera',              1),
  ('eq-2', 'Sony A7C II',      'body',  'Sony',    'i-mdi-camera',              2),
  ('eq-3', '35mm F1.4 GM',     'lens',  'Sony',    'i-mdi-camera-iris',         3),
  ('eq-4', '85mm F1.4 GM',     'lens',  'Sony',    'i-mdi-camera-iris',         4),
  ('eq-5', '24-70mm F2.8 GM',  'lens',  'Sony',    'i-mdi-camera-iris',         5),
  ('eq-6', 'Godox AD200 Pro',  'light', 'Godox',   'i-mdi-flash',               6),
  ('eq-7', 'Godox SL60W',      'light', 'Godox',   'i-mdi-lightbulb-on',        7),
  ('eq-8', '反光板 / 柔光箱',   'gear',  'Godox',   'i-mdi-image-filter-center-focus', 8)
ON DUPLICATE KEY UPDATE name = VALUES(name), category = VALUES(category), brand = VALUES(brand), icon = VALUES(icon), sort = VALUES(sort);

-- ---------- 公告 ----------
INSERT INTO notices (id, title, content, published_at, pinned) VALUES
  ('nt-1', '12 月档期已开放', '12 月周末档期已开放预约，漫展场照请提前 7 天预定。', CURDATE(), 1),
  ('nt-2', '冬季外拍注意事项', '气温较低，建议内搭保暖衣物；外景集合点统一在朝阳公园北门银杏大道。', DATE_SUB(CURDATE(), INTERVAL 5 DAY), 0),
  ('nt-3', '成片交付周期调整', '旺季试修确认后 7 个工作日内交付，链接有效期 30 天，请及时转存。', DATE_SUB(CURDATE(), INTERVAL 12 DAY), 0)
ON DUPLICATE KEY UPDATE title = VALUES(title), content = VALUES(content), published_at = VALUES(published_at), pinned = VALUES(pinned);

-- ---------- 优惠券 ----------
INSERT INTO coupons (id, name, type, value, min_amount, valid_from, valid_to, target_type, stock, claimed, active) VALUES
  ('cp-new',   '新客立减 30', 'amount',  3000, 0,     DATE_SUB(CURDATE(), INTERVAL 30 DAY), DATE_ADD(CURDATE(), INTERVAL 60 DAY), 'all',       0, 0, 1),
  ('cp-zp',    '正片 88 折',  'percent', 88,   20000, DATE_SUB(CURDATE(), INTERVAL 10 DAY), DATE_ADD(CURDATE(), INTERVAL 90 DAY), 'zhengpian', 100, 0, 1),
  ('cp-comic', '漫展场照减 20','amount', 2000, 10000, DATE_SUB(CURDATE(), INTERVAL 10 DAY), DATE_ADD(CURDATE(), INTERVAL 90 DAY), 'changzhao', 200, 0, 1)
ON DUPLICATE KEY UPDATE name = VALUES(name), type = VALUES(type), value = VALUES(value), min_amount = VALUES(min_amount),
  valid_from = VALUES(valid_from), valid_to = VALUES(valid_to), target_type = VALUES(target_type), stock = VALUES(stock), active = VALUES(active);

-- ---------- CDK 券码（演示用） ----------
INSERT INTO coupon_codes (code, coupon_id, status) VALUES
  ('QZP-8888-8888', 'cp-new', 'unused'),
  ('QZP-6666-6666', 'cp-zp',  'unused')
ON DUPLICATE KEY UPDATE coupon_id = VALUES(coupon_id);

-- ---------- 文案 ----------
INSERT INTO texts (k, v) VALUES
  ('home.section_featured', '精选客片'),
  ('home.section_packages', '拍摄套餐'),
  ('home.section_packages_hint', '选好套餐去约档期'),
  ('home.section_comic', '漫展计划'),
  ('home.section_comic_hint', '点击直达首日排期'),
  ('home.section_equipment', '我们的设备'),
  ('home.section_equipment_hint', '不止一台相机、一盏灯——轻点查看完整设备清单'),
  ('home.section_brands', '本站品牌'),
  ('home.cta_book', '立即预约拍摄'),
  ('home.cta_contact', '联系我们'),
  ('studio.name', '两小只摄影'),
  ('studio.en_name', 'Qlin'),
  ('studio.tagline', '记录每一次心动，定格你的二次元'),
  ('studio.intro', '我们是一间没有固定影棚的小工作室，平时在外景与漫展现场拍摄。'),
  ('studio.mode', '外拍 · 漫展现场'),
  ('studio.phone', '17333537970'),
  ('studio.wechat', '两小只摄影'),
  ('studio.email', 'taifengjiaye@outlook.com')
ON DUPLICATE KEY UPDATE v = VALUES(v);

-- ---------- 配置 ----------
INSERT INTO settings (k, v) VALUES
  ('payment', JSON_OBJECT('depositRate', 0.3, 'minDepositCents', 5000, 'onlineEnabled', true)),
  ('slots', JSON_ARRAY(
      JSON_OBJECT('start', '10:00', 'end', '12:00', 'capacity', 1),
      JSON_OBJECT('start', '14:00', 'end', '16:00', 'capacity', 1),
      JSON_OBJECT('start', '16:30', 'end', '18:30', 'capacity', 1)
  )),
  ('categories', JSON_ARRAY(
      JSON_OBJECT('value', 'all',    'label', '全部'),
      JSON_OBJECT('value', 'qinglin','label', '青麟'),
      JSON_OBJECT('value', 'xiaqi',  'label', '夏七'),
      JSON_OBJECT('value', 'comic',  'label', '漫展场照'),
      JSON_OBJECT('value', 'cos',    'label', 'COS 正片')
  )),
  ('policies', JSON_OBJECT(
      'deposit', '定金用于锁定档期，拍摄前 7 天可免费改签一次；拍摄前 3 天内取消，定金不退但可转让他人。',
      'delivery', '试修图确认后 7 个工作日内交付成片网盘链接，链接有效期 30 天。',
      'booking.tips_brief', '定金锁定档期，付后可在「我的订单」查看进度\n拍摄前 7 天可免费改签一次\n拍摄前 3 天内取消，定金不退但可转让他人\n试修图确认后 7 个工作日内交付成片链接',
      'booking.tips', '【一、档期与定金】\n预约以支付定金为准，未付定金的订单会在 24 小时后自动关闭。\n定金比例见费用预估，最低 50 元。\n【二、改签与取消】\n拍摄前 7 天可免费改签一次，改签需与摄影师确认新的档期。\n拍摄前 3 天内取消，定金不退，但可转让他人或折抵后续订单。\n摄影师因不可抗力无法到场时，全额退还定金。\n【三、拍摄与出片】\n正片精修张数见套餐说明，超出部分按 30 元/张计算。\n试修图会在拍摄完成后 3 个工作日内发出，请在 7 天内确认。\n确认后 7 个工作日内交付成片网盘链接，链接有效期 30 天。\n【四、注意事项】\n漫展场照需自行准备漫展门票，门票费用不含在套餐内。\n外拍如遇雨天可免费改期，我们会提前一天通知。\n成片默认授权工作室用于作品展示，如需保密请提前告知。'
  )),
  ('studio', JSON_OBJECT('foundedYear', 2020, 'families', 3000, 'rating', 98))
ON DUPLICATE KEY UPDATE v = VALUES(v);

-- ---------- 管理员账号（密码登录由 scripts/create-admin.ts 生成；这里只建记录） ----------
-- 演示用户：手机号 17333537970，开发模式下验证码 1234
INSERT INTO users (id, nickname, phone, role, created_at) VALUES
  ('u-demo-000000000000000001', '林同学', '17333537970', 'customer', NOW())
ON DUPLICATE KEY UPDATE nickname = VALUES(nickname), phone = VALUES(phone)
