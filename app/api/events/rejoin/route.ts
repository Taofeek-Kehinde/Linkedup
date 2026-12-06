import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPrivateEventUser, hashVibeKey, matchesVibeKey, normalizeVibeKey } from '@/lib/server/event-identity'

export const dynamic = 'force-dynamic'

const VIBE_KEY_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6,10}$/

type RejoinRequest = {
  eventCode?: unknown
  username?: unknown
  vibeKey?: unknown
  joinedViaQr?: unknown
}

function responseWithNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: NextRequest) {
  let body: RejoinRequest
  try {
    body = await request.json() as RejoinRequest
  } catch {
    return responseWithNoStore({ error: 'Invalid rejoin request.' }, 400)
  }

  const eventCode = typeof body.eventCode === 'string' ? body.eventCode.trim().toUpperCase() : ''
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const vibeKey = typeof body.vibeKey === 'string' ? normalizeVibeKey(body.vibeKey) : ''
  const joinedViaQr = body.joinedViaQr === true

  if (
    !eventCode
    || eventCode.length > 20
    || (body.username !== undefined && typeof body.username !== 'string')
    || username.length > 40
    || !VIBE_KEY_PATTERN.test(vibeKey)
  ) {
    return responseWithNoStore({
      error: 'Enter the event code and Vibe Key exactly as they were saved.',
    }, 400)
  }

  try {
    const adminClient = createAdminClient()
    const { data: event, error: eventError } = await adminClient
      .from('events')
      .select('id, status')
      .eq('event_code', eventCode)
      .maybeSingle()

    if (eventError) {
      console.error('Could not look up event for rejoin:', eventError)
      return responseWithNoStore({ error: 'Could not check this event. Please try again.' }, 503)
    }
    if (!event || event.status !== 'live') {
      return responseWithNoStore({ error: 'This event code is not currently active.' }, 404)
    }

    const forwardedFor = request.headers.get('x-forwarded-for')
    const clientIp = request.headers.get('x-real-ip')?.trim()
      || forwardedFor?.split(',')[0]?.trim()
      || 'unknown'
    const ipHash = createHash('sha256').update(clientIp).digest('hex')
    const { data: allowed, error: rateLimitError } = await adminClient
      .rpc('register_event_rejoin_attempt', {
        target_event_id: event.id,
        target_ip_hash: ipHash,
      })

    if (rateLimitError) {
      console.error('Could not check event rejoin rate limit:', rateLimitError)
      return responseWithNoStore({
        error: rateLimitError.code === 'PGRST202'
          ? 'Profile recovery is being set up. Please try again shortly.'
          : 'Could not verify your profile right now. Please try again.',
      }, 503)
    }
    if (!allowed) {
      return responseWithNoStore({
        error: 'Too many rejoin attempts. Wait a few minutes, then try again.',
      }, 429)
    }

    const { data: credentials, error: credentialsError } = await adminClient
      .from('event_user_credentials')
      .select('event_user_id, vibe_key_hash')
      .eq('event_id', event.id)
      .eq('vibe_key_hash', hashVibeKey(vibeKey))
      .limit(username ? 100 : 2)

    let matchingUserIds: string[]
    if (credentialsError?.code === 'PGRST205') {
      console.warn('Private event credentials table is not available yet; checking legacy profile fields.')
      let legacyQuery = adminClient
        .from('event_users')
        .select('id, vibe_key')
        .eq('event_id', event.id)
        .eq('is_active', true)
        .ilike('vibe_key', vibeKey)
      if (username) legacyQuery = legacyQuery.eq('username', username)
      const { data: legacyUsers, error: legacyError } = await legacyQuery.limit(username ? 100 : 2)
      if (legacyError) {
        console.error('Could not load legacy event recovery key:', legacyError)
        return responseWithNoStore({ error: 'Could not verify your Vibe Key. Please try again.' }, 503)
      }
      matchingUserIds = (legacyUsers ?? [])
        .filter((user) => matchesVibeKey(user.vibe_key, vibeKey))
        .map((user) => user.id)
    } else if (credentialsError) {
      console.error('Could not load private event recovery key:', credentialsError)
      return responseWithNoStore({ error: 'Could not verify your Vibe Key. Please try again.' }, 503)
    } else {
      matchingUserIds = (credentials ?? []).map((credential) => credential.event_user_id)
    }

    if (matchingUserIds.length === 0) {
      return responseWithNoStore({
        error: "We couldn't find a profile for that event code and Vibe Key. Check both and try again.",
      }, 401)
    }

    let matchingUsersQuery = adminClient
      .from('event_users')
      .select('id')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .in('id', matchingUserIds)
    if (username) matchingUsersQuery = matchingUsersQuery.eq('username', username)
    const { data: matchingUsers, error: matchingUsersError } = await matchingUsersQuery.limit(2)

    if (matchingUsersError) {
      console.error('Could not load matching event profiles:', matchingUsersError)
      return responseWithNoStore({ error: 'Could not check your profile. Please try again.' }, 503)
    }
    if (!matchingUsers?.length) {
      return responseWithNoStore({
        error: "We couldn't find a profile for that event code and Vibe Key. Check both and try again.",
      }, 401)
    }
    if (matchingUsers.length > 1) {
      return responseWithNoStore({
        error: 'This Vibe Key matches multiple profiles. Enter the username to identify yours.',
      }, 409)
    }
    const eventUser = matchingUsers[0]

    if (joinedViaQr) {
      const { error: vipError } = await adminClient
        .from('event_users')
        .update({ joined_via_qr: true, is_vip: true })
        .eq('id', eventUser.id)

      if (vipError) {
        console.error('Could not apply QR rejoin status:', vipError)
        return responseWithNoStore({ error: 'Could not apply the event QR status. Please try again.' }, 503)
      }
    }

    const { user, error: identityError } = await getPrivateEventUser(adminClient, event.id, eventUser.id)
    if (identityError || !user) {
      console.error('Could not load private event profile:', identityError)
      return responseWithNoStore({ error: 'Could not load your profile. Please try again.' }, 503)
    }

    return responseWithNoStore({ user: { ...user, vibe_key: vibeKey } })
  } catch (error) {
    console.error('Event rejoin request failed:', error)
    return responseWithNoStore({ error: 'Could not rejoin this event right now. Please try again.' }, 500)
  }
}
