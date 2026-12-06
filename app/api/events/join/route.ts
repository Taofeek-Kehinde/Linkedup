import { randomBytes, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { getPrivateEventUser, hashVibeKey, normalizeVibeKey } from '@/lib/server/event-identity'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VIBE_KEY_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6,10}$/

type JoinRequest = {
  eventId?: unknown
  username?: unknown
  vibeKey?: unknown
  selfieUrl?: unknown
  location?: unknown
  joinedViaQr?: unknown
  authUserId?: unknown
}

function responseWithNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function restoreExistingAuthIdentity(
  adminClient: ReturnType<typeof createAdminClient>,
  eventId: string,
  authUserId: string,
  joinedViaQr: boolean,
) {
  const { data: existingUser, error } = await adminClient
    .from('event_users')
    .select('id')
    .eq('event_id', eventId)
    .eq('auth_user_id', authUserId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (error || !existingUser) return { user: null, error }

  if (joinedViaQr) {
    const { error: vipError } = await adminClient
      .from('event_users')
      .update({ joined_via_qr: true, is_vip: true })
      .eq('id', existingUser.id)

    if (vipError) return { user: null, error: vipError }
  }

  return getPrivateEventUser(adminClient, eventId, existingUser.id)
}

export async function POST(request: NextRequest) {
  let body: JoinRequest
  try {
    body = await request.json() as JoinRequest
  } catch {
    return responseWithNoStore({ error: 'Invalid join request.' }, 400)
  }

  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const vibeKey = typeof body.vibeKey === 'string' ? normalizeVibeKey(body.vibeKey) : ''
  const selfieUrl = typeof body.selfieUrl === 'string' ? body.selfieUrl.trim() : null
  const location = typeof body.location === 'string' ? body.location.trim() : ''
  const joinedViaQr = body.joinedViaQr === true

  if (!UUID_PATTERN.test(eventId)) {
    return responseWithNoStore({ error: 'This event could not be found.' }, 404)
  }
  if (!username || username.length > 40) {
    return responseWithNoStore({ error: 'Choose a valid username and try again.' }, 400)
  }
  if (!VIBE_KEY_PATTERN.test(vibeKey)) {
    return responseWithNoStore({ error: 'Your Vibe Key is invalid. Generate a new one and try again.' }, 400)
  }
  if (selfieUrl && (!/^https?:\/\//i.test(selfieUrl) || selfieUrl.length > 2048)) {
    return responseWithNoStore({ error: 'The selfie video URL is invalid.' }, 400)
  }
  if (location.length > 120) {
    return responseWithNoStore({ error: 'The selected location is too long.' }, 400)
  }

  try {
    const authClient = await createServerClient()
    const { data: { user: authUser }, error: authError } = await authClient.auth.getUser()
    if (authError && authError.name !== 'AuthSessionMissingError') {
      console.error('Could not verify the account for event join:', authError)
      return responseWithNoStore({ error: 'Could not verify your account. Please try again.' }, 503)
    }
    if (
      typeof body.authUserId === 'string'
      && (!authUser || authUser.id !== body.authUserId)
    ) {
      return responseWithNoStore({
        error: 'Your sign-in session expired. Sign in again before joining so your profile stays linked.',
      }, 401)
    }

    const adminClient = createAdminClient()
    const { data: event, error: eventError } = await adminClient
      .from('events')
      .select('id, status')
      .eq('id', eventId)
      .maybeSingle()

    if (eventError) {
      console.error('Could not load event for join:', eventError)
      return responseWithNoStore({ error: 'Could not check this event. Please try again.' }, 503)
    }
    if (!event || event.status !== 'live') {
      return responseWithNoStore({ error: 'This event is not currently accepting new profiles.' }, 409)
    }

    if (authUser) {
      const { user, error } = await restoreExistingAuthIdentity(
        adminClient,
        eventId,
        authUser.id,
        joinedViaQr,
      )
      if (error) {
        console.error('Could not restore the signed-in event profile:', error)
        return responseWithNoStore({ error: 'Could not load your existing event profile.' }, 503)
      }
      if (user) return responseWithNoStore({ user })
    }

    const { data: existingKey, error: keyError } = await adminClient
      .from('event_user_credentials')
      .select('event_user_id')
      .eq('event_id', eventId)
      .eq('vibe_key_hash', hashVibeKey(vibeKey))
      .limit(1)

    let vibeKeyAlreadyInUse = Boolean(existingKey?.length)
    if (keyError?.code === 'PGRST205') {
      console.warn('Private event credentials table is not available yet; checking legacy Vibe Keys.')
      const { data: legacyKey, error: legacyKeyError } = await adminClient
        .from('event_users')
        .select('id')
        .eq('event_id', eventId)
        .ilike('vibe_key', vibeKey)
        .limit(1)
      if (legacyKeyError) {
        console.error('Could not check whether the Vibe Key is already in use:', legacyKeyError)
        return responseWithNoStore({ error: 'Could not verify this Vibe Key. Please try again.' }, 503)
      }
      vibeKeyAlreadyInUse = Boolean(legacyKey?.length)
    } else if (keyError) {
      console.error('Could not check private Vibe Key availability:', keyError)
      return responseWithNoStore({ error: 'Could not verify this Vibe Key. Please try again.' }, 503)
    }

    if (vibeKeyAlreadyInUse) {
      return responseWithNoStore({
        error: 'That Vibe Key is already in use. Generate a new identity and try again.',
      }, 409)
    }

    const sessionToken = randomBytes(32).toString('base64url')
    const { data: insertedUser, error: insertError } = await adminClient
      .from('event_users')
      .insert({
        id: randomUUID(),
        event_id: eventId,
        username,
        vibe_key: vibeKey,
        selfie_url: selfieUrl,
        session_token: sessionToken,
        joined_via_qr: joinedViaQr,
        is_vip: joinedViaQr,
        is_upgraded: false,
        is_active: true,
        auth_user_id: authUser?.id ?? null,
        location: location || null,
      })
      .select('id')
      .single()

    if (insertError) {
      if (insertError.code === '23505' && authUser) {
        const { user, error: restoreError } = await restoreExistingAuthIdentity(
          adminClient,
          eventId,
          authUser.id,
          joinedViaQr,
        )
        if (!restoreError && user) return responseWithNoStore({ user })
      }

      if (insertError.code === '23505') {
        return responseWithNoStore({
          error: 'That username is already in use at this event. Generate a new username and try again.',
        }, 409)
      }

      console.error('Could not create event profile:', insertError)
      return responseWithNoStore({ error: 'Could not create your event profile. Please try again.' }, 500)
    }

    const { user, error: credentialError } = await getPrivateEventUser(adminClient, eventId, insertedUser.id)
    if (credentialError || !user) {
      console.error('Could not load new event profile credentials:', credentialError)
      return responseWithNoStore({
        error: 'Your profile was created, but its private recovery details could not be loaded. Please contact the event host before retrying.',
      }, 500)
    }

    return responseWithNoStore({ user: { ...user, vibe_key: vibeKey } })
  } catch (error) {
    console.error('Event join request failed:', error)
    return responseWithNoStore({ error: 'Could not join this event right now. Please try again.' }, 500)
  }
}
