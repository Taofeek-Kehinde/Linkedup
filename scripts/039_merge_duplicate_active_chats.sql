BEGIN;

LOCK TABLE public.chats IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE chat_merge_map ON COMMIT DROP AS
WITH ranked_chats AS (
  SELECT
    id,
    FIRST_VALUE(id) OVER (
      PARTITION BY event_id, LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id)
      ORDER BY is_active DESC NULLS LAST, created_at ASC NULLS LAST, id ASC
    ) AS canonical_chat_id,
    ROW_NUMBER() OVER (
      PARTITION BY event_id, LEAST(user1_id, user2_id), GREATEST(user1_id, user2_id)
      ORDER BY is_active DESC NULLS LAST, created_at ASC NULLS LAST, id ASC
    ) AS chat_rank
  FROM public.chats
  WHERE event_id IS NOT NULL
    AND user1_id IS NOT NULL
    AND user2_id IS NOT NULL
)
SELECT id AS duplicate_chat_id, canonical_chat_id
FROM ranked_chats
WHERE chat_rank > 1;

UPDATE public.messages AS message
SET chat_id = merge_map.canonical_chat_id
FROM chat_merge_map AS merge_map
WHERE message.chat_id = merge_map.duplicate_chat_id;

DELETE FROM public.chat_candy_rounds AS rounds
USING chat_merge_map AS merge_map
WHERE rounds.chat_id = merge_map.duplicate_chat_id
  AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL);

UPDATE public.chats AS duplicate_chat
SET is_active = false
FROM chat_merge_map AS merge_map
WHERE duplicate_chat.id = merge_map.duplicate_chat_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_one_active_pair_per_event
ON public.chats (
  event_id,
  LEAST(user1_id, user2_id),
  GREATEST(user1_id, user2_id)
)
WHERE is_active IS TRUE;

COMMIT;
