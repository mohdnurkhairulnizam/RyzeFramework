ALTER TABLE `ryze_approval_requests` ADD COLUMN `plannerContractId` text REFERENCES `ryze_planner_contracts` (`contractId`) ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE `ryze_approval_requests` ADD COLUMN `plannerTaskId` text;
--> statement-breakpoint
ALTER TABLE `ryze_approval_requests` ADD COLUMN `plannerContractDigest` text;
--> statement-breakpoint
CREATE INDEX `ryze_approval_requests_planner_binding_idx` ON `ryze_approval_requests` (`userId`,`plannerContractId`,`plannerTaskId`,`status`);
--> statement-breakpoint
UPDATE `ryze_approval_requests`
SET `plannerContractId` = (
      SELECT planner_contract.`contractId`
      FROM `ryze_planner_opencode_sessions` AS planner_session
      JOIN `ryze_planner_contracts` AS planner_contract ON planner_contract.`contractId` = planner_session.`contractId`
      WHERE planner_session.`ownerId` = `ryze_approval_requests`.`userId`
        AND planner_session.`openCodeSessionId` = `ryze_approval_requests`.`sessionId`
        AND planner_session.`ryzeSessionId` = planner_contract.`sessionId`
        AND planner_contract.`ownerId` = `ryze_approval_requests`.`userId`
    ),
    `plannerTaskId` = (
      SELECT planner_contract.`taskId`
      FROM `ryze_planner_opencode_sessions` AS planner_session
      JOIN `ryze_planner_contracts` AS planner_contract ON planner_contract.`contractId` = planner_session.`contractId`
      WHERE planner_session.`ownerId` = `ryze_approval_requests`.`userId`
        AND planner_session.`openCodeSessionId` = `ryze_approval_requests`.`sessionId`
        AND planner_session.`ryzeSessionId` = planner_contract.`sessionId`
        AND planner_contract.`ownerId` = `ryze_approval_requests`.`userId`
    ),
    `plannerContractDigest` = (
      SELECT planner_contract.`contractDigest`
      FROM `ryze_planner_opencode_sessions` AS planner_session
      JOIN `ryze_planner_contracts` AS planner_contract ON planner_contract.`contractId` = planner_session.`contractId`
      WHERE planner_session.`ownerId` = `ryze_approval_requests`.`userId`
        AND planner_session.`openCodeSessionId` = `ryze_approval_requests`.`sessionId`
        AND planner_session.`ryzeSessionId` = planner_contract.`sessionId`
        AND planner_contract.`ownerId` = `ryze_approval_requests`.`userId`
    )
WHERE `plannerContractId` IS NULL AND `plannerTaskId` IS NULL AND `plannerContractDigest` IS NULL
  AND EXISTS (
    SELECT 1
    FROM `ryze_planner_opencode_sessions` AS planner_session
    JOIN `ryze_planner_contracts` AS planner_contract ON planner_contract.`contractId` = planner_session.`contractId`
    WHERE planner_session.`ownerId` = `ryze_approval_requests`.`userId`
      AND planner_session.`openCodeSessionId` = `ryze_approval_requests`.`sessionId`
      AND planner_session.`ryzeSessionId` = planner_contract.`sessionId`
      AND planner_contract.`ownerId` = `ryze_approval_requests`.`userId`
  );
--> statement-breakpoint
CREATE TRIGGER `ryze_approval_requests_planner_binding_insert_ck`
BEFORE INSERT ON `ryze_approval_requests`
WHEN NOT (
  (NEW.`plannerContractId` IS NULL AND NEW.`plannerTaskId` IS NULL AND NEW.`plannerContractDigest` IS NULL)
  OR (
    NEW.`plannerContractId` IS NOT NULL AND NEW.`plannerTaskId` IS NOT NULL AND NEW.`plannerContractDigest` IS NOT NULL
    AND length(trim(NEW.`plannerTaskId`)) > 0
    AND length(NEW.`plannerContractDigest`) = 64
    AND NEW.`plannerContractDigest` NOT GLOB '*[^0-9a-f]*'
  )
)
BEGIN
  SELECT RAISE(ABORT, 'planner approval identity must be all null or complete and digest-bound');
END;
--> statement-breakpoint
CREATE TRIGGER `ryze_approval_requests_planner_binding_update_ck`
BEFORE UPDATE OF `plannerContractId`, `plannerTaskId`, `plannerContractDigest` ON `ryze_approval_requests`
WHEN NOT (
  (NEW.`plannerContractId` IS NULL AND NEW.`plannerTaskId` IS NULL AND NEW.`plannerContractDigest` IS NULL)
  OR (
    NEW.`plannerContractId` IS NOT NULL AND NEW.`plannerTaskId` IS NOT NULL AND NEW.`plannerContractDigest` IS NOT NULL
    AND length(trim(NEW.`plannerTaskId`)) > 0
    AND length(NEW.`plannerContractDigest`) = 64
    AND NEW.`plannerContractDigest` NOT GLOB '*[^0-9a-f]*'
  )
)
BEGIN
  SELECT RAISE(ABORT, 'planner approval identity must be all null or complete and digest-bound');
END;
