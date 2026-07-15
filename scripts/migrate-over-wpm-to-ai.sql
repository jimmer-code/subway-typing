-- One-time migration for the AI arena feature.
--
-- Step 1: Add "human" arena segment to ALL existing board_keys.
--   Old format: r{ruleset}|{mode}|{city}|{lineId}|{method}
--   New format: r{ruleset}|human|{mode}|{city}|{lineId}|{method}
--   This preserves all existing entries in the human arena.
--
-- Step 2: Move entries with WPM > 550 from human to AI arena.
--   Replace the "human" segment with "ai".
--
-- Run ONCE after deploying, then verify counts.
-- Idempotent: safe to re-run (already-migrated rows contain |human| or |ai|).

-- Step 1: Insert "human" as arena segment for entries that don't have one.
-- Detect old format: 5 segments (no arena). New format: 6 segments (with arena).
-- Count pipes: old has 4 pipes, new has 5 pipes.
UPDATE leaderboard_entries
SET board_key =
  substr(board_key, 1, instr(board_key, '|')) ||  -- "r{ruleset}|"
  'human|' ||
  substr(board_key, instr(board_key, '|') + 1)     -- "{mode}|{city}|..."
WHERE status = 'visible'
  AND board_key NOT LIKE '%|ai|%'
  AND board_key NOT LIKE '%|human|%'
  AND (length(board_key) - length(replace(board_key, '|', ''))) = 4;

-- Step 2: Move WPM > 550 entries from human to AI arena.
UPDATE leaderboard_entries
SET board_key =
  substr(board_key, 1, instr(board_key, '|')) ||  -- "r{ruleset}|"
  'ai|' ||
  substr(board_key, instr(board_key, '|') + instr(substr(board_key, instr(board_key, '|') + 1), '|') + 1),
  bot_name = COALESCE(bot_name, 'auto-redirected')
WHERE status = 'visible'
  AND wpm > 550
  AND board_key LIKE '%|human|%';

-- Step 1b: Same for ranked_runs board_keys.
UPDATE ranked_runs
SET board_key =
  substr(board_key, 1, instr(board_key, '|')) ||
  'human|' ||
  substr(board_key, instr(board_key, '|') + 1)
WHERE arena = 'human'
  AND board_key NOT LIKE '%|ai|%'
  AND board_key NOT LIKE '%|human|%'
  AND (length(board_key) - length(replace(board_key, '|', ''))) = 4;

-- Step 2b: Move WPM > 550 runs from human to AI arena.
UPDATE ranked_runs
SET arena = 'ai',
    board_key =
  substr(board_key, 1, instr(board_key, '|')) ||
  'ai|' ||
  substr(board_key, instr(board_key, '|') + instr(substr(board_key, instr(board_key, '|') + 1), '|') + 1),
    bot_name = COALESCE(bot_name, 'auto-redirected')
WHERE arena = 'human'
  AND result_json LIKE '%"wpm":%'
  AND CAST(json_extract(result_json, '$.wpm') AS INTEGER) > 550;
