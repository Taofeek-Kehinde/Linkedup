'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent } from '@/components/ui/card'
import { Eye, EyeOff, ExternalLink, Lock, MapPin, RefreshCw, Save, Trash2, Zap } from 'lucide-react'

type ManagedEvent = {
  id: string
  event_code: string
  show_name: string
  location: string | null
  locations: string[] | null
  status: string | null
  hidden_from_public: boolean
  starts_at: string | null
  ends_at: string | null
  duration_hours: number | null
  created_at: string
}

function getEventExpiry(event: ManagedEvent): number {
  if (event.ends_at) return new Date(event.ends_at).getTime()
  const start = event.starts_at
    ? new Date(event.starts_at).getTime()
    : new Date(event.created_at).getTime()
  return start + (event.duration_hours || 15) * 60 * 60 * 1000
}

export default function AdminPage() {
  const [isUnlocked, setIsUnlocked] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState(false)

  const [url, setUrl] = useState('')
  const [savedUrl, setSavedUrl] = useState('')
  const [instantUrl, setInstantUrl] = useState('')
  const [isSaved, setIsSaved] = useState(false)
  const [isActivating, setIsActivating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [managedEvents, setManagedEvents] = useState<ManagedEvent[]>([])
  const [isLoadingEvents, setIsLoadingEvents] = useState(false)
  const [isUpdatingEventId, setIsUpdatingEventId] = useState<string | null>(null)
  const [eventError, setEventError] = useState<string | null>(null)
  const [eventNotice, setEventNotice] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(Date.now())

  useEffect(() => {
    const interval = window.setInterval(() => setCurrentTime(Date.now()), 15_000)
    return () => window.clearInterval(interval)
  }, [])

  async function loadManagedEvents(adminPassword: string) {
    setIsLoadingEvents(true)
    setEventError(null)
    try {
      const response = await fetch('/api/admin/events/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list', password: adminPassword }),
      })
      const result = await response.json() as {
        events?: ManagedEvent[]
        error?: string
        details?: string
      }
      if (!response.ok || !result.events) {
        throw new Error(result.details || result.error || 'Could not load events.')
      }
      setManagedEvents(result.events)
    } catch (loadError) {
      setEventError(loadError instanceof Error ? loadError.message : 'Could not load events.')
    } finally {
      setIsLoadingEvents(false)
    }
  }

  async function handleUnlock() {
    setError(null)
    try {
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', password }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not verify admin password.')
      setUrl(result.scheduledUrl || '')
      setSavedUrl(result.scheduledUrl || '')
      setInstantUrl(result.instantUrl || '')
      setIsUnlocked(true)
      setPasswordError(false)
      await loadManagedEvents(password)
    } catch (unlockError) {
      setPasswordError(true)
      setError(unlockError instanceof Error ? unlockError.message : 'Could not verify admin password.')
    }
  }

  async function handleToggleEventVisibility(event: ManagedEvent) {
    const hidden = !event.hidden_from_public
    const actionMessage = hidden
      ? `Hide "${event.show_name}" from the public Live Events page? The event will not be deleted or ended, and current attendees can continue.`
      : `Show "${event.show_name}" on the public Live Events page again?`
    if (!window.confirm(actionMessage)) return

    setIsUpdatingEventId(event.id)
    setEventError(null)
    setEventNotice(null)
    try {
      const response = await fetch('/api/admin/events/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set-visibility',
          password,
          eventId: event.id,
          hidden,
        }),
      })
      const result = await response.json() as {
        event?: { id: string; hidden_from_public: boolean }
        error?: string
        details?: string
      }
      if (!response.ok || !result.event) {
        throw new Error(result.details || result.error || 'Could not update event visibility.')
      }

      const hiddenFromPublic = result.event.hidden_from_public
      setManagedEvents((current) => current.map((item) => (
        item.id === event.id
          ? { ...item, hidden_from_public: hiddenFromPublic }
          : item
      )))
      setEventNotice(hidden
        ? `"${event.show_name}" is hidden from the public Live Events page.`
        : `"${event.show_name}" is visible on the public Live Events page again.`)
    } catch (updateError) {
      setEventError(updateError instanceof Error ? updateError.message : 'Could not update event visibility.')
    } finally {
      setIsUpdatingEventId(null)
    }
  }

  function normalizeUrl(value: string) {
    const candidate = value.trim()
    const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`
    const parsed = new URL(withProtocol)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Please enter a valid HTTP or HTTPS URL.')
    }
    return parsed.href
  }

  async function handleSave() {
    try {
      const finalUrl = normalizeUrl(url)
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', password, url: finalUrl }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save URL.')
      setSavedUrl(result.url)
      setUrl(result.url)
      setIsSaved(true)
      setError(null)
      setNotice('Scheduled link saved. It will only be available Saturday from 7:00 to 8:00 PM Africa/Lagos.')
      window.setTimeout(() => setIsSaved(false), 2000)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save URL.')
    }
  }

  async function handleReset() {
    try {
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', password }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not clear URL.')
      setUrl('')
      setSavedUrl('')
      setError(null)
      setNotice('Scheduled link cleared.')
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Could not clear URL.')
    }
  }

  async function handleActivateNow() {
    setIsActivating(true)
    try {
      const finalUrl = normalizeUrl(instantUrl)
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activate', password, url: finalUrl }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not activate link.')
      setInstantUrl(result.url)
      setError(null)
      setNotice('Link activated now. It will stay available for one hour.')
    } catch (activationError) {
      setError(activationError instanceof Error ? activationError.message : 'Could not activate link.')
    } finally {
      setIsActivating(false)
    }
  }

  const activeEvents = managedEvents.filter((event) => getEventExpiry(event) > currentTime)

  // Lock screen
  if (!isUnlocked) {
    return (
      <main className="min-h-dvh flex items-center justify-center p-4 bg-black">
        <div className="w-full max-w-sm space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <div className="w-14 h-14 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center">
                <Lock className="h-6 w-6 text-zinc-400" />
              </div>
            </div>
            <h1 className="text-xl font-bold text-white">Admin Access</h1>
            <p className="text-sm text-zinc-400">Enter password to continue</p>
          </div>

          <Card className="bg-zinc-900 border-zinc-800">
            <CardContent className="p-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin-password" className="text-zinc-300">Password</Label>
                <Input
                  id="admin-password"
                  type="password"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setPasswordError(false)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && handleUnlock()}
                  className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
                  autoFocus
                />
                {passwordError && (
                  <p className="text-sm text-red-400">{error || 'Wrong password'}</p>
                )}
              </div>
              <Button onClick={handleUnlock} className="w-full bg-white text-black hover:bg-zinc-200">
                Unlock
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    )
  }

  // URL settings form
  return (
    <main className="min-h-dvh p-4 pb-24 bg-black">
      <div className={`${isUnlocked ? 'max-w-3xl' : 'max-w-md'} mx-auto space-y-6`}>
        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-white">Manage active event visibility</h2>
                <p className="text-sm text-zinc-400">
                  Hide an active event and its QR code from the public Live Events page without removing current attendees.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0 border-zinc-700 text-zinc-200"
                onClick={() => loadManagedEvents(password)}
                disabled={isLoadingEvents || Boolean(isUpdatingEventId)}
                aria-label="Refresh events"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingEvents ? 'animate-spin' : ''}`} />
              </Button>
            </div>

            {eventError && (
              <p className="rounded-md bg-red-400/10 p-3 text-sm text-red-300" role="alert">{eventError}</p>
            )}
            {eventNotice && (
              <p className="rounded-md bg-emerald-400/10 p-3 text-sm text-emerald-300" role="status">{eventNotice}</p>
            )}

            {isLoadingEvents ? (
              <p className="text-sm text-zinc-400">Loading events...</p>
            ) : activeEvents.length === 0 ? (
              <p className="text-sm text-zinc-400">No active events found.</p>
            ) : (
              <div className="max-h-[60vh] space-y-3 overflow-y-auto overscroll-contain pr-2">
                {activeEvents.map((event) => {
                  const eventLocations = event.locations?.length
                    ? event.locations
                    : [event.location || 'Location coming soon']

                  return (
                    <div
                      key={event.id}
                      className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold text-white">{event.show_name}</p>
                        <p className="font-mono text-xs text-zinc-500">{event.event_code}</p>
                        {eventLocations.map((location, index) => (
                          <p key={`${location}-${index}`} className="flex items-start gap-1.5 text-sm text-zinc-400">
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{location}</span>
                          </p>
                        ))}
                        <div className="flex flex-wrap gap-2 pt-1 text-xs">
                          <span className="rounded-full bg-zinc-800 px-2 py-1 text-zinc-300">
                            {(event.status || 'unknown').toUpperCase()}
                          </span>
                          {event.hidden_from_public && (
                            <span className="rounded-full bg-amber-400/10 px-2 py-1 text-amber-300">
                              HIDDEN FROM PUBLIC
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={event.hidden_from_public ? 'secondary' : 'outline'}
                        className="shrink-0"
                        onClick={() => handleToggleEventVisibility(event)}
                        disabled={Boolean(isUpdatingEventId)}
                      >
                        {isUpdatingEventId === event.id ? (
                          <span className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        ) : event.hidden_from_public ? (
                          <Eye className="mr-2 h-4 w-4" />
                        ) : (
                          <EyeOff className="mr-2 h-4 w-4" />
                        )}
                        {event.hidden_from_public ? 'Restore public listing' : 'Hide from public listing'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="redirect-url" className="text-zinc-300 flex items-center gap-2">
                <ExternalLink className="h-4 w-4" />
                Saturday scheduled URL
              </Label>
              <Input
                id="redirect-url"
                type="url"
                placeholder="https://example.com/saturday"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  setIsSaved(false)
                  setError(null)
                }}
                className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
                autoFocus
              />
              <p className="text-xs text-zinc-500">
                Saving does not activate this link. It becomes available every Saturday from 7:00 to 8:00 PM Africa/Lagos.
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSave} className="flex-1 bg-white text-black hover:bg-zinc-200" disabled={!url.trim()}>
                <Save className="mr-2 h-4 w-4" />
                {isSaved ? 'Saved!' : 'Save scheduled URL'}
              </Button>
              {savedUrl && (
                <Button variant="destructive" onClick={handleReset} className="flex-shrink-0" aria-label="Clear scheduled URL">
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>

            {savedUrl && (
              <div className="p-3 rounded-md bg-zinc-800 border border-zinc-700">
                <p className="text-sm text-zinc-400">
                  <span className="text-zinc-200 font-medium">Scheduled:</span>
                  <br />
                  <a href={savedUrl} target="_blank" rel="noopener noreferrer" className="text-blue-400 underline break-all">
                    {savedUrl}
                  </a>
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="instant-url" className="text-zinc-300 flex items-center gap-2">
                <Zap className="h-4 w-4" />
                Activate a link now
              </Label>
              <Input
                id="instant-url"
                type="url"
                placeholder="https://example.com/available-now"
                value={instantUrl}
                onChange={(e) => {
                  setInstantUrl(e.target.value)
                  setError(null)
                }}
                className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
              />
              <p className="text-xs text-zinc-500">
                Activating makes this link available immediately for one hour. It temporarily takes priority over the scheduled link.
              </p>
            </div>
            <Button
              onClick={handleActivateNow}
              className="w-full bg-emerald-600 text-white hover:bg-emerald-500"
              disabled={!instantUrl.trim() || isActivating}
            >
              <Zap className="mr-2 h-4 w-4" />
              {isActivating ? 'Activating...' : 'Activate now for 1 hour'}
            </Button>
          </CardContent>
        </Card>

        {error && (
          <p className="text-sm font-medium text-red-400 bg-red-400/10 p-3 rounded-md" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-sm font-medium text-emerald-300 bg-emerald-400/10 p-3 rounded-md" role="status">
            {notice}
          </p>
        )}
      </div>
    </main>
  )
}
