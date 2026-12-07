BEGIN;

CREATE OR REPLACE FUNCTION public.respond_chat_candy_offer(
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
  v_user_inventory public.event_candy_inventories%ROWTYPE;
  v_other_inventory public.event_candy_inventories%ROWTYPE;
  v_other_user_id UUID;
  v_other_offer_color TEXT;
  v_user_received_color TEXT;
  v_user_available_count INTEGER;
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

  PERFORM id
  FROM public.event_users
  WHERE id IN (p_user_id, v_other_user_id)
  ORDER BY id
  FOR UPDATE;

  IF (
    SELECT COUNT(*)
    FROM public.event_users
    WHERE id IN (p_user_id, v_other_user_id)
      AND event_id = v_chat.event_id
      AND is_active
  ) <> 2 THEN
    RAISE EXCEPTION 'This chat is unavailable.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.event_candy_inventories (participant_id)
  VALUES (p_user_id), (v_other_user_id)
  ON CONFLICT (participant_id) DO NOTHING;

  PERFORM participant_id
  FROM public.event_candy_inventories
  WHERE participant_id IN (p_user_id, v_other_user_id)
  ORDER BY participant_id
  FOR UPDATE;

  SELECT * INTO v_user_inventory
  FROM public.event_candy_inventories
  WHERE participant_id = p_user_id;

  SELECT * INTO v_other_inventory
  FROM public.event_candy_inventories
  WHERE participant_id = v_other_user_id;

  IF GREATEST(
    v_user_inventory.red_count,
    v_user_inventory.purple_count,
    v_user_inventory.blue_count,
    v_user_inventory.green_count,
    v_user_inventory.yellow_count
  ) = 5 OR GREATEST(
    v_other_inventory.red_count,
    v_other_inventory.purple_count,
    v_other_inventory.blue_count,
    v_other_inventory.green_count,
    v_other_inventory.yellow_count
  ) = 5 THEN
    RAISE EXCEPTION 'The candy game is complete.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats AS chats ON chats.id = rounds.chat_id
    WHERE chats.event_id = v_chat.event_id
      AND (
        (chats.user1_id = p_user_id AND chats.user2_id = v_other_user_id)
        OR (chats.user1_id = v_other_user_id AND chats.user2_id = p_user_id)
      )
      AND rounds.user1_color IS NOT NULL
      AND rounds.user2_color IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'You have already swapped with this person during this event.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_round
  FROM public.chat_candy_rounds
  WHERE chat_id = p_chat_id
    AND (user1_color IS NULL OR user2_color IS NULL)
  ORDER BY round_number DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_round.created_at <= clock_timestamp() - INTERVAL '10 seconds' THEN
    RAISE EXCEPTION 'This candy offer has expired.' USING ERRCODE = 'P0001';
  END IF;

  IF p_user_id = v_chat.user1_id THEN
    IF v_round.user1_gave_color IS NOT NULL OR v_round.user2_gave_color IS NULL THEN
      RAISE EXCEPTION 'There is no candy offer to answer.' USING ERRCODE = 'P0001';
    END IF;
    v_other_offer_color := v_round.user2_gave_color;
  ELSE
    IF v_round.user2_gave_color IS NOT NULL OR v_round.user1_gave_color IS NULL THEN
      RAISE EXCEPTION 'There is no candy offer to answer.' USING ERRCODE = 'P0001';
    END IF;
    v_other_offer_color := v_round.user1_gave_color;
  END IF;

  IF v_other_offer_color = p_color THEN
    RAISE EXCEPTION 'Choose a different candy color from your partner.' USING ERRCODE = '22023';
  END IF;

  v_user_available_count := CASE p_color
    WHEN 'red' THEN v_user_inventory.red_count
    WHEN 'purple' THEN v_user_inventory.purple_count
    WHEN 'blue' THEN v_user_inventory.blue_count
    WHEN 'green' THEN v_user_inventory.green_count
    WHEN 'yellow' THEN v_user_inventory.yellow_count
  END;

  SELECT v_user_available_count - COUNT(*)::INTEGER
  INTO v_user_available_count
  FROM public.chat_candy_rounds AS rounds
  JOIN public.chats AS chats ON chats.id = rounds.chat_id
  WHERE chats.event_id = v_chat.event_id
    AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL)
    AND (
      (chats.user1_id = p_user_id AND rounds.user1_gave_color = p_color)
      OR (chats.user2_id = p_user_id AND rounds.user2_gave_color = p_color)
    );

  IF v_user_available_count <= 0 THEN
    RAISE EXCEPTION 'You do not have an available candy of that color.' USING ERRCODE = '22023';
  END IF;

  IF p_user_id = v_chat.user1_id THEN
    v_user_received_color := v_other_offer_color;
    UPDATE public.chat_candy_rounds
    SET user1_gave_color = p_color,
        user1_color = v_other_offer_color,
        user2_color = p_color
    WHERE chat_id = p_chat_id
      AND round_number = v_round.round_number;
  ELSE
    v_user_received_color := v_other_offer_color;
    UPDATE public.chat_candy_rounds
    SET user2_gave_color = p_color,
        user1_color = p_color,
        user2_color = v_other_offer_color
    WHERE chat_id = p_chat_id
      AND round_number = v_round.round_number;
  END IF;

  UPDATE public.event_candy_inventories
  SET red_count = red_count
        - CASE WHEN p_color = 'red' THEN 1 ELSE 0 END
        + CASE WHEN v_user_received_color = 'red' THEN 1 ELSE 0 END,
      purple_count = purple_count
        - CASE WHEN p_color = 'purple' THEN 1 ELSE 0 END
        + CASE WHEN v_user_received_color = 'purple' THEN 1 ELSE 0 END,
      blue_count = blue_count
        - CASE WHEN p_color = 'blue' THEN 1 ELSE 0 END
        + CASE WHEN v_user_received_color = 'blue' THEN 1 ELSE 0 END,
      green_count = green_count
        - CASE WHEN p_color = 'green' THEN 1 ELSE 0 END
        + CASE WHEN v_user_received_color = 'green' THEN 1 ELSE 0 END,
      yellow_count = yellow_count
        - CASE WHEN p_color = 'yellow' THEN 1 ELSE 0 END
        + CASE WHEN v_user_received_color = 'yellow' THEN 1 ELSE 0 END
  WHERE participant_id = p_user_id;

  UPDATE public.event_candy_inventories
  SET red_count = red_count
        - CASE WHEN v_other_offer_color = 'red' THEN 1 ELSE 0 END
        + CASE WHEN p_color = 'red' THEN 1 ELSE 0 END,
      purple_count = purple_count
        - CASE WHEN v_other_offer_color = 'purple' THEN 1 ELSE 0 END
        + CASE WHEN p_color = 'purple' THEN 1 ELSE 0 END,
      blue_count = blue_count
        - CASE WHEN v_other_offer_color = 'blue' THEN 1 ELSE 0 END
        + CASE WHEN p_color = 'blue' THEN 1 ELSE 0 END,
      green_count = green_count
        - CASE WHEN v_other_offer_color = 'green' THEN 1 ELSE 0 END
        + CASE WHEN p_color = 'green' THEN 1 ELSE 0 END,
      yellow_count = yellow_count
        - CASE WHEN v_other_offer_color = 'yellow' THEN 1 ELSE 0 END
        + CASE WHEN p_color = 'yellow' THEN 1 ELSE 0 END
  WHERE participant_id = v_other_user_id;

  UPDATE public.event_users AS participant
  SET candy_completed_at = CASE
    WHEN GREATEST(
      inventory.red_count,
      inventory.purple_count,
      inventory.blue_count,
      inventory.green_count,
      inventory.yellow_count
    ) = 5 THEN COALESCE(participant.candy_completed_at, NOW())
    ELSE NULL
  END
  FROM public.event_candy_inventories AS inventory
  WHERE participant.id = inventory.participant_id
    AND participant.id IN (p_user_id, v_other_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.respond_chat_candy_offer(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_chat_candy_offer(UUID, UUID, TEXT) TO service_role;

COMMIT;
