-- 演示客片改用本地图片（不打外网图床）。
-- 库里只存相对路径，出口处由 /api/site 补成绝对地址（换 IP 不用改数据）。
-- 后台上传真实客片后会把 url 写成绝对地址，这些默认值随之失效。
UPDATE photos SET url = '/static/demo/p1.jpg' WHERE id = 'ph-1';
UPDATE photos SET url = '/static/demo/p2.jpg' WHERE id = 'ph-2';
UPDATE photos SET url = '/static/demo/p3.jpg' WHERE id = 'ph-3';
UPDATE photos SET url = '/static/demo/p4.jpg' WHERE id = 'ph-4';
UPDATE photos SET url = '/static/demo/p5.jpg' WHERE id = 'ph-5';
UPDATE photos SET url = '/static/demo/p6.jpg' WHERE id = 'ph-6';
UPDATE photos SET url = '/static/demo/p7.jpg' WHERE id = 'ph-7';
UPDATE photos SET url = '/static/demo/p8.jpg' WHERE id = 'ph-8';
UPDATE photos SET url = '/static/demo/p9.jpg' WHERE id = 'ph-9';
