import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdminPagePasswordValid } from '@/lib/utils/admin-page-auth'

export const dynamic = 'force-dynamic'

type EventExpiry = {
  starts_at: string | null
  ends_at: string | null
  duration_hours: number | null
  created_at: string
}

function getEventExpiry(event: EventExpiry): number {
  if (event.ends_at) return new Date(event.ends_at).getTime()
  const start = event.starts_at
    ? new Date(event.starts_at).getTime()
    : new Date(event.created_at).getTime()
  return start + (event.duration_hours || 15) * 60 * 60 * 1000
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const { action, password, eventId, hidden } = body as {
    action?: unknown
    password?: unknown
    eventId?: unknown
    hidden?: unknown
  }

  if (!process.env.ADMIN_PAGE_PASSWORD) {
    return NextResponse.json({ error: 'Admin page password is not configured on the server.' }, { status: 503 })
  }
  if (!isAdminPagePasswordValid(password)) {
    return NextResponse.json({ error: 'Incorrect admin password.' }, { status: 401 })
  }

  try {
    const supabase = createAdminClient()

    if (action === 'list') {
      const { data, error } = await supabase
        .from('events')
        .select('id, event_code, show_name, location, locations, status, hidden_from_public, starts_at, ends_at, duration_hours, created_at')
        .eq('status', 'live')
        .order('created_at', { ascending: false })

      if (error) {
        console.error('Could not load admin events:', error)
        return NextResponse.json({ error: 'Could not load events.', details: error.message }, { status: 500 })
      }

      const now = Date.now()
      const activeEvents = (data ?? []).filter((event) => getEventExpiry(event) > now)

      return NextResponse.json({ events: activeEvents }, { headers: { 'Cache-Control': 'no-store' } })
    }

    if (action === 'set-visibility') {
      if (typeof eventId !== 'string' || typeof hidden !== 'boolean') {
        return NextResponse.json({ error: 'A valid event ID and visibility value are required.' }, { status: 400 })
      }

      const { data, error } = await supabase
        .from('events')
        .update({ hidden_from_public: hidden })
        .eq('id', eventId)
        .select('id, hidden_from_public')
        .maybeSingle()

      if (error) {
        console.error('Could not update event visibility:', error)
        return NextResponse.json({ error: 'Could not update event visibility.', details: error.message }, { status: 500 })
      }
      if (!data) {
        return NextResponse.json({ error: 'Event not found.' }, { status: 404 })
      }

      return NextResponse.json({ event: data }, { headers: { 'Cache-Control': 'no-store' } })
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
  } catch (error) {
    console.error('Admin event management request failed:', error)
    return NextResponse.json({ error: 'Could not manage events.' }, { status: 500 })
  }
}
