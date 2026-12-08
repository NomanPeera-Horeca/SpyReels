-- "How SpyReels writes" v3: the creator's chosen voice, Reel style, pillars
-- (only for accounts without onboarding v2 pillars) and cached AI voice examples.
-- New table only; nothing existing changes. Idempotent. Also created at web
-- start by scripts/ensure-writing-preferences-schema.mjs.
CREATE TABLE IF NOT EXISTS `writing_preferences` (
  `userId` int NOT NULL,
  `voice` varchar(24) NULL,
  `style` varchar(24) NULL,
  `pillarsJson` json NULL,
  `examplesKey` varchar(200) NULL,
  `examplesJson` json NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`userId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
