ALTER TABLE public.event_users
  ADD COLUMN IF NOT EXISTS candy_completed_at TIMESTAMPTZ;

WITH participant_matches AS (
  SELECT chats.user1_id AS participant_id
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats ON chats.id = rounds.chat_id
  WHERE rounds.user1_color IS NOT NULL
    AND rounds.user1_color = rounds.user2_color

  UNION ALL

  SELECT chats.user2_id AS participant_id
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats ON chats.id = rounds.chat_id
  WHERE rounds.user1_color IS NOT NULL
    AND rounds.user1_color = rounds.user2_color
),
completed_participants AS (
  SELECT participant_id
  FROM participant_matches
  GROUP BY participant_id
  HAVING COUNT(*) >= 6
)
UPDATE public.event_users
SET candy_completed_at = NOW()
WHERE id IN (SELECT participant_id FROM completed_participants)
  AND candy_completed_at IS NULL;

DELETE FROM public.chat_candy_rounds AS rounds
USING public.chats, public.event_users
WHERE chats.id = rounds.chat_id
  AND (chats.user1_id = event_users.id OR chats.user2_id = event_users.id)
  AND event_users.candy_completed_at IS NOT NULL
  AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL);

CREATE OR REPLACE FUNCTION public.submit_chat_candy_pick(
  p_chat_id UUID,
  p_user_id UUID,
  p_color TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chat public.chats%ROWTYPE;
  v_round public.chat_candy_rounds%ROWTYPE;
  v_other_user_id UUID;
  v_round_number INTEGER;
  v_chat_match_count INTEGER;
  v_user_match_count INTEGER;
  v_other_match_count INTEGER;
BEGIN
  IF p_color IS NULL OR p_color NOT IN ('red', 'yellow', 'green', 'blue', 'purple') THEN
    RAISE EXCEPTION 'Choose a valid candy color.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_chat
  FROM public.chats
  WHERE id = p_chat_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_chat.is_active THEN
    RAISE EXCEPTION 'This chat is unavailable.' USING ERRCODE = 'P0002';
  END IF;

  IF p_user_id = v_chat.user1_id THEN
    v_other_user_id := v_chat.user2_id;
  ELSIF p_user_id = v_chat.user2_id THEN
    v_other_user_id := v_chat.user1_id;
  ELSE
    RAISE EXCEPTION 'You are not a participant in this chat.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.blocked_users
    WHERE event_id = v_chat.event_id
      AND (
        (blocker_id = p_user_id AND blocked_id = v_other_user_id)
        OR (blocker_id = v_other_user_id AND blocked_id = p_user_id)
      )
  ) THEN
    RAISE EXCEPTION 'Candy swaps are unavailable in this chat.' USING ERRCODE = '42501';
  END IF;

  PERFORM event_user.id
  FROM public.event_users AS event_user
  WHERE event_user.id IN (p_user_id, v_other_user_id)
  ORDER BY event_user.id
  FOR UPDATE;

  SELECT
    COUNT(*) FILTER (WHERE v_user_match.participant_id = p_user_id),
    COUNT(*) FILTER (WHERE v_user_match.participant_id = v_other_user_id)
  INTO v_user_match_count, v_other_match_count
  FROM (
    SELECT chats.user1_id AS participant_id
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats ON chats.id = rounds.chat_id
    WHERE rounds.user1_color IS NOT NULL
      AND rounds.user1_color = rounds.user2_color

    UNION ALL

    SELECT chats.user2_id AS participant_id
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats ON chats.id = rounds.chat_id
    WHERE rounds.user1_color IS NOT NULL
      AND rounds.user1_color = rounds.user2_color
  ) AS v_user_match
  WHERE v_user_match.participant_id IN (p_user_id, v_other_user_id);

  IF v_user_match_count >= 6 OR v_other_match_count >= 6 OR EXISTS (
    SELECT 1
    FROM public.event_users
    WHERE id IN (p_user_id, v_other_user_id)
      AND candy_completed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The candy game is complete.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*) FILTER (
    WHERE user1_color IS NOT NULL
      AND user2_color IS NOT NULL
      AND user1_color = user2_color
  )
  INTO v_chat_match_count
  FROM public.chat_candy_rounds
  WHERE chat_id = p_chat_id;

  IF v_chat_match_count >= 6 THEN
    RAISE EXCEPTION 'The candy game is complete.' USING ERRCODE = 'P0001';
  END IF;

  SELECT MAX(round_number) INTO v_round_number
  FROM public.chat_candy_rounds
  WHERE chat_id = p_chat_id;

  IF v_round_number IS NULL THEN
    v_round_number := 1;
  ELSE
    SELECT * INTO v_round
    FROM public.chat_candy_rounds
    WHERE chat_id = p_chat_id
      AND round_number = v_round_number;

    IF v_round.user1_color IS NOT NULL AND v_round.user2_color IS NOT NULL THEN
      v_round_number := v_round_number + 1;
    END IF;
  END IF;

  IF p_user_id = v_chat.user1_id THEN
    SELECT * INTO v_round
    FROM public.chat_candy_rounds
    WHERE chat_id = p_chat_id
      AND round_number = v_round_number;

    IF FOUND AND v_round.user1_color IS NOT NULL THEN
      RETURN;
    END IF;

    INSERT INTO public.chat_candy_rounds (chat_id, round_number, user1_color)
    VALUES (p_chat_id, v_round_number, p_color)
    ON CONFLICT (chat_id, round_number) DO UPDATE
      SET user1_color = EXCLUDED.user1_color
      WHERE public.chat_candy_rounds.user1_color IS NULL;
  ELSE
    SELECT * INTO v_round
    FROM public.chat_candy_rounds
    WHERE chat_id = p_chat_id
      AND round_number = v_round_number;

    IF FOUND AND v_round.user2_color IS NOT NULL THEN
      RETURN;
    END IF;

    INSERT INTO public.chat_candy_rounds (chat_id, round_number, user2_color)
    VALUES (p_chat_id, v_round_number, p_color)
    ON CONFLICT (chat_id, round_number) DO UPDATE
      SET user2_color = EXCLUDED.user2_color
      WHERE public.chat_candy_rounds.user2_color IS NULL;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_chat_candy_pick(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_chat_candy_pick(UUID, UUID, TEXT) TO service_role;
