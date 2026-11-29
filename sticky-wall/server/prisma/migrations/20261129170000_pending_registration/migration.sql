-- 注册改为「先验邮箱、后建号」：验证码挂在待注册记录上，账号创建即已验证
CREATE TABLE `PendingRegistration` (
    `id` VARCHAR(191) NOT NULL,
    `ticketHash` VARCHAR(128) NOT NULL,
    `email` VARCHAR(255) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `passwordHash` VARCHAR(255) NOT NULL,
    `codeHash` VARCHAR(128) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `expiresAt` DATETIME(3) NOT NULL,
    `lastSentAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PendingRegistration_ticketHash_key`(`ticketHash`),
    INDEX `PendingRegistration_email_lastSentAt_idx`(`email`, `lastSentAt`),
    INDEX `PendingRegistration_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 旧的「给已建账号补验证码」记录不再需要
DELETE FROM `VerificationToken` WHERE `type` = 'EMAIL_VERIFY';

-- attempts 只服务于旧邮箱验证码流程
ALTER TABLE `VerificationToken`
    DROP INDEX `VerificationToken_userId_type_createdAt_idx`,
    DROP COLUMN `attempts`;

-- 历史数据兜底：没有验证时间的账号按创建时间补上，然后收紧为非空
UPDATE `User` SET `emailVerifiedAt` = `createdAt` WHERE `emailVerifiedAt` IS NULL;
ALTER TABLE `User` MODIFY `emailVerifiedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
