'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Spinner } from '@/components/ui/spinner'
import Image from 'next/image'
import { ArrowRight, ArrowLeft, RefreshCw, UserCheck, MapPin, Copy, Check } from 'lucide-react'
import { getLocalSession, setLocalSession, clearLocalSession } from '@/lib/utils/session'
import { generateEventUsernameClient } from '@/lib/utils/generate-username'
import { generateVibeKey } from '@/lib/utils/generate-vibe-key'
import { EventIdentityRequestError, requestEventIdentity } from '@/lib/utils/event-identity-client'
import { SelfieCapture } from '@/components/join/selfie-capture'
import Link from 'next/link'
import type { Event, EventUser, UserSession } from '@/lib/types'

type Step = 'code' | 'identity' | 'location' | 'selfie'

function getUserSession(eventUser: EventUser): UserSession {
  return {
    eventUserId: eventUser.id,
    eventId: eventUser.event_id,
    username: eventUser.username,
    vibeKey: eventUser.vibe_key,
    sessionToken: eventUser.session_token,
    selfieUrl: eventUser.selfie_url,
    isUpgraded: eventUser.is_upgraded,
    isVip: eventUser.is_vip,
    isActive: eventUser.is_active ?? true,
  }
}

export function JoinFlow() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialCode = searchParams.get('code') || ''
  const joinedViaQr = searchParams.get('source') === 'qr'
  
  const [step, setStep] = useState<Step>('code')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  
  // Event data
  const [eventCode, setEventCode] = useState(initialCode)
  const [event, setEvent] = useState<Event | null>(null)
  
  // User data
  const [username, setUsername] = useState('')
  const [vibeKey, setVibeKey] = useState('')
  const [rejoinDetailsCopied, setRejoinDetailsCopied] = useState(false)
  const [selfieBlob, setSelfieBlob] = useState<Blob | null>(null)
  const [selectedLocation, setSelectedLocation] = useState<string>('')
  
  // Rejoin form
  const [rejoinUsername, setRejoinUsername] = useState('')
  const [rejoinVibeKey, setRejoinVibeKey] = useState('')
  const [vibeKeyAmbiguous, setVibeKeyAmbiguous] = useState(false)

  // Auto-validate code from URL and check for existing session
  useEffect(() => {
    if (initialCode) {
      // First check if there's an existing session for this event
      const existingSession = getLocalSession()
      
      if (existingSession) {
        // Validate code and check if session belongs to this event
        validateAndRejoin(initialCode, existingSession)
      } else {
        // No existing session, validate code normally
        validateCode(initialCode)
      }
    }
  }, [initialCode])

  // Check if existing session is valid for this event
  async function validateAndRejoin(code: string, existingSession: UserSession) {
    setIsLoading(true)
    setError(null)

    const supabase = createClient()
    
    // Get the event by code
    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('*')
      .eq('event_code', code.toUpperCase())
      .single()

    if (eventError || !event) {
      // Event not found, clear session and show join form
      clearLocalSession()
      setEvent(null)
      setStep('code')
      setIsLoading(false)
      return
    }

    // Check if event has ended
    if (event.status === 'ended') {
      clearLocalSession()
      setEvent(event)
      setStep('code')
      setIsLoading(false)
      return
    }

    if (event.status === 'upcoming') {
      setError('This event has not started yet.')
      setEvent(event)
      setIsLoading(false)
      return
    }

    // Check if the existing session belongs to this event
    if (existingSession.eventId === event.id) {
      // Session matches this event! Validate the session is still valid
      try {
        let eventUser = await requestEventIdentity('session', {
          action: 'session',
          eventId: event.id,
          eventUserId: existingSession.eventUserId,
          sessionToken: existingSession.sessionToken,
        })

        if (joinedViaQr) {
          eventUser = await requestEventIdentity('session', {
            action: 'vip',
            eventId: event.id,
            eventUserId: eventUser.id,
            sessionToken: existingSession.sessionToken,
            joinedViaQr: true,
          })
        }

        setLocalSession(getUserSession({ ...eventUser, vibe_key: existingSession.vibeKey }))
        setIsLoading(false)
        router.push(`/show/${event.id}`)
        return
      } catch (sessionError) {
        if (
          !(sessionError instanceof EventIdentityRequestError)
          || ![401, 404].includes(sessionError.status)
        ) {
          console.error('Could not validate your saved event identity:', sessionError)
          setError(sessionError instanceof Error ? sessionError.message : 'Could not verify your saved account.')
          setIsLoading(false)
          return
        }
      }
    }

    if (await rejoinAuthenticatedAccount(event)) return

    // Session not valid for this event, proceed to create new identity
    setEvent(event)
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    setStep('identity')
    setIsLoading(false)
  }

  async function rejoinAuthenticatedAccount(event: Event, authUserId?: string): Promise<boolean> {
    const supabase = createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && authError.name !== 'AuthSessionMissingError') {
      console.error('Could not identify the signed-in event user:', authError)
      setError('Could not verify your account. Please try again.')
      setIsLoading(false)
      return true
    }

    if (!user || (authUserId && user.id !== authUserId)) return false

    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('session', { action: 'auth', eventId: event.id })
    } catch (requestError) {
      if (requestError instanceof EventIdentityRequestError && requestError.status === 404) {
        return false
      }
      console.error('Could not find your existing event account:', requestError)
      setError(requestError instanceof Error ? requestError.message : 'Could not find your existing account.')
      setIsLoading(false)
      return true
    }

    if (joinedViaQr) {
      try {
        existingUser = await requestEventIdentity('session', {
          action: 'vip',
          eventId: event.id,
          eventUserId: existingUser.id,
          sessionToken: existingUser.session_token,
          joinedViaQr: true,
        })
      } catch (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
    }

    const savedSession = getLocalSession()
    if (savedSession?.eventUserId === existingUser.id) {
      existingUser.vibe_key = savedSession.vibeKey
    }

    setLocalSession(getUserSession(existingUser))
    setIsLoading(false)
    router.push(`/show/${event.id}`)
    return true
  }

  async function rejoinLocalEventSession(event: Event, session: UserSession): Promise<boolean> {
    if (session.eventId !== event.id) return false

    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('session', {
        action: 'session',
        eventId: event.id,
        eventUserId: session.eventUserId,
        sessionToken: session.sessionToken,
      })
    } catch (requestError) {
      if (
        requestError instanceof EventIdentityRequestError
        && [401, 404].includes(requestError.status)
      ) {
        return false
      }
      console.error('Could not restore your event identity:', requestError)
      setError(requestError instanceof Error ? requestError.message : 'Could not restore your account. Please try again.')
      setIsLoading(false)
      return true
    }

    if (joinedViaQr) {
      try {
        existingUser = await requestEventIdentity('session', {
          action: 'vip',
          eventId: event.id,
          eventUserId: existingUser.id,
          sessionToken: session.sessionToken,
          joinedViaQr: true,
        })
      } catch (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
    }

    setLocalSession(getUserSession({ ...existingUser, vibe_key: session.vibeKey }))
    setIsLoading(false)
    router.push(`/show/${event.id}`)
    return true
  }

  async function validateCode(code: string) {
    setIsLoading(true)
    setError(null)

    // Try to auto-start any upcoming events first
    try {
      await fetch('/api/events/auto-start', { method: 'POST' })
    } catch {
      // Silently fail
    }
    
    const supabase = createClient()
    const { data: event, error } = await supabase
      .from('events')
      .select('*')
      .eq('event_code', code.toUpperCase())
      .single()

    if (error || !event) {
      setError('Event not found. Check the code and try again.')
      setIsLoading(false)
      return
    }

    if (event.status === 'ended') {
      setError('This event has ended.')
      setIsLoading(false)
      return
    }

    if (event.status === 'upcoming') {
      setError('This event has not started yet.')
      setIsLoading(false)
      return
    }

    const rememberedSession = getLocalSession()
    if (rememberedSession && await rejoinLocalEventSession(event, rememberedSession)) return
    if (await rejoinAuthenticatedAccount(event)) return

    setEvent(event)
    
    // Generate new identity
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    
    setStep('identity')
    setIsLoading(false)
  }

  function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (eventCode.trim()) {
      validateCode(eventCode.trim())
    }
  }

  function regenerateIdentity() {
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    setRejoinDetailsCopied(false)
    setError(null)
  }

  async function copyRejoinDetails() {
    try {
      await navigator.clipboard.writeText(
        `Event Code: ${event?.event_code ?? eventCode}\nUsername: ${username}\nVibe Key: ${vibeKey}`,
      )
      setRejoinDetailsCopied(true)
    } catch (copyError) {
      console.error('Could not copy the event rejoin details:', copyError)
      setError('Could not copy your rejoin details. Please write down the event code, username, and Vibe Key before continuing.')
    }
  }

  async function handleRejoin(e: React.FormEvent) {
    e.preventDefault()
    if (!event) return
    
    setIsLoading(true)
    setError(null)
    
    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('rejoin', {
        eventCode: event.event_code,
        username: vibeKeyAmbiguous ? rejoinUsername.trim() : undefined,
        vibeKey: rejoinVibeKey.trim().toUpperCase(),
        joinedViaQr,
      })
    } catch (requestError) {
      console.error('Could not look up the event profile:', requestError)
      if (requestError instanceof EventIdentityRequestError && requestError.status === 409) {
        setVibeKeyAmbiguous(true)
      }
      setError(requestError instanceof Error
        ? requestError.message
        : 'We could not check your profile right now. Check your connection and try again.')
      setIsLoading(false)
      return
    }

    // Restore session
    setLocalSession(getUserSession(existingUser))
    
    router.push(`/show/${event.id}`)
  }

  function proceedToLocation() {
    // If event has multiple locations, show location selection
    const eventLocations = event?.locations?.length ? event.locations : event?.location ? [event.location] : []
    if (eventLocations.length > 1) {
      setStep('location')
    } else {
      setSelectedLocation(eventLocations[0] || '')
      setStep('selfie')
    }
  }

  function proceedToSelfie() {
    setStep('selfie')
  }

  async function handleSelfieComplete(blob: Blob | null) {
    if (!event) return
    
    setIsLoading(true)
    setSelfieBlob(blob)

    try {
      const supabase = createClient()
      const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
      if (authError && authError.name !== 'AuthSessionMissingError') {
        console.error('Could not verify the signed-in user before joining:', authError)
        setError('Could not verify your account. Please try again.')
        setIsLoading(false)
        return
      }

      if (authUser && await rejoinAuthenticatedAccount(event, authUser.id)) return

      let selfieUrl = null

      // Upload selfie if provided
      if (blob) {
        const formData = new FormData()
        // Determine video extension from blob type
        const videoExt = blob.type.includes('webm') ? 'webm' : 'mp4'
        formData.append('file', blob, `clip.${videoExt}`)
        formData.append('eventId', event.id)
        formData.append('username', username)

        const uploadRes = await fetch('/api/upload', {
          method: 'POST',
          body: formData,
        })

        if (uploadRes.ok) {
          const { url } = await uploadRes.json()
          selfieUrl = url
        } else {
          const uploadErrorText = await uploadRes.text()
          setError(`Failed to upload video: ${uploadErrorText || uploadRes.statusText}`)
          setIsLoading(false)
          return
        }
      }

      let newUser: EventUser
      try {
        newUser = await requestEventIdentity('join', {
          eventId: event.id,
          username,
          vibeKey,
          selfieUrl,
          joinedViaQr,
          location: selectedLocation,
          authUserId: authUser?.id ?? null,
        })
      } catch (joinError) {
        if (
          authUser
          && joinError instanceof EventIdentityRequestError
          && joinError.status === 409
          && await rejoinAuthenticatedAccount(event, authUser.id)
        ) {
          return
        }
        console.error('Could not create event profile:', joinError)
        setError(joinError instanceof Error ? joinError.message : 'Failed to join event. Please try again.')
        setIsLoading(false)
        return
      }

      // Save session
      setLocalSession(getUserSession(newUser))

      // Navigate to show
      router.push(`/show/${event.id}`)
    } catch (e) {
      console.error('handleSelfieComplete error:', e)
      setError('Something went wrong. Please try again.')
      setIsLoading(false)
    }
  }

  // Render steps
  if (step === 'code') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-6">
          {/* Logo */}
          <div className="flex flex-col items-center gap-2">
            <div className="w-16 h-16 rounded-2xl bg-primary/20 border border-primary/30 overflow-hidden p-2">
              <Image 
                src="/logo.png" 
                alt="LinkedUp" 
                width={48}
                height={48}
                className="object-contain"
              />
            </div>
            <h1 className="text-2xl font-bold text-foreground">Join Event</h1>
          </div>

          {/* Code Entry */}
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm">
            <CardHeader className="text-center">
              <CardTitle className="text-foreground">Enter Event Code</CardTitle>
              <CardDescription>
                Enter the code displayed at your event
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCodeSubmit} className="space-y-4">
                <Input
                  placeholder="LNK-XXX-000"
                  value={eventCode}
                  onChange={(e) => setEventCode(e.target.value.toUpperCase())}
                  className="text-center font-mono text-lg uppercase bg-input tracking-wider"
                  maxLength={11}
                  autoFocus
                />
                {error && (
                  <p className="text-sm text-destructive text-center">{error}</p>
                )}
                <Button type="submit" className="w-full" disabled={isLoading || !eventCode.trim()}>
                  {isLoading ? (
                    <Spinner className="mr-2" />
                  ) : (
                    <ArrowRight className="mr-2 h-4 w-4" />
                  )}
                  Continue
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="text-center">
            <Link href="/">
              <Button variant="ghost" className="text-muted-foreground">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back
              </Button>
            </Link>
          </div>
        </div>
      </main>
    )
  }

  if (step === 'identity') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-6">
          {/* Event Info */}
          <div className="text-center space-y-1">
            <p className="text-sm text-muted-foreground">Joining</p>
            <h1 className="text-2xl font-bold text-foreground">{event?.show_name}</h1>
            <p className="text-sm font-mono text-primary">{event?.event_code}</p>
            {event?.location && (
              <p className="flex items-center justify-center gap-1.5 pt-1 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 shrink-0" />
                <span>{event.location}</span>
              </p>
            )}
          </div>

          {/* Identity Card */}
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm">
            <CardHeader>
              <CardTitle className="text-foreground">Your Identity</CardTitle>
              <CardDescription>
                Already joined? Enter the event code and your Vibe Key to resume your profile on any device.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="rejoin" onValueChange={() => setError(null)}>
                <TabsList className="grid w-full grid-cols-2 mb-4">
                  <TabsTrigger value="new">New User</TabsTrigger>
                  <TabsTrigger value="rejoin">Rejoin</TabsTrigger>
                </TabsList>

                <TabsContent value="new" className="space-y-4">
                  <div className="p-3 rounded-lg bg-accent/10 border border-accent/20">
                    <p className="text-sm text-muted-foreground">
                      Only create a new profile if this is your first time at this event. Creating another profile will not reconnect you to your existing one.
                    </p>
                  </div>

                  {/* Generated Identity */}
                  <div className="p-4 rounded-xl bg-secondary/50 border border-border/50 space-y-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-muted-foreground">Username</Label>
                      <span className="font-semibold text-foreground">{username}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-muted-foreground">Vibe Key</Label>
                        <span className="block font-mono text-primary font-semibold">{vibeKey}</span>
                      </div>
                      <Button type="button" variant="ghost" size="sm" onClick={copyRejoinDetails}>
                        {rejoinDetailsCopied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                        {rejoinDetailsCopied ? 'Copied' : 'Copy details'}
                      </Button>
                    </div>
                  </div>
                  
                  <Button 
                    variant="outline" 
                    className="w-full"
                    onClick={regenerateIdentity}
                  >
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Generate New Identity
                  </Button>

                  <div className="p-3 rounded-lg bg-accent/10 border border-accent/20">
                    <p className="text-xs text-muted-foreground">
                      <strong className="text-accent">Your browser saves this profile after you join.</strong>
                      <br />
                      Keep your event code and Vibe Key to rejoin from another device. Your username is a helpful reference.
                    </p>
                  </div>

                  {error && (
                    <p className="text-sm text-destructive text-center">{error}</p>
                  )}

                  <Button onClick={proceedToLocation} className="w-full" disabled={isLoading}>
                    {isLoading ? (
                      <Spinner className="mr-2" />
                    ) : (
                      <ArrowRight className="mr-2 h-4 w-4" />
                    )}
                    Continue
                  </Button>
                </TabsContent>

                <TabsContent value="rejoin" className="space-y-4">
                  <form onSubmit={handleRejoin} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="rejoin-vibe">Vibe Key</Label>
                      <Input
                        id="rejoin-vibe"
                        placeholder="Enter your Vibe Key"
                        value={rejoinVibeKey}
                        onChange={(e) => {
                          setRejoinVibeKey(e.target.value.toUpperCase())
                          setVibeKeyAmbiguous(false)
                          setRejoinUsername('')
                        }}
                        className="font-mono uppercase bg-input"
                        maxLength={10}
                      />
                    </div>
                    {vibeKeyAmbiguous && (
                      <div className="space-y-2">
                        <Label htmlFor="rejoin-username">Username (to distinguish matching profiles)</Label>
                        <Input
                          id="rejoin-username"
                          placeholder="Your previous username"
                          value={rejoinUsername}
                          onChange={(e) => setRejoinUsername(e.target.value)}
                          className="bg-input"
                          required
                        />
                      </div>
                    )}

                    {error && (
                      <p className="text-sm text-destructive text-center">{error}</p>
                    )}

                    <Button type="submit" className="w-full" disabled={isLoading}>
                      {isLoading ? (
                        <Spinner className="mr-2" />
                      ) : (
                        <UserCheck className="mr-2 h-4 w-4" />
                      )}
                      Rejoin Event
                    </Button>
                  </form>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>

          <div className="text-center">
            <Button variant="ghost" className="text-muted-foreground" onClick={() => setStep('code')}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </div>
        </div>
      </main>
    )
  }

  if (step === 'location') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-6">
          {/* Event Info */}
          <div className="text-center space-y-1">
            <p className="text-sm text-muted-foreground">Joining</p>
            <h1 className="text-2xl font-bold text-foreground">{event?.show_name}</h1>
            <p className="text-sm font-mono text-primary">{event?.event_code}</p>
            {event?.location && (
              <p className="flex items-center justify-center gap-1.5 pt-1 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 shrink-0" />
                <span>{event.location}</span>
              </p>
            )}
          </div>

          {/* Location Selection Card */}
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm">
            <CardHeader className="text-center">
              <CardTitle className="text-foreground flex items-center justify-center gap-2">
                <MapPin className="h-5 w-5 text-primary" />
                Select Your Location
              </CardTitle>
              <CardDescription>
                Choose your location. Everyone at this event can see each other, and your location will be shown.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3">
                {event?.locations?.map((loc) => (
                  <Button
                    key={loc}
                    variant={selectedLocation === loc ? 'default' : 'outline'}
                    className="w-full h-14 text-lg justify-start px-4"
                    onClick={() => setSelectedLocation(loc)}
                  >
                    <MapPin className="mr-3 h-5 w-5" />
                    {loc}
                  </Button>
                ))}
              </div>

              {error && (
                <p className="text-sm text-destructive text-center">{error}</p>
              )}

              <Button 
                onClick={proceedToSelfie} 
                className="w-full" 
                disabled={isLoading || !selectedLocation}
              >
                {isLoading ? (
                  <Spinner className="mr-2" />
                ) : (
                  <ArrowRight className="mr-2 h-4 w-4" />
                )}
                Continue to Selfie
              </Button>
            </CardContent>
          </Card>

          <div className="text-center">
            <Button variant="ghost" className="text-muted-foreground" onClick={() => setStep('identity')}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </div>
        </div>
      </main>
    )
  }

  if (step === 'selfie') {
    return (
      <SelfieCapture
        variant="join"
        recordOnCameraChoice
        username={username}
        onCapture={handleSelfieComplete}
        onBack={() => setStep(event?.locations && event.locations.length > 1 ? 'location' : 'identity')}
        isLoading={isLoading}
        error={error}
      />
    )
  }

  return null
}