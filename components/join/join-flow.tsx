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
import { ArrowRight, ArrowLeft, RefreshCw, UserCheck, MapPin } from 'lucide-react'
import { getLocalSession, setLocalSession, clearLocalSession } from '@/lib/utils/session'
import { generateEventUsernameClient } from '@/lib/utils/generate-username'
import { generateVibeKey } from '@/lib/utils/generate-vibe-key'
import { generateSessionToken } from '@/lib/utils/generate-session-token'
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
  const [selfieBlob, setSelfieBlob] = useState<Blob | null>(null)
  const [selectedLocation, setSelectedLocation] = useState<string>('')
  
  // Rejoin form
  const [rejoinUsername, setRejoinUsername] = useState('')
  const [rejoinVibeKey, setRejoinVibeKey] = useState('')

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
      const { data: eventUser, error: userError } = await supabase
        .from('event_users')
        .select('*')
        .eq('id', existingSession.eventUserId)
        .eq('session_token', existingSession.sessionToken)
        .eq('is_active', true)
        .maybeSingle()

      if (userError) {
        console.error('Could not validate your saved event identity:', userError)
        setError('Could not verify your saved account. Please try again.')
        setIsLoading(false)
        return
      }

      if (eventUser) {
        if (joinedViaQr) {
          const { error: vipError } = await supabase
            .from('event_users')
            .update({ joined_via_qr: true, is_vip: true })
            .eq('id', eventUser.id)
            .eq('session_token', existingSession.sessionToken)

          if (vipError) {
            setError('Could not apply the QR join badge. Please try scanning again.')
            setIsLoading(false)
            return
          }

          setLocalSession(getUserSession({ ...eventUser, is_vip: true }))
        }

        setIsLoading(false)
        router.push(`/show/${event.id}`)
        return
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
    let accountId = authUserId

    if (!accountId) {
      const { data: { user }, error: authError } = await supabase.auth.getUser()
      if (authError) {
        console.error('Could not identify the signed-in event user:', authError)
        setError('Could not verify your account. Please try again.')
        setIsLoading(false)
        return true
      }
      accountId = user?.id
    }

    if (!accountId) return false

    const { data: existingUser, error: existingUserError } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('auth_user_id', accountId)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    if (existingUserError) {
      console.error('Could not find your existing event account:', existingUserError)
      setError('Could not find your existing account. Please try again.')
      setIsLoading(false)
      return true
    }
    if (!existingUser) return false

    let isVip = existingUser.is_vip ?? false
    if (joinedViaQr) {
      const { error: vipError } = await supabase
        .from('event_users')
        .update({ joined_via_qr: true, is_vip: true })
        .eq('id', existingUser.id)
        .eq('auth_user_id', accountId)

      if (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
      isVip = true
    }

    setLocalSession(getUserSession({ ...existingUser, is_vip: isVip }))
    setIsLoading(false)
    router.push(`/show/${event.id}`)
    return true
  }

  async function rejoinLocalEventSession(event: Event, session: UserSession): Promise<boolean> {
    if (session.eventId !== event.id) return false

    const supabase = createClient()
    const { data: existingUser, error: existingUserError } = await supabase
      .from('event_users')
      .select('*')
      .eq('id', session.eventUserId)
      .eq('session_token', session.sessionToken)
      .eq('is_active', true)
      .maybeSingle()

    if (existingUserError) {
      console.error('Could not restore your event identity:', existingUserError)
      setError('Could not restore your account. Please try again.')
      setIsLoading(false)
      return true
    }
    if (!existingUser) return false

    let isVip = existingUser.is_vip ?? false
    if (joinedViaQr) {
      const { error: vipError } = await supabase
        .from('event_users')
        .update({ joined_via_qr: true, is_vip: true })
        .eq('id', existingUser.id)
        .eq('session_token', session.sessionToken)

      if (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
      isVip = true
    }

    setLocalSession(getUserSession({ ...existingUser, is_vip: isVip }))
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
  }

  async function handleRejoin(e: React.FormEvent) {
    e.preventDefault()
    if (!event) return
    
    setIsLoading(true)
    setError(null)
    
    const supabase = createClient()
    const { data: existingUser, error } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('username', rejoinUsername.trim())
      .eq('vibe_key', rejoinVibeKey.trim().toUpperCase())
      .eq('is_active', true)
      .single()

    if (error || !existingUser) {
      setError('No matching user found. Check your username and vibe key.')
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
      if (authError) {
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

      // Create user
      const sessionToken = generateSessionToken()

      const { data: newUser, error } = await supabase
        .from('event_users')
        .insert({
          event_id: event.id,
          username,
          vibe_key: vibeKey,
          selfie_url: selfieUrl,
          session_token: sessionToken,
          joined_via_qr: joinedViaQr,
          is_upgraded: false,
          is_active: true,
          auth_user_id: authUser?.id ?? null,
          location: selectedLocation || null,
        })
        .select()
        .single()

      if (error) {
        if (error.code === '23505' && authUser && await rejoinAuthenticatedAccount(event, authUser.id)) {
          return
        }
        console.error('Insert event_user error:', error)
        setError(`Failed to join event: ${error.message || 'Unknown error'}`)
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
                This is your temporary identity for this event
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="new">
                <TabsList className="grid w-full grid-cols-2 mb-4">
                  <TabsTrigger value="new">New User</TabsTrigger>
                  <TabsTrigger value="rejoin">Rejoin</TabsTrigger>
                </TabsList>

                <TabsContent value="new" className="space-y-4">
                  {/* Generated Identity */}
                  <div className="p-4 rounded-xl bg-secondary/50 border border-border/50 space-y-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-muted-foreground">Username</Label>
                      <span className="font-semibold text-foreground">{username}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <Label className="text-muted-foreground">Vibe Key</Label>
                      <span className="font-mono text-primary font-semibold">{vibeKey}</span>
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
                      <strong className="text-accent">Save your vibe key!</strong>
                      <br />
                      You&apos;ll need it to rejoin on another device.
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
                      <Label htmlFor="rejoin-username">Username</Label>
                      <Input
                        id="rejoin-username"
                        placeholder="Your previous username"
                        value={rejoinUsername}
                        onChange={(e) => setRejoinUsername(e.target.value)}
                        className="bg-input"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="rejoin-vibe">Vibe Key</Label>
                      <Input
                        id="rejoin-vibe"
                        placeholder="XXX-XXX"
                        value={rejoinVibeKey}
                        onChange={(e) => setRejoinVibeKey(e.target.value.toUpperCase())}
                        className="font-mono uppercase bg-input"
                        maxLength={7}
                      />
                    </div>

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