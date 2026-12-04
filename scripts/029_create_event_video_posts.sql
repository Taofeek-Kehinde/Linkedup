CREATE TABLE IF NOT EXISTS public.event_video_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  post_type TEXT NOT NULL CHECK (post_type IN ('dump', 'shop')),
  recording_mode TEXT NOT NULL CHECK (recording_mode IN ('selfie', 'back')),
  duration_seconds INTEGER NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (post_type = 'dump' AND recording_mode = 'selfie' AND duration_seconds = 3)
    OR (recording_mode = 'back' AND duration_seconds = 9)
  )
);

CREATE INDEX IF NOT EXISTS idx_event_video_posts_feed
  ON public.event_video_posts (event_id, post_type, created_at DESC);

CREATE TABLE IF NOT EXISTS public.event_video_post_passes (
  post_id UUID NOT NULL REFERENCES public.event_video_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_video_post_passes_user_id
  ON public.event_video_post_passes (user_id);

ALTER TABLE public.event_video_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_video_post_passes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_video_posts, public.event_video_post_passes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_video_posts, public.event_video_post_passes TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('event-video-posts', 'event-video-posts', false, 2097152, ARRAY['video/webm', 'video/mp4'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['video/webm', 'video/mp4'];
