import { createHash, timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

export function normalizeVibeKey(value: string): string {
  return value.trim().toUpperCase()
}

export function matchesVibeKey(storedValue: string, submittedValue: string): boolean {
  const stored = Buffer.from(normalizeVibeKey(storedValue))
  const submitted = Buffer.from(normalizeVibeKey(submittedValue))
  return stored.length === submitted.length && timingSafeEqual(stored, submitted)
}

export function hashVibeKey(value: string): string {
  return createHash('sha256').update(normalizeVibeKey(value)).digest('hex')
}

export function matchesVibeKeyHash(storedHash: string, submittedValue: string): boolean {
  const stored = Buffer.from(storedHash, 'hex')
  const submitted = Buffer.from(hashVibeKey(submittedValue), 'hex')
  return stored.length === submitted.length && timingSafeEqual(stored, submitted)
}

export async function getPrivateEventUser(
  adminClient: ReturnType<typeof createAdminClient>,
  eventId: string,
  eventUserId: string,
) {
  const [{ data: user, error: userError }, { data: credentials, error: credentialsError }] = await Promise.all([
    adminClient
      .from('event_users')
      .select('*')
      .eq('event_id', eventId)
      .eq('id', eventUserId)
      .eq('is_active', true)
      .maybeSingle(),
    adminClient
      .from('event_user_credentials')
      .select('session_token')
      .eq('event_id', eventId)
      .eq('event_user_id', eventUserId)
      .maybeSingle(),
  ])

  if (userError) return { user: null, error: userError }
  if (credentialsError?.code === 'PGRST205') {
    console.warn('Private event credentials table is not available yet; using the legacy profile fields.')
    return { user, error: null }
  }
  if (credentialsError) return { user: null, error: credentialsError }
  if (!user || !credentials) return { user: null, error: null }

  return {
    user: {
      ...user,
      vibe_key: '',
      session_token: credentials.session_token,
    },
    error: null,
  }
}
