-- Deploy the matching application code before applying this credential cutover.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.event_user_credentials (
  event_user_id UUID PRIMARY KEY
    REFERENCES public.event_users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
  vibe_key_hash TEXT NOT NULL,
  session_token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.event_user_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_user_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_user_credentials TO service_role;

CREATE OR REPLACE FUNCTION public.hash_event_vibe_key(value TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  crypto_schema NAME;
  hashed_value TEXT;
BEGIN
  SELECT ns.nspname
  INTO crypto_schema
  FROM pg_catalog.pg_extension ext
  JOIN pg_catalog.pg_namespace ns ON ns.oid = ext.extnamespace
  WHERE ext.extname = 'pgcrypto';

  IF crypto_schema IS NULL THEN
    RAISE EXCEPTION 'The pgcrypto extension is required to protect event recovery keys';
  END IF;

  EXECUTE pg_catalog.format(
    'SELECT pg_catalog.encode(%I.digest($1, $2), ''hex'')',
    crypto_schema
  )
  INTO hashed_value
  USING pg_catalog.upper(pg_catalog.btrim(coalesce(value, ''))), 'sha256';

  RETURN hashed_value;
END;
$$;

REVOKE ALL ON FUNCTION public.hash_event_vibe_key(TEXT) FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Anyone can create identity" ON public.event_users;
DROP POLICY IF EXISTS "Create event identity" ON public.event_users;
CREATE POLICY "Create event identity" ON public.event_users
  FOR INSERT WITH CHECK (
    auth_user_id IS NULL OR auth_user_id = auth.uid()
  );

DROP POLICY IF EXISTS "Users can update own profile" ON public.event_users;
DROP POLICY IF EXISTS "Users can update own last_seen" ON public.event_users;
CREATE POLICY "Users can update own profile" ON public.event_users
  FOR UPDATE
  USING (
    event_users.auth_user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.events
      WHERE events.id = event_users.event_id
        AND events.host_id = auth.uid()
    )
  )
  WITH CHECK (
    event_users.auth_user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.events
      WHERE events.id = event_users.event_id
        AND events.host_id = auth.uid()
    )
  );

INSERT INTO public.event_user_credentials (event_user_id, event_id, vibe_key_hash, session_token)
SELECT
  id,
  event_id,
  public.hash_event_vibe_key(vibe_key),
  coalesce(session_token, pg_catalog.gen_random_uuid()::text)
FROM public.event_users
ON CONFLICT (event_user_id) DO NOTHING;

UPDATE public.event_users
SET vibe_key = 'PRIVATE',
    session_token = 'private-' || id::text;

CREATE OR REPLACE FUNCTION public.capture_event_user_credentials()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND coalesce(auth.role(), '') IN ('anon', 'authenticated')
    AND (
      NEW.vibe_key IS DISTINCT FROM OLD.vibe_key
      OR NEW.session_token IS DISTINCT FROM OLD.session_token
    )
  THEN
    RAISE EXCEPTION 'Event recovery credentials must be changed through the secure server endpoint';
  END IF;

  IF TG_OP = 'UPDATE'
    AND NEW.vibe_key IS NOT DISTINCT FROM OLD.vibe_key
    AND NEW.session_token IS NOT DISTINCT FROM OLD.session_token
  THEN
    RETURN NEW;
  END IF;

  IF NEW.vibe_key = 'PRIVATE'
    AND NEW.session_token = 'private-' || NEW.id::text
  THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.event_user_credentials (
    event_user_id,
    event_id,
    vibe_key_hash,
    session_token
  )
  VALUES (
    NEW.id,
    NEW.event_id,
    public.hash_event_vibe_key(NEW.vibe_key),
    coalesce(NEW.session_token, pg_catalog.gen_random_uuid()::text)
  )
  ON CONFLICT (event_user_id) DO UPDATE
  SET event_id = EXCLUDED.event_id,
      vibe_key_hash = EXCLUDED.vibe_key_hash,
      session_token = EXCLUDED.session_token;

  NEW.vibe_key := 'PRIVATE';
  NEW.session_token := 'private-' || NEW.id::text;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS capture_event_user_credentials ON public.event_users;
CREATE TRIGGER capture_event_user_credentials
  BEFORE INSERT OR UPDATE OF vibe_key, session_token ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_event_user_credentials();

REVOKE ALL ON FUNCTION public.capture_event_user_credentials() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.event_user_rejoin_limits (
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempt_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, ip_hash)
);

ALTER TABLE public.event_user_rejoin_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_user_rejoin_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_user_rejoin_limits TO service_role;

CREATE OR REPLACE FUNCTION public.register_event_rejoin_attempt(target_event_id UUID, target_ip_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_attempt_count INTEGER;
BEGIN
  DELETE FROM public.event_user_rejoin_limits
  WHERE updated_at < NOW() - INTERVAL '1 day';

  INSERT INTO public.event_user_rejoin_limits (event_id, ip_hash)
  VALUES (target_event_id, target_ip_hash)
  ON CONFLICT (event_id, ip_hash) DO UPDATE
  SET attempt_count = CASE
        WHEN public.event_user_rejoin_limits.window_started_at < NOW() - INTERVAL '10 minutes' THEN 1
        ELSE public.event_user_rejoin_limits.attempt_count + 1
      END,
      window_started_at = CASE
        WHEN public.event_user_rejoin_limits.window_started_at < NOW() - INTERVAL '10 minutes' THEN NOW()
        ELSE public.event_user_rejoin_limits.window_started_at
      END,
      updated_at = NOW()
  RETURNING attempt_count INTO current_attempt_count;

  RETURN current_attempt_count <= 20;
END;
$$;

REVOKE ALL ON FUNCTION public.register_event_rejoin_attempt(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_event_rejoin_attempt(UUID, TEXT) TO service_role;
