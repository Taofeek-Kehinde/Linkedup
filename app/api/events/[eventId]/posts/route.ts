import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCandyInventoryProgress } from '@/lib/server/candy-match-progress'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_VIDEO_BYTES = 2 * 1024 * 1024
const BUCKET_NAME = 'event-video-posts'

type EventParticipant = {
  id: string
  event_id: string
  username: string
  selfie_url: string | null
  is_active: boolean
  joined_via_qr: boolean
}

type EventContext = {
  adminClient: ReturnType<typeof createAdminClient>
  participant: EventParticipant
  eventExpiresAt: number
}

type EventContextResult = EventContext | { response: NextResponse }

type EventPostsRouteProps = {
  params: Promise<{ eventId: string }>
}

async function authenticateEventParticipant(
  request: NextRequest,
  eventId: string,
): Promise<EventContextResult> {
  if (!UUID_PATTERN.test(eventId)) {
    return { response: NextResponse.json({ error: 'Event not found.' }, { status: 404 }) }
  }

  const sessionToken = request.headers.get('x-event-session-token')?.trim()
  if (!sessionToken || sessionToken.length > 256) {
    return { response: NextResponse.json({ error: 'Your event session is unavailable.' }, { status: 401 }) }
  }

  const adminClient = createAdminClient()
  const { data: credentials, error: credentialsError } = await adminClient
    .from('event_user_credentials')
    .select('event_user_id')
    .eq('event_id', eventId)
    .eq('session_token', sessionToken)
    .maybeSingle()

  let participantId = credentials?.event_user_id
  if (credentialsError?.code === 'PGRST205') {
    console.warn('Private event credentials table is not available yet; checking legacy session fields.')
    const { data: legacyParticipant, error: legacyError } = await adminClient
      .from('event_users')
      .select('id')
      .eq('event_id', eventId)
      .eq('session_token', sessionToken)
      .maybeSingle()
    if (legacyError) {
      console.error('Event video post legacy session lookup failed:', legacyError)
      return { response: NextResponse.json({ error: 'Could not verify your event session.' }, { status: 500 }) }
    }
    participantId = legacyParticipant?.id
  } else if (credentialsError) {
    console.error('Event video post credential lookup failed:', credentialsError)
    return { response: NextResponse.json({ error: 'Could not verify your event session.' }, { status: 500 }) }
  }
  if (!participantId) {
    return { response: NextResponse.json({ error: 'You are not a participant in this event.' }, { status: 403 }) }
  }

  const { data: participant, error: participantError } = await adminClient
    .from('event_users')
    .select('id, event_id, username, selfie_url, is_active, joined_via_qr')
    .eq('id', participantId)
    .eq('event_id', eventId)
    .maybeSingle()

  if (participantError) {
    console.error('Event video post participant lookup failed:', participantError)
    return { response: NextResponse.json({ error: 'Could not verify your event session.' }, { status: 500 }) }
  }
  if (!participant || !participant.is_active) {
    return { response: NextResponse.json({ error: 'You are not a participant in this event.' }, { status: 403 }) }
  }

  const { data: event, error: eventError } = await adminClient
    .from('events')
    .select('id, status, ends_at, starts_at, duration_hours, created_at')
    .eq('id', eventId)
    .maybeSingle()

  if (eventError) {
    console.error('Event video post event lookup failed:', eventError)
    return { response: NextResponse.json({ error: 'Could not verify this event.' }, { status: 500 }) }
  }
  if (!event || event.status !== 'live') {
    return { response: NextResponse.json({ error: 'Video posts are only available during a live event.' }, { status: 403 }) }
  }

  const eventStart = event.starts_at ?? event.created_at
  const eventExpiresAt = event.ends_at
    ? new Date(event.ends_at).getTime()
    : new Date(eventStart).getTime() + event.duration_hours * 60 * 60 * 1000
  if (eventExpiresAt <= Date.now()) {
    return { response: NextResponse.json({ error: 'This event has ended.' }, { status: 403 }) }
  }

  return { adminClient, participant: participant as EventParticipant, eventExpiresAt }
}

async function getFeatureAccess(
  adminClient: ReturnType<typeof createAdminClient>,
  participant: Pick<EventParticipant, 'id' | 'joined_via_qr'>,
) {
  if (participant.joined_via_qr) return { available: true, error: null }

  const { complete, error } = await getCandyInventoryProgress(adminClient, participant.id)
  if (complete === null) return { available: null, error }
  return { available: complete, error: null }
}

