-- 登录名：可空、唯一；登录时「邮箱或用户名」都认
ALTER TABLE `User` ADD COLUMN `username` VARCHAR(32) NULL,
  ADD UNIQUE INDEX `User_username_key`(`username`);
