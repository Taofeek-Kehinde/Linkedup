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

  WITH expired_rounds AS (
    DELETE FROM public.chat_candy_rounds AS rounds
    USING public.chats AS chats
    WHERE chats.id = rounds.chat_id
      AND chats.event_id = v_event_id
      AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL)
      AND rounds.created_at <= clock_timestamp() - INTERVAL '10 seconds'
    RETURNING rounds.chat_id, rounds.user1_gave_color, rounds.user2_gave_color
  )
  INSERT INTO public.messages (chat_id, sender_id, content, message_type)
  SELECT
    expired.chat_id,
    CASE
      WHEN expired.user1_gave_color IS NOT NULL THEN chats.user1_id
      ELSE chats.user2_id
    END,
    COALESCE(expired.user1_gave_color, expired.user2_gave_color),
    'candy_missed'
  FROM expired_rounds AS expired
  JOIN public.chats AS chats ON chats.id = expired.chat_id
  WHERE COALESCE(expired.user1_gave_color, expired.user2_gave_color) IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_event_candy_offers(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_event_candy_offers(UUID) TO service_role;

COMMIT;
