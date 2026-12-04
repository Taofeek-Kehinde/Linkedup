CREATE TABLE IF NOT EXISTS public.chat_candy_rounds (
  chat_id UUID NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number > 0),
  user1_color TEXT CHECK (user1_color IN ('red', 'yellow', 'green', 'blue', 'purple')),
  user2_color TEXT CHECK (user2_color IN ('red', 'yellow', 'green', 'blue', 'purple')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chat_id, round_number)
);

ALTER TABLE public.chat_candy_rounds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_candy_rounds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.chat_candy_rounds TO service_role;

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
  v_match_count INTEGER;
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

  SELECT COUNT(*) FILTER (
    WHERE user1_color IS NOT NULL
      AND user2_color IS NOT NULL
      AND user1_color = user2_color
  )
  INTO v_match_count
  FROM public.chat_candy_rounds
  WHERE chat_id = p_chat_id;

  IF v_match_count >= 6 THEN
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
