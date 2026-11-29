-- 邀请优先用 userId 绑定被邀请人；没注册的仍然只能靠 email 认领
ALTER TABLE `Invitation` ADD COLUMN `inviteeId` VARCHAR(191) NULL,
  ADD INDEX `Invitation_inviteeId_idx`(`inviteeId`),
  ADD CONSTRAINT `Invitation_inviteeId_fkey` FOREIGN KEY (`inviteeId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 已有邀请：凡是邮箱能对上已有账号的，顺手补上 inviteeId
UPDATE `Invitation` i
JOIN `User` u ON u.`email` = i.`email`
SET i.`inviteeId` = u.`id`
WHERE i.`inviteeId` IS NULL;
