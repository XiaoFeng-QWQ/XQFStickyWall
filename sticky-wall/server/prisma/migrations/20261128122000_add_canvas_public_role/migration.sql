-- 公开墙上非成员（登录用户）的默认角色：VIEWER 只读 / EDITOR 可写；游客恒为只读
ALTER TABLE `Canvas` ADD COLUMN `publicRole` ENUM('OWNER', 'EDITOR', 'VIEWER') NOT NULL DEFAULT 'VIEWER';

-- 内置公共墙保持「登录即可写」
UPDATE `Canvas` SET `publicRole` = 'EDITOR'
WHERE `id` = (
  SELECT JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.canvasId'))
  FROM `SystemSetting`
  WHERE `key` = 'public_canvas_id'
  LIMIT 1
);