export async function GET(request: NextRequest, { params }: EventPostsRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticateEventParticipant(request, eventId)
    if ('response' in auth) return auth.response

    const postType = request.nextUrl.searchParams.get('type')
    if (postType !== 'dump' && postType !== 'shop') {
      return NextResponse.json({ error: 'Choose DUMP or SHOP.' }, { status: 400 })
    }

    const { available, error: progressError } = await getFeatureAccess(
      auth.adminClient,
      auth.participant,
    )
    if (available === null) {
      return NextResponse.json({ error: progressError }, { status: 500 })
    }
    if (!available) {
      return NextResponse.json({
        error: 'Get all five candies the same color to unlock DUMP and SHOP.',
        featuresUnlocked: false,
      }, { status: 403 })
    }

    const { data: blockedRelations, error: blockError } = await auth.adminClient
      .from('blocked_users')
      .select('blocker_id, blocked_id')
      .eq('event_id', eventId)
      .or(
        `blocker_id.eq.${auth.participant.id},blocked_id.eq.${auth.participant.id}`,
      )

    if (blockError) {
      console.error('Event video post block lookup failed:', blockError)
      return NextResponse.json({ error: 'Could not verify feed availability.' }, { status: 500 })
    }

    const hiddenIds = new Set<string>()
    for (const relation of blockedRelations ?? []) {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)
    }

    const { data: passedRows, error: passError } = await auth.adminClient
      .from('event_video_post_passes')
      .select('post_id')
      .eq('user_id', auth.participant.id)

    if (passError) {
      console.error('Event video post pass lookup failed:', passError)
      return NextResponse.json({ error: 'Could not load passed videos.' }, { status: 500 })
    }
    const passedIds = new Set((passedRows ?? []).map((row) => row.post_id))

    const { data: postRows, error: postsError } = await auth.adminClient
      .from('event_video_posts')
      .select('id, owner_id, post_type, recording_mode, duration_seconds, storage_path, created_at')
      .eq('event_id', eventId)
      .eq('post_type', postType)
      .order('created_at', { ascending: false })
      .limit(60)

    if (postsError) {
      console.error('Event video post feed lookup failed:', postsError)
      return NextResponse.json({ error: 'Could not load this feed.' }, { status: 500 })
    }

    const visiblePosts = (postRows ?? []).filter((post) =>
      !passedIds.has(post.id) && !hiddenIds.has(post.owner_id),
    )
    const ownerIds = [...new Set(visiblePosts.map((post) => post.owner_id))]
    const { data: owners, error: ownersError } = ownerIds.length
      ? await auth.adminClient
        .from('event_users')
        .select('id, username, selfie_url')
        .eq('event_id', eventId)
        .in('id', ownerIds)
      : { data: [], error: null }

    if (ownersError) {
      console.error('Event video post owner lookup failed:', ownersError)
      return NextResponse.json({ error: 'Could not load video creators.' }, { status: 500 })
    }

    const ownersById = new Map((owners ?? []).map((owner) => [owner.id, owner]))
    const posts = []
    for (const post of visiblePosts) {
      const owner = ownersById.get(post.owner_id)
      if (!owner) {
        console.error('Event video post owner is missing:', post.owner_id)
        return NextResponse.json({ error: 'Could not load a video creator.' }, { status: 500 })
      }

      const { data: signedVideo, error: signedUrlError } = await auth.adminClient.storage
        .from(BUCKET_NAME)
        .createSignedUrl(
          post.storage_path,
          Math.max(1, Math.min(60 * 60, Math.floor((auth.eventExpiresAt - Date.now()) / 1000))),
        )

      if (signedUrlError || !signedVideo?.signedUrl) {
        console.error('Event video post link creation failed:', signedUrlError)
        return NextResponse.json({ error: 'Could not load a video in this feed.' }, { status: 500 })
      }

      posts.push({
        id: post.id,
        postType: post.post_type,
        recordingMode: post.recording_mode,
        durationSeconds: post.duration_seconds,
        createdAt: post.created_at,
        videoUrl: signedVideo.signedUrl,
        owner: {
          id: owner.id,
          username: owner.username,
          selfieUrl: owner.selfie_url,
        },
      })
    }

    return NextResponse.json({ posts, featuresUnlocked: available }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    })
  } catch (error) {
    console.error('Event video post feed request failed:', error)
    return NextResponse.json({ error: 'Could not load this feed.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: EventPostsRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticateEventParticipant(request, eventId)
    if ('response' in auth) return auth.response

    const { available, error: progressError } = await getFeatureAccess(
      auth.adminClient,
      auth.participant,
    )
    if (available === null) {
      return NextResponse.json({ error: progressError }, { status: 500 })
    }
    if (!available) {
      return NextResponse.json({
        error: 'Get all five candies the same color to unlock DUMP and SHOP.',
        featuresUnlocked: false,
      }, { status: 403 })
    }

    const contentLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_VIDEO_BYTES + 1024 * 1024) {
      return NextResponse.json({ error: 'Video is too large. Maximum size is 2 MB.' }, { status: 413 })
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json({ error: 'Invalid video upload.' }, { status: 400 })
    }
    const file = formData.get('file')
    const postType = formData.get('postType')
    const recordingMode = formData.get('recordingMode')
    const durationSeconds = Number(formData.get('durationSeconds'))

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'A recorded video is required.' }, { status: 400 })
    }
    if (file.size > MAX_VIDEO_BYTES) {
      return NextResponse.json({ error: 'Video is too large. Maximum size is 2 MB.' }, { status: 413 })
    }
    if (postType !== 'dump' && postType !== 'shop') {
      return NextResponse.json({ error: 'Choose DUMP or SHOP.' }, { status: 400 })
    }
    if (
      (recordingMode !== 'selfie' && recordingMode !== 'back')
      || (postType === 'shop' && (recordingMode !== 'back' || durationSeconds !== 9))
      || (postType === 'dump' && (
        (recordingMode === 'selfie' && durationSeconds !== 3)
        || (recordingMode === 'back' && durationSeconds !== 9)
      ))
    ) {
      return NextResponse.json({ error: 'This recording option is not available for that feed.' }, { status: 400 })
    }

    const contentType = file.type.toLowerCase()
    const normalizedContentType = contentType.startsWith('video/webm')
      ? 'video/webm'
      : contentType.startsWith('video/mp4')
        ? 'video/mp4'
        : null
    if (!normalizedContentType) {
      return NextResponse.json({ error: 'Use a WebM or MP4 video.' }, { status: 415 })
    }

    const id = randomUUID()
    const extension = normalizedContentType === 'video/mp4' ? 'mp4' : 'webm'
    const storagePath = `${eventId}/${auth.participant.id}/${id}.${extension}`
    const { error: uploadError } = await auth.adminClient.storage
      .from(BUCKET_NAME)
      .upload(storagePath, Buffer.from(await file.arrayBuffer()), {
        contentType: normalizedContentType,
        upsert: false,
      })

    if (uploadError) {
      console.error('Event video post upload failed:', uploadError)
      return NextResponse.json({ error: 'Could not save your video.' }, { status: 500 })
    }

    const { error: insertError } = await auth.adminClient.from('event_video_posts').insert({
      id,
      event_id: eventId,
      owner_id: auth.participant.id,
      post_type: postType,
      recording_mode: recordingMode,
      duration_seconds: durationSeconds,
      storage_path: storagePath,
    })

    if (insertError) {
      const { error: cleanupError } = await auth.adminClient.storage.from(BUCKET_NAME).remove([storagePath])
      if (cleanupError) console.error('Failed to clean up an unlisted event video:', cleanupError)
      console.error('Event video post record creation failed:', insertError)
      return NextResponse.json({ error: 'Could not publish your video.' }, { status: 500 })
    }

    return NextResponse.json({ id, postType, featuresUnlocked: true }, { status: 201 })
  } catch (error) {
    console.error('Event video post creation failed:', error)
    return NextResponse.json({ error: 'Could not publish your video.' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: EventPostsRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticateEventParticipant(request, eventId)
    if ('response' in auth) return auth.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || !('postId' in body) || typeof body.postId !== 'string' || !UUID_PATTERN.test(body.postId)) {
      return NextResponse.json({ error: 'Choose a video to pass.' }, { status: 400 })
    }

    const { data: post, error: postError } = await auth.adminClient
      .from('event_video_posts')
      .select('id, owner_id')
      .eq('id', body.postId)
      .eq('event_id', eventId)
      .maybeSingle()

    if (postError) {
      console.error('Event video pass target lookup failed:', postError)
      return NextResponse.json({ error: 'Could not pass this video.' }, { status: 500 })
    }
    if (!post || post.owner_id === auth.participant.id) {
      return NextResponse.json({ error: 'This video cannot be passed.' }, { status: 404 })
    }

    const { error: passError } = await auth.adminClient
      .from('event_video_post_passes')
      .upsert(
        { post_id: post.id, user_id: auth.participant.id },
        { onConflict: 'post_id,user_id', ignoreDuplicates: true },
      )

    if (passError) {
      console.error('Event video pass failed:', passError)
      return NextResponse.json({ error: 'Could not pass this video.' }, { status: 500 })
    }

    return NextResponse.json({ passed: true })
  } catch (error) {
    console.error('Event video pass request failed:', error)
    return NextResponse.json({ error: 'Could not pass this video.' }, { status: 500 })
  }
}
