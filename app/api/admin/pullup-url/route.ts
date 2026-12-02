import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStageSchedule, STAGE_WINDOW_MS } from '@/lib/utils/stage-schedule'

export const dynamic = 'force-dynamic'

const SCHEDULED_LINK_KEY = 'pullup_url'
const INSTANT_LINK_KEY = 'instant_link'

type InstantLink = {
  url: string
  activatedAt: number
}

function isValidRedirectUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false

  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function verifyAdminPassword(password: unknown): boolean {
  const expectedPassword = process.env.ADMIN_PAGE_PASSWORD
  return Boolean(expectedPassword && typeof password === 'string' && password === expectedPassword)
}

function parseInstantLink(value: string | undefined): InstantLink | null {
  if (!value) return null

  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return null
    const { url, activatedAt } = parsed as { url?: unknown; activatedAt?: unknown }
    if (
      !isValidRedirectUrl(url) ||
      typeof activatedAt !== 'number' ||
      !Number.isFinite(activatedAt)
    ) {
      return null
    }

    return { url, activatedAt }
  } catch {
    return null
  }
}

async function loadLinkSettings() {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('app_settings')
    .select('setting_key, setting_value')
    .in('setting_key', [SCHEDULED_LINK_KEY, INSTANT_LINK_KEY])

  if (error) throw error

  return new Map((data ?? []).map(({ setting_key, setting_value }) => [setting_key, setting_value]))
}

export async function GET() {
  try {
    const settings = await loadLinkSettings()
    const now = new Date()
    const nowMs = now.getTime()
    const scheduledUrl = settings.get(SCHEDULED_LINK_KEY)
    const validScheduledUrl = isValidRedirectUrl(scheduledUrl) ? scheduledUrl : ''
    const instantLink = parseInstantLink(settings.get(INSTANT_LINK_KEY))
    const schedule = getStageSchedule(now)
    const instantExpiresAt = instantLink ? instantLink.activatedAt + STAGE_WINDOW_MS : null
    const instantIsActive = Boolean(
      instantLink &&
      instantExpiresAt !== null &&
      instantLink.activatedAt <= nowMs &&
      nowMs < instantExpiresAt,
    )
    const scheduledIsActive = Boolean(validScheduledUrl && schedule.activeStartAt !== null)
    const url = instantIsActive
      ? instantLink?.url ?? ''
      : scheduledIsActive
        ? validScheduledUrl
        : ''
    const activeUntil = instantIsActive
      ? instantExpiresAt
      : scheduledIsActive
        ? schedule.activeEndAt
        : null
    const nextTransitionAt = instantIsActive && instantExpiresAt !== null
      ? Math.min(schedule.nextTransitionAt, instantExpiresAt)
      : schedule.nextTransitionAt

    return NextResponse.json(
      {
        url,
        activeUntil: activeUntil === null ? null : new Date(activeUntil).toISOString(),
        nextActivationAt: new Date(schedule.nextStartAt).toISOString(),
        nextTransitionAt: new Date(nextTransitionAt).toISOString(),
        source: instantIsActive ? 'instant' : scheduledIsActive ? 'scheduled' : null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('Could not load stage link status:', error)
    return NextResponse.json({ error: 'Could not load stage link status.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body: unknown = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    }

    const { action, password, url } = body as {
      action?: unknown
      password?: unknown
      url?: unknown
    }

    if (!process.env.ADMIN_PAGE_PASSWORD) {
      return NextResponse.json({ error: 'Admin page password is not configured on the server.' }, { status: 503 })
    }
    if (!verifyAdminPassword(password)) {
      return NextResponse.json({ error: 'Incorrect admin password.' }, { status: 401 })
    }
    if (action === 'verify') {
      const settings = await loadLinkSettings()
      return NextResponse.json({
        verified: true,
        scheduledUrl: settings.get(SCHEDULED_LINK_KEY) ?? '',
        instantUrl: parseInstantLink(settings.get(INSTANT_LINK_KEY))?.url ?? '',
      })
    }

    const supabase = createAdminClient()
    if (action === 'save') {
      if (!isValidRedirectUrl(url)) {
        return NextResponse.json({ error: 'Enter a valid HTTP or HTTPS URL.' }, { status: 400 })
      }

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          setting_key: SCHEDULED_LINK_KEY,
          setting_value: url,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'setting_key' })

      if (error) {
        console.error('Could not save the redirect URL:', error)
        return NextResponse.json({ error: 'Could not save the redirect URL.' }, { status: 500 })
      }

      return NextResponse.json({ url })
    }

    if (action === 'activate') {
      if (!isValidRedirectUrl(url)) {
        return NextResponse.json({ error: 'Enter a valid HTTP or HTTPS URL.' }, { status: 400 })
      }

      const activatedAt = Date.now()
      const { error } = await supabase
        .from('app_settings')
        .upsert({
          setting_key: INSTANT_LINK_KEY,
          setting_value: JSON.stringify({ url, activatedAt }),
          updated_at: new Date(activatedAt).toISOString(),
        }, { onConflict: 'setting_key' })

      if (error) {
        console.error('Could not activate the instant link:', error)
        return NextResponse.json({ error: 'Could not activate the instant link.' }, { status: 500 })
      }

      return NextResponse.json({
        url,
        activatedAt: new Date(activatedAt).toISOString(),
        activeUntil: new Date(activatedAt + STAGE_WINDOW_MS).toISOString(),
      })
    }

    if (action === 'delete') {
      const { error } = await supabase
        .from('app_settings')
        .delete()
        .eq('setting_key', SCHEDULED_LINK_KEY)
      if (error) {
        console.error('Could not remove the redirect URL:', error)
        return NextResponse.json({ error: 'Could not remove the scheduled URL.' }, { status: 500 })
      }

      return NextResponse.json({ url: '' })
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 })
  } catch (error) {
    console.error('Stage link settings request failed:', error)
    return NextResponse.json({ error: 'Could not update stage link settings.' }, { status: 500 })
  }
}
