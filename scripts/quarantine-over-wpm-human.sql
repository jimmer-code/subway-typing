-- One-time migration: quarantine human-arena entries with WPM > 550
-- These are almost certainly script/AI submissions that were allowed
-- under the old 1500 WPM threshold.
--
-- Run ONCE after deploying the arena feature, then verify counts.
-- This script is idempotent: re-running it won't change already-quarantined rows.

UPDATE leaderboard_entries
SET status = 'quarantined'
WHERE status = 'visible'
  AND wpm > 550
  AND board_key NOT LIKE '%|ai|%';
