CREATE OR REPLACE FUNCTION public.enforce_candy_swap_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chat public.chats%ROWTYPE;
  v_user1_swap_count INTEGER;
  v_user2_swap_count INTEGER;
BEGIN
  SELECT * INTO v_chat
  FROM public.chats
  WHERE id = NEW.chat_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This chat is unavailable.' USING ERRCODE = 'P0002';
  END IF;

  IF NEW.user1_color IS NOT NULL AND NEW.user2_color IS NOT NULL
     AND (NEW.user1_gave_color IS NULL OR NEW.user2_gave_color IS NULL) THEN
    RAISE EXCEPTION 'Both candy offers are required to complete a swap.' USING ERRCODE = '22023';
  END IF;

  IF NEW.user1_gave_color IS NOT NULL
     AND NEW.user1_gave_color = NEW.user2_gave_color THEN
    RAISE EXCEPTION 'Choose different candy colors to swap.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats AS chats ON chats.id = rounds.chat_id
    WHERE chats.event_id = v_chat.event_id
      AND (
        (chats.user1_id = v_chat.user1_id AND chats.user2_id = v_chat.user2_id)
        OR (chats.user1_id = v_chat.user2_id AND chats.user2_id = v_chat.user1_id)
      )
      AND (rounds.chat_id <> NEW.chat_id OR rounds.round_number <> NEW.round_number)
      AND rounds.user1_color IS NOT NULL
      AND rounds.user2_color IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'You have already swapped with this person during this event.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats AS chats ON chats.id = rounds.chat_id
    WHERE chats.event_id = v_chat.event_id
      AND (
        (chats.user1_id = v_chat.user1_id AND chats.user2_id = v_chat.user2_id)
        OR (chats.user1_id = v_chat.user2_id AND chats.user2_id = v_chat.user1_id)
      )
      AND rounds.chat_id <> NEW.chat_id
      AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL)
  ) THEN
    RAISE EXCEPTION 'A candy swap with this person is already waiting.' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COUNT(DISTINCT CASE
      WHEN chats.user1_id = v_chat.user1_id THEN chats.user2_id
      WHEN chats.user2_id = v_chat.user1_id THEN chats.user1_id
    END),
    COUNT(DISTINCT CASE
      WHEN chats.user1_id = v_chat.user2_id THEN chats.user2_id
      WHEN chats.user2_id = v_chat.user2_id THEN chats.user1_id
    END)
  INTO v_user1_swap_count, v_user2_swap_count
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats AS chats ON chats.id = rounds.chat_id
  WHERE chats.event_id = v_chat.event_id
    AND (
      chats.user1_id IN (v_chat.user1_id, v_chat.user2_id)
      OR chats.user2_id IN (v_chat.user1_id, v_chat.user2_id)
    )
    AND rounds.user1_color IS NOT NULL
    AND rounds.user2_color IS NOT NULL
    AND (rounds.chat_id <> NEW.chat_id OR rounds.round_number <> NEW.round_number);

  IF v_user1_swap_count >= 5 OR v_user2_swap_count >= 5 THEN
    RAISE EXCEPTION 'Each person can swap with five people per event.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_candy_swap_rules ON public.chat_candy_rounds;

CREATE TRIGGER enforce_candy_swap_rules
BEFORE INSERT OR UPDATE OF user1_color, user2_color, user1_gave_color, user2_gave_color
ON public.chat_candy_rounds
FOR EACH ROW
EXECUTE FUNCTION public.enforce_candy_swap_rules();

REVOKE ALL ON FUNCTION public.enforce_candy_swap_rules() FROM PUBLIC, anon, authenticated;

DELETE FROM public.chat_candy_rounds AS pending
USING public.chats AS pending_chat
WHERE pending.chat_id = pending_chat.id
  AND (pending.user1_color IS NULL OR pending.user2_color IS NULL)
  AND EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS completed
    JOIN public.chats AS completed_chat ON completed_chat.id = completed.chat_id
    WHERE completed_chat.event_id = pending_chat.event_id
      AND (
        (completed_chat.user1_id = pending_chat.user1_id AND completed_chat.user2_id = pending_chat.user2_id)
        OR (completed_chat.user1_id = pending_chat.user2_id AND completed_chat.user2_id = pending_chat.user1_id)
      )
      AND completed.user1_color IS NOT NULL
      AND completed.user2_color IS NOT NULL
  );

WITH completed_partners AS (
  SELECT chats.user1_id AS participant_id, chats.user2_id AS partner_id
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats ON chats.id = rounds.chat_id
  WHERE rounds.user1_color IS NOT NULL
    AND rounds.user2_color IS NOT NULL

  UNION ALL

  SELECT chats.user2_id AS participant_id, chats.user1_id AS partner_id
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats ON chats.id = rounds.chat_id
  WHERE rounds.user1_color IS NOT NULL
    AND rounds.user2_color IS NOT NULL
),
completed_participants AS (
  SELECT participant_id
  FROM completed_partners
  GROUP BY participant_id
  HAVING COUNT(DISTINCT partner_id) >= 5
)
UPDATE public.event_users
SET candy_completed_at = NULL
WHERE candy_completed_at IS NOT NULL
  AND id NOT IN (SELECT participant_id FROM completed_participants);
