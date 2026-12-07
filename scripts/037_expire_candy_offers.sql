BEGIN;

CREATE OR REPLACE FUNCTION public.expire_event_candy_offers(p_participant_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_id UUID;
BEGIN
  SELECT event_id INTO v_event_id
  FROM public.event_users
  WHERE id = p_participant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This event participant is unavailable.' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.chat_candy_rounds AS rounds
  USING public.chats AS chats
  WHERE chats.id = rounds.chat_id
    AND chats.event_id = v_event_id
    AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL)
    AND rounds.created_at <= clock_timestamp() - INTERVAL '10 seconds';
END;
$$;

REVOKE ALL ON FUNCTION public.expire_event_candy_offers(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_event_candy_offers(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_candy_swap_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chat public.chats%ROWTYPE;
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
      AND rounds.created_at > clock_timestamp() - INTERVAL '10 seconds'
  ) THEN
    RAISE EXCEPTION 'A candy swap with this person is already waiting.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_candy_swap_rules() FROM PUBLIC, anon, authenticated;

COMMIT;
