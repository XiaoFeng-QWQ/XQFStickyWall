-- 邮箱验证从「点链接」改成「填验证码」：记录输错次数，超过上限就作废
ALTER TABLE `VerificationToken` ADD COLUMN `attempts` INTEGER NOT NULL DEFAULT 0;

-- 验证码按 userId + type 取最新一条
CREATE INDEX `VerificationToken_userId_type_createdAt_idx` ON `VerificationToken`(`userId`, `type`, `createdAt`);
