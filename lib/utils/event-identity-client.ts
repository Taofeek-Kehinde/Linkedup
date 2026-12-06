import type { EventUser } from '@/lib/types'

export class EventIdentityRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message)
    this.name = 'EventIdentityRequestError'
  }
}

export async function requestEventIdentity(
  action: 'join' | 'rejoin' | 'session',
  body: Record<string, unknown>,
): Promise<EventUser> {
  const response = await fetch(`/api/events/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  })

  let payload: { user?: EventUser; error?: string }
  try {
    payload = await response.json() as { user?: EventUser; error?: string }
  } catch {
    throw new EventIdentityRequestError('The server returned an invalid response.', response.status)
  }

  if (!response.ok || !payload.user) {
    throw new EventIdentityRequestError(
      payload.error || 'Could not verify your event profile.',
      response.status,
    )
  }

  return payload.user
}
