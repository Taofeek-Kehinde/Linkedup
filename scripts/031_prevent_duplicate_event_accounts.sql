-- Keep one active identity per authenticated user and event. Retain archived
-- rows so existing chats and other event history keep their references.
WITH ranked_accounts AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY event_id, auth_user_id
      ORDER BY is_active DESC NULLS LAST, created_at ASC NULLS LAST, id ASC
    ) AS account_rank
  FROM public.event_users
  WHERE event_id IS NOT NULL
    AND auth_user_id IS NOT NULL
)
UPDATE public.event_users AS duplicate
SET auth_user_id = NULL,
    is_active = false
FROM ranked_accounts
WHERE ranked_accounts.account_rank > 1
  AND ranked_accounts.id = duplicate.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_event_users_unique_auth_account_per_event
  ON public.event_users (event_id, auth_user_id)
  WHERE event_id IS NOT NULL
    AND auth_user_id IS NOT NULL;
