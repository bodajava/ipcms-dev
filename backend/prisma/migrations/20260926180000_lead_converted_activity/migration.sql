-- AlterTable
ALTER TABLE `MarketingActivity` MODIFY `kind` ENUM('CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'SITE_VISIT', 'FIELD_CANVASS', 'EVENT', 'FOLLOW_UP', 'NOTE', 'STATUS_CHANGE', 'CONVERTED') NOT NULL;

-- Backfill: a conversion used to be written as a status change with the
-- English note "Converted to customer", even when the status did not move
-- ("Qualified → Qualified"). Those become the new CONVERTED kind, which the
-- screen words in the reader's language.
UPDATE `MarketingActivity`
SET `kind` = 'CONVERTED', `fromStatus` = NULL, `toStatus` = NULL, `notes` = NULL
WHERE `kind` = 'STATUS_CHANGE'
  AND `notes` = 'Converted to customer'
  AND `fromStatus` <=> `toStatus`;

-- Where converting also qualified the lead, the status row stays (without
-- the note) and the conversion gets a row of its own.
INSERT INTO `MarketingActivity`
  (`id`, `kind`, `userId`, `leadId`, `customerId`, `occurredAt`, `createdAt`)
SELECT UUID(), 'CONVERTED', `userId`, `leadId`, `customerId`, `occurredAt`, `createdAt`
FROM `MarketingActivity`
WHERE `kind` = 'STATUS_CHANGE' AND `notes` = 'Converted to customer';

UPDATE `MarketingActivity`
SET `notes` = NULL
WHERE `kind` = 'STATUS_CHANGE' AND `notes` = 'Converted to customer';
