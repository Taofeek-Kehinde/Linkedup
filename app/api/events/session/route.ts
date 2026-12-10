import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { getPrivateEventUser } from '@/lib/server/event-identity'

export const dynamic = 'force-dynamic'

type SessionAction = 'session' | 'auth' | 'vip' | 'deactivate' | 'link-auth' | 'upgrade'

type SessionRequest = {
  action?: unknown
  eventId?: unknown
  eventUserId?: unknown
  sessionToken?: unknown
  joinedViaQr?: unknown
}

function responseWithNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function getSignedInUser() {
  const authClient = await createServerClient()
  const { data: { user }, error } = await authClient.auth.getUser()
  if (error && error.name !== 'AuthSessionMissingError') {
    return { user: null, error }
  }
  return { user, error: null }
}

export async function POST(request: NextRequest) {
  let body: SessionRequest
  try {
    body = await request.json() as SessionRequest
  } catch {
    return responseWithNoStore({ error: 'Invalid session request.' }, 400)
  }

  const action = body.action as SessionAction
  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''

  if (!['session', 'auth', 'vip', 'deactivate', 'link-auth', 'upgrade'].includes(action)) {
    return responseWithNoStore({ error: 'Unsupported event session request.' }, 400)
  }
  if (!eventId) {
    return responseWithNoStore({ error: 'The event could not be identified.' }, 400)
  }

  try {
    const adminClient = createAdminClient()

    if (action === 'auth') {
      const { user: authUser, error: authError } = await getSignedInUser()
      if (authError) {
        console.error('Could not verify the signed-in account:', authError)
        return responseWithNoStore({ error: 'Could not verify your account.' }, 503)
      }
      if (!authUser) {
        return responseWithNoStore({ error: 'No signed-in account was found.' }, 401)
      }

      const { data: eventUser, error: userError } = await adminClient
        .from('event_users')
        .select('id')
        .eq('event_id', eventId)
        .eq('auth_user_id', authUser.id)
        .eq('is_active', true)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()

      if (userError) {
        console.error('Could not look up the signed-in event profile:', userError)
        return responseWithNoStore({ error: 'Could not look up your event profile.' }, 503)
      }
      if (!eventUser) {
        return responseWithNoStore({ error: 'No profile is linked to this account for this event.' }, 404)
      }

      const { user, error } = await getPrivateEventUser(adminClient, eventId, eventUser.id)
      if (error || !user) {
        console.error('Could not load credentials for the signed-in event profile:', error)
        return responseWithNoStore({ error: 'Could not load your event profile.' }, 503)
      }
      return responseWithNoStore({ user })
    }

    if (!eventUserId || !sessionToken || sessionToken.length > 256) {
      return responseWithNoStore({ error: 'Your saved event session is incomplete.' }, 401)
    }

    const { data: credentials, error: credentialsError } = await adminClient
      .from('event_user_credentials')
      .select('event_user_id')
      .eq('event_id', eventId)
      .eq('event_user_id', eventUserId)
      .eq('session_token', sessionToken)
      .maybeSingle()

    let hasValidSession = Boolean(credentials)
    if (credentialsError?.code === 'PGRST205') {
      console.warn('Private event credentials table is not available yet; checking legacy session fields.')
      const { data: legacyUser, error: legacyError } = await adminClient
        .from('event_users')
        .select('id')
        .eq('event_id', eventId)
        .eq('id', eventUserId)
        .eq('session_token', sessionToken)
        .maybeSingle()
      if (legacyError) {
        console.error('Could not verify legacy event session:', legacyError)
        return responseWithNoStore({ error: 'Could not verify your saved session.' }, 503)
      }
      hasValidSession = Boolean(legacyUser)
    } else if (credentialsError) {
      console.error('Could not verify private event session:', credentialsError)
      return responseWithNoStore({ error: 'Could not verify your saved session.' }, 503)
    }
    if (!hasValidSession) {
      return responseWithNoStore({ error: 'Your saved event session is no longer valid.' }, 401)
    }

    const { user: activeUser, error: activeUserError } = await getPrivateEventUser(
      adminClient,
      eventId,
      eventUserId,
    )
    if (activeUserError) {
      console.error('Could not load saved event session:', activeUserError)
      return responseWithNoStore({ error: 'Could not load your saved event profile.' }, 503)
    }
    if (!activeUser) {
      return responseWithNoStore({ error: 'This event profile is no longer active.' }, 404)
    }

    if (action === 'vip') {
      if (body.joinedViaQr !== true) {
        return responseWithNoStore({ error: 'The QR join status could not be confirmed.' }, 400)
      }
      const { error: updateError } = await adminClient
        .from('event_users')
        .update({ joined_via_qr: true, is_vip: true })
        .eq('id', eventUserId)

      if (updateError) {
        console.error('Could not apply QR event status:', updateError)
        return responseWithNoStore({ error: 'Could not apply the QR join status.' }, 503)
      }
      activeUser.is_vip = true
      activeUser.joined_via_qr = true
    }

    if (action === 'deactivate') {
      const { error: updateError } = await adminClient
        .from('event_users')
        .update({ is_active: false })
        .eq('id', eventUserId)

      if (updateError) {
        console.error('Could not archive event profile:', updateError)
        return responseWithNoStore({ error: 'Could not switch event profiles.' }, 503)
      }
      return responseWithNoStore({ user: activeUser, success: true })
    }

    if (action === 'upgrade') {
      const { error: updateError } = await adminClient
        .from('event_users')
        .update({ is_upgraded: true })
        .eq('id', eventUserId)

      if (updateError) {
        console.error('Could not upgrade event profile:', updateError)
        return responseWithNoStore({ error: 'Could not upgrade your event profile.' }, 503)
      }
    }

    if (action === 'link-auth') {
      const { user: authUser, error: authError } = await getSignedInUser()
      if (authError) {
        console.error('Could not verify account before linking event profile:', authError)
        return responseWithNoStore({ error: 'Could not verify your account.' }, 503)
      }
      if (!authUser) {
        return responseWithNoStore({ error: 'Sign in before linking this event profile.' }, 401)
      }

      const { data: existingUser, error: existingUserError } = await adminClient
        .from('event_users')
        .select('id')
        .eq('event_id', eventId)
        .eq('auth_user_id', authUser.id)
        .eq('is_active', true)
        .neq('id', eventUserId)
        .limit(1)
        .maybeSingle()

      if (existingUserError) {
        console.error('Could not check for another linked event profile:', existingUserError)
        return responseWithNoStore({ error: 'Could not check your existing event profile.' }, 503)
      }
      if (existingUser) {
        return responseWithNoStore({ error: 'This account already has an active profile in this event.' }, 409)
      }

      const { error: updateError } = await adminClient
        .from('event_users')
        .update({ auth_user_id: authUser.id, is_upgraded: true })
        .eq('id', eventUserId)

      if (updateError) {
        if (updateError.code === '23505') {
          return responseWithNoStore({ error: 'This account already has an active profile in this event.' }, 409)
        }
        console.error('Could not link account to event profile:', updateError)
        return responseWithNoStore({ error: 'Could not link your account to this event profile.' }, 503)
      }
    }

    const { user, error } = await getPrivateEventUser(adminClient, eventId, eventUserId)
    if (error || !user) {
      console.error('Could not reload event profile after session update:', error)
      return responseWithNoStore({ error: 'Could not load your updated event profile.' }, 503)
    }

    return responseWithNoStore({ user })
  } catch (error) {
    console.error('Event session request failed:', error)
    return responseWithNoStore({ error: 'Could not verify your event session.' }, 500)
  }
}
