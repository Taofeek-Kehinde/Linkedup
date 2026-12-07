BEGIN;

CREATE TABLE IF NOT EXISTS public.event_candy_inventories (
  participant_id UUID PRIMARY KEY REFERENCES public.event_users(id) ON DELETE CASCADE,
  red_count INTEGER NOT NULL DEFAULT 1 CHECK (red_count BETWEEN 0 AND 5),
  purple_count INTEGER NOT NULL DEFAULT 1 CHECK (purple_count BETWEEN 0 AND 5),
  blue_count INTEGER NOT NULL DEFAULT 1 CHECK (blue_count BETWEEN 0 AND 5),
  green_count INTEGER NOT NULL DEFAULT 1 CHECK (green_count BETWEEN 0 AND 5),
  yellow_count INTEGER NOT NULL DEFAULT 1 CHECK (yellow_count BETWEEN 0 AND 5),
  CONSTRAINT event_candy_inventories_total_five
    CHECK (red_count + purple_count + blue_count + green_count + yellow_count = 5)
);

ALTER TABLE public.event_candy_inventories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_candy_inventories FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_candy_inventories TO service_role;

INSERT INTO public.event_candy_inventories (participant_id)
SELECT id
FROM public.event_users
ON CONFLICT (participant_id) DO NOTHING;

DELETE FROM public.chat_candy_rounds
WHERE user1_color IS NULL OR user2_color IS NULL;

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
WHERE inventory.participant_id = participant.id;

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
  ) THEN
    RAISE EXCEPTION 'A candy swap with this person is already waiting.' USING ERRCODE = 'P0001';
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
  v_user_inventory public.event_candy_inventories%ROWTYPE;
  v_other_inventory public.event_candy_inventories%ROWTYPE;
  v_other_user_id UUID;
  v_round_number INTEGER;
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

  IF EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats AS chats ON chats.id = rounds.chat_id
    WHERE chats.event_id = v_chat.event_id
      AND chats.id <> p_chat_id
      AND (rounds.user1_color IS NULL OR rounds.user2_color IS NULL)
      AND (
        chats.user1_id IN (p_user_id, v_other_user_id)
        OR chats.user2_id IN (p_user_id, v_other_user_id)
      )
  ) THEN
    RAISE EXCEPTION 'Finish the pending candy swap in another chat first.' USING ERRCODE = 'P0001';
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
      v_round.user1_gave_color := NULL;
      v_round.user2_gave_color := NULL;
    END IF;
  END IF;

  IF p_user_id = v_chat.user1_id THEN
    IF v_round.user1_gave_color IS NOT NULL THEN
      RETURN;
    END IF;
    v_other_offer_color := v_round.user2_gave_color;
  ELSE
    IF v_round.user2_gave_color IS NOT NULL THEN
      RETURN;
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
    IF v_other_offer_color IS NULL THEN
      INSERT INTO public.chat_candy_rounds (chat_id, round_number, user1_gave_color)
      VALUES (p_chat_id, v_round_number, p_color);
      RETURN;
    END IF;

    v_user_received_color := v_other_offer_color;
    UPDATE public.chat_candy_rounds
    SET user1_gave_color = p_color,
        user1_color = v_other_offer_color,
        user2_color = p_color
    WHERE chat_id = p_chat_id
      AND round_number = v_round_number;
  ELSE
    IF v_other_offer_color IS NULL THEN
      INSERT INTO public.chat_candy_rounds (chat_id, round_number, user2_gave_color)
      VALUES (p_chat_id, v_round_number, p_color);
      RETURN;
    END IF;

    v_user_received_color := v_other_offer_color;
    UPDATE public.chat_candy_rounds
    SET user2_gave_color = p_color,
        user1_color = p_color,
        user2_color = v_other_offer_color
    WHERE chat_id = p_chat_id
      AND round_number = v_round_number;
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

REVOKE ALL ON FUNCTION public.submit_chat_candy_pick(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_chat_candy_pick(UUID, UUID, TEXT) TO service_role;

COMMIT;
