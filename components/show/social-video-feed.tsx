'use client'

import { useCallback, useEffect, useState } from 'react'
import { MessageCircle, SkipForward, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type SocialVideoPost = {
  id: string
  postType: 'dump' | 'shop'
  recordingMode: 'selfie' | 'back'
  durationSeconds: 3 | 9
  createdAt: string
  videoUrl: string
  owner: {
    id: string
    username: string
    selfieUrl: string | null
  }
}

type SocialVideoFeedProps = {
  eventId: string
  sessionToken: string
  currentUserId: string
  postType: 'dump' | 'shop'
  onTalk: (ownerId: string) => Promise<void>
  onClose: () => void
}

export function SocialVideoFeed({
  eventId,
  sessionToken,
  currentUserId,
  postType,
  onTalk,
  onClose,
}: SocialVideoFeedProps) {
  const [posts, setPosts] = useState<SocialVideoPost[]>([])
  const [globalMatchCount, setGlobalMatchCount] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [passingId, setPassingId] = useState<string | null>(null)
  const [talkingToId, setTalkingToId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadPosts = useCallback(async () => {
    setIsLoading(true)
    try {
      const response = await fetch(`/api/events/${eventId}/posts?type=${postType}`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const result = await response.json() as {
        posts?: SocialVideoPost[]
        globalMatchCount?: number
        error?: string
      }
      if (!response.ok) throw new Error(result.error || `Could not load ${postType.toUpperCase()}.`)
      if (!Array.isArray(result.posts) || typeof result.globalMatchCount !== 'number') {
        throw new Error('The video feed returned an invalid response.')
      }
      setPosts(result.posts)
      setGlobalMatchCount(result.globalMatchCount)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : `Could not load ${postType.toUpperCase()}.`)
    } finally {
      setIsLoading(false)
    }
  }, [eventId, postType, sessionToken])

  useEffect(() => {
    void loadPosts()
  }, [loadPosts])

  async function passPost(postId: string) {
    setPassingId(postId)
    setError(null)
    try {
      const response = await fetch(`/api/events/${eventId}/posts`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': sessionToken,
        },
        body: JSON.stringify({ postId }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not pass this video.')
      setPosts((currentPosts) => currentPosts.filter((post) => post.id !== postId))
    } catch (passError) {
      setError(passError instanceof Error ? passError.message : 'Could not pass this video.')
    } finally {
      setPassingId(null)
    }
  }

  async function talkToOwner(ownerId: string) {
    setTalkingToId(ownerId)
    setError(null)
    try {
      await onTalk(ownerId)
    } catch (talkError) {
      setError(talkError instanceof Error ? talkError.message : 'Could not start this chat.')
    } finally {
      setTalkingToId(null)
    }
  }

  const activePost = posts[0]

  return (
    <section className="flex-1 overflow-y-auto p-4">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Video className="h-5 w-5 text-primary" />
          <div>
            <h2 className="font-bold">{postType.toUpperCase()}</h2>
            <p className="text-xs text-muted-foreground">Videos from people at this event</p>
          </div>
        </div>
        <span className="text-xs text-muted-foreground" aria-label="Candy match progress">
          {Math.min(globalMatchCount, 6)}/6 matches
        </span>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </header>

      {error && <p className="mb-3 text-center text-sm text-destructive" role="alert">{error}</p>}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner className="h-8 w-8" />
        </div>
      ) : activePost ? (
        <article className="mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-border/60 bg-card/60 shadow-xl">
          <video
            key={activePost.id}
            src={activePost.videoUrl}
            controls
            playsInline
            className="aspect-square w-full bg-black object-cover"
          />
          <div className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate font-semibold">{activePost.owner.username}</p>
              <p className="text-xs text-muted-foreground">
                {activePost.durationSeconds}s · {activePost.recordingMode === 'back' ? 'Back camera' : 'Selfie'}
              </p>
            </div>
            <p className="shrink-0 text-xs text-muted-foreground">
              {new Date(activePost.createdAt).toLocaleDateString()}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 px-4 pb-4">
            <Button
              variant="outline"
              onClick={() => void passPost(activePost.id)}
              disabled={passingId !== null || talkingToId !== null || activePost.owner.id === currentUserId}
            >
              <SkipForward className="mr-2 h-4 w-4" />
              Pass
            </Button>
            <Button
              onClick={() => void talkToOwner(activePost.owner.id)}
              disabled={talkingToId !== null || passingId !== null || activePost.owner.id === currentUserId}
            >
              <MessageCircle className="mr-2 h-4 w-4" />
              {talkingToId === activePost.owner.id ? 'Opening...' : 'Talk'}
            </Button>
          </div>
        </article>
      ) : (
        <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
          <Video className="h-10 w-10 text-muted-foreground" />
          <p className="font-medium">No more {postType.toUpperCase()} videos right now.</p>
          <p className="text-sm text-muted-foreground">Come back later to see new videos from this event.</p>
          <Button variant="outline" onClick={() => void loadPosts()}>Refresh</Button>
        </div>
      )}
    </section>
  )
}
