'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Flame, MessageCircle, Clock, MapPin, Crown, X, Eye, LayoutGrid, Store, Home, RefreshCw, Share2, Copy, Check } from 'lucide-react'
import Image from 'next/image'

import { UserCard, SelfieImage } from '@/components/show/user-card'
import { ChatList } from '@/components/chat/chat-list'
import { SocialVideoFeed } from '@/components/show/social-video-feed'
import { QrCodeReader } from '@/components/qr-code-reader'

import type { Event, EventUser, UserSession, Chat } from '@/lib/types'
import { clearLocalSession } from '@/lib/utils/session'

interface BroadcastMessage {
  id: string
  content: string
  sender_name: string
  created_at: string
}

interface BlockedUserRelation {
  blocker_id: string
  blocked_id: string
}

const BLOCKED_USERS_CACHE_DURATION_MS = 30_000

interface QrAttendee {
  id: string
  username: string
  selfie_url: string | null
  location: string | null
}

interface ShowFeedProps {
  event: Event
  currentUser: EventUser
  session: UserSession
}

export function ShowFeed({ event, currentUser, session }: ShowFeedProps) {
  const router = useRouter()

  const [users, setUsers] = useState<EventUser[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [userCount, setUserCount] = useState(0)
  const usersFetchIdRef = useRef(0)

  const [showLocations, setShowLocations] = useState(false)

  const [showQrAttendees, setShowQrAttendees] = useState(false)
  const [qrAttendees, setQrAttendees] = useState<QrAttendee[]>([])
  const [isLoadingQrAttendees, setIsLoadingQrAttendees] = useState(false)
  const [qrAttendeesError, setQrAttendeesError] = useState<string | null>(null)
  const [qrScanError, setQrScanError] = useState<string | null>(null)

  const [hostUser, setHostUser] = useState<EventUser | null>(null)

  const [timeRemaining, setTimeRemaining] = useState<string>('')
  const [isShareMenuOpen, setIsShareMenuOpen] = useState(false)
  const [shareStatus, setShareStatus] = useState('')

  const [showChats, setShowChats] = useState(false)
const [activeSocialFeed, setActiveSocialFeed] = useState<'dump' | 'shop' | null>(null)
const [chats, setChats] = useState<Chat[]>([])
  const [chatsWithMessages, setChatsWithMessages] = useState<Set<string>>(new Set())
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set())
  const blockedUsersCacheRef = useRef<{ relations: BlockedUserRelation[]; expiresAt: number } | null>(null)
  const blockedUsersQueryRef = useRef<Promise<BlockedUserRelation[] | null> | null>(null)
  const blockedUsersTableMissingRef = useRef(false)
  const blockedUsersWarningShownRef = useRef(false)

  const [unreadCount, setUnreadCount] = useState(0)

  const [notificationPermission] = useState<'default' | 'granted' | 'denied'>('default')
  const notificationPermissionRef = useRef(notificationPermission)

  const [broadcastMessages, setBroadcastMessages] = useState<BroadcastMessage[]>([])
  const crowdStatus = userCount >= 101 ? 'VERY HOT' : userCount >= 21 ? 'HOT' : 'COZY'
  const crowdFlameCount = userCount >= 101 ? 3 : userCount >= 21 ? 2 : 1
  const crowdTextStyle = userCount >= 21 ? 'text-red-500' : 'text-emerald-400'
  const currentUserHasCandyCrown = Boolean(currentUser.candy_completed_at)

  useEffect(() => {
    notificationPermissionRef.current = notificationPermission
  }, [notificationPermission])

  const loadBlockedRelations = useCallback(async (): Promise<BlockedUserRelation[] | null> => {
    if (blockedUsersTableMissingRef.current) return []

    const cachedRelations = blockedUsersCacheRef.current
    if (cachedRelations && cachedRelations.expiresAt > Date.now()) {
      return cachedRelations.relations
    }
    if (blockedUsersQueryRef.current) return blockedUsersQueryRef.current

    const request = (async () => {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .eq('event_id', event.id)
        .or(`blocker_id.eq.${currentUser.id},blocked_id.eq.${currentUser.id}`)

      if (error) {
        if (error.code === 'PGRST205') {
          blockedUsersTableMissingRef.current = true
          if (!blockedUsersWarningShownRef.current) {
            blockedUsersWarningShownRef.current = true
            console.warn('Blocked-user filtering is unavailable. Apply scripts/019_create_blocked_users.sql in Supabase.', error)
          }
          return []
        }

        console.error('Could not load blocked event users:', error)
        return null
      }

      const relations = data ?? []
      blockedUsersCacheRef.current = {
        relations,
        expiresAt: Date.now() + BLOCKED_USERS_CACHE_DURATION_MS,
      }
      return relations
    })()

    blockedUsersQueryRef.current = request
    try {
      return await request
    } finally {
      if (blockedUsersQueryRef.current === request) blockedUsersQueryRef.current = null
    }
  }, [event.id, currentUser.id])

  async function handleStartChat(targetUser: Pick<EventUser, 'id'>): Promise<boolean> {
    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return false
    const blockedRelation = blockedRelations.find((relation) =>
      (relation.blocker_id === currentUser.id && relation.blocked_id === targetUser.id)
      || (relation.blocker_id === targetUser.id && relation.blocked_id === currentUser.id)
    )
    if (blockedRelation) {
      return false
    }

    const supabase = createClient()
    const findExistingChat = () => supabase
      .from('chats')
      .select('id, is_active')
      .eq('event_id', event.id)
      .or(
        `and(user1_id.eq.${currentUser.id},user2_id.eq.${targetUser.id}),and(user1_id.eq.${targetUser.id},user2_id.eq.${currentUser.id})`
      )
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()

    const openExistingChat = async (existingChat: { id: string; is_active: boolean | null }) => {
      if (!existingChat.is_active) {
        const { error: reactivateError } = await supabase
          .from('chats')
          .update({ is_active: true })
          .eq('id', existingChat.id)

        if (reactivateError) {
          console.error('Could not reopen existing chat:', reactivateError)
          const { data: activeChat, error: lookupError } = await findExistingChat()
          if (lookupError) {
            console.error('Could not reload chat after a reopen conflict:', lookupError)
            return false
          }
          if (!activeChat?.is_active) return false
          router.push(`/show/${event.id}/chat/${activeChat.id}`)
          return true
        }
      }

      router.push(`/show/${event.id}/chat/${existingChat.id}`)
      return true
    }

    const { data: existingChat, error: existingChatError } = await findExistingChat()

    if (existingChatError) {
      console.error('Could not look up existing chat:', existingChatError)
      return false
    }
    if (existingChat) {
      return openExistingChat(existingChat)
    }

    const { data: newChat, error } = await supabase
      .from('chats')
      .insert({
        event_id: event.id,
        user1_id: currentUser.id,
        user2_id: targetUser.id,
      })
      .select('id')
      .single()

    if (!error && newChat) {
      router.push(`/show/${event.id}/chat/${newChat.id}`)
      return true
    }

    if (error?.code === '23505') {
      const { data: raceWinner, error: raceError } = await findExistingChat()
      if (raceError) {
        console.error('Could not reload chat after a concurrent create:', raceError)
        return false
      }
      if (raceWinner) return openExistingChat(raceWinner)
    }

    console.error('Could not start chat from social video:', error)
    return false
  }

  async function handleTalkToPostOwner(ownerId: string) {
    const supabase = createClient()
    const { data: owner, error } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('id', ownerId)
      .maybeSingle()

    if (error) {
      console.error('Could not load video creator:', error)
      throw new Error("Could not open this creator's chat.")
    }
    if (!owner) throw new Error('This creator is no longer available.')

    const opened = await handleStartChat(owner)
    if (!opened) throw new Error('Could not start this chat.')
  }

  const loadUsers = useCallback(async () => {
    const fetchId = ++usersFetchIdRef.current
    const supabase = createClient()
    const { data, error } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .neq('id', currentUser.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Could not load event users:', error)
      return
    }

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return
    if (fetchId !== usersFetchIdRef.current) return

    const hiddenIds = new Set<string>()
    ;(blockedRelations || []).forEach((relation: BlockedUserRelation) => {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)
    })

    const visibleUsers = (data || []).filter((user) => !hiddenIds.has(user.id))
    setBlockedIds(hiddenIds)
    setUsers(visibleUsers)
    setUserCount(visibleUsers.length + 1)
  }, [event.id, currentUser.id, loadBlockedRelations])

  const loadQrAttendees = useCallback(async () => {
    setIsLoadingQrAttendees(true)
    setQrAttendeesError(null)

    const supabase = createClient()
    const { data, error } = await supabase
      .from('event_users')
      .select('id, username, selfie_url, location')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .eq('joined_via_qr', true)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Could not load QR attendees:', error)
      setQrAttendeesError('Could not load people who joined by QR code.')
      setIsLoadingQrAttendees(false)
      return
    }

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) {
      setQrAttendeesError('Could not verify which QR attendees are visible.')
      setIsLoadingQrAttendees(false)
      return
    }

    const hiddenIds = new Set<string>()
    for (const relation of blockedRelations ?? []) {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)
    }

    setQrAttendees(
      ((data ?? []) as QrAttendee[]).filter(
        (attendee) => attendee.id === currentUser.id || !hiddenIds.has(attendee.id),
      ),
    )
    setIsLoadingQrAttendees(false)
  }, [event.id, currentUser.id, loadBlockedRelations])

  function handleVenueQrScan(contents: string) {
    let scannedUrl: URL
    try {
      scannedUrl = new URL(contents)
    } catch {
      setQrScanError('That QR code is not a valid event check-in code. Please scan the QR code at this event.')
      return
    }

    const scannedEventCode = scannedUrl.searchParams.get('code')?.toUpperCase()
    if (
      scannedUrl.pathname !== '/join'
      || scannedUrl.searchParams.get('source') !== 'qr'
      || scannedEventCode !== event.event_code.toUpperCase()
    ) {
      setQrScanError('That QR code is for a different event. Please scan this event’s QR code.')
      return
    }

    setQrScanError(null)
    router.push(`/join?code=${encodeURIComponent(event.event_code)}&source=qr`)
  }

  useEffect(() => {
    async function loadHost() {
      if (!event.host_id) return
      const supabase = createClient()
      const { data, error } = await supabase
        .from('event_users')
        .select('*')
        .eq('event_id', event.id)
        .eq('auth_user_id', event.host_id)
        .eq('is_active', true)
        .maybeSingle()

      if (error) {
        console.error('Could not load event host:', error)
        return
      }
      if (data) setHostUser(data)
    }

    loadHost()
  }, [event.id, event.host_id])

  const loadChats = useCallback(async () => {
    const supabase = createClient()

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return

    const blockedPartnerIds = new Set<string>()
    const hiddenIds = new Set<string>()

    ;(blockedRelations || []).forEach((relation: BlockedUserRelation) => {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)

      if (relation.blocker_id === currentUser.id) {
        blockedPartnerIds.add(relation.blocked_id)
      }
      if (relation.blocked_id === currentUser.id) {
        blockedPartnerIds.add(relation.blocker_id)
      }
    })

    setBlockedIds(hiddenIds)

    const { data } = await supabase
      .from('chats')
      .select('*')
      .eq('event_id', event.id)
      .or(`user1_id.eq.${currentUser.id},user2_id.eq.${currentUser.id}`)
      .eq('is_active', true)

    const myChats = (data || []).filter((chat) => {
      const partnerId = chat.user1_id === currentUser.id ? chat.user2_id : chat.user1_id
      return !blockedPartnerIds.has(partnerId)
    })

    setChats(myChats)

    // Check which chats have at least one message
    const chatIds = myChats.map(c => c.id)
    if (chatIds.length > 0) {
      const { data: msgData } = await supabase
        .from('messages')
        .select('chat_id')
        .in('chat_id', chatIds)
      
      const chatsWithMsgIds = new Set((msgData || []).map(m => m.chat_id))
      setChatsWithMessages(chatsWithMsgIds)
    } else {
      setChatsWithMessages(new Set())
    }
  }, [event.id, currentUser.id, loadBlockedRelations])

  useEffect(() => {
    loadUsers()
    loadChats()
  }, [loadUsers, loadChats])

  useEffect(() => {
    const supabase = createClient()
    const syncUsersWhenVisible = () => {
      if (document.visibilityState === 'visible') void loadUsers()
    }
    const channel = supabase
      .channel(`event-users-${event.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_users', filter: `event_id=eq.${event.id}` },
        () => {
          void loadUsers()
          if (showQrAttendees) void loadQrAttendees()
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          syncUsersWhenVisible()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`Event user realtime subscription ${status.toLowerCase()}; polling will keep the list current.`)
        }
      })

    const pollingInterval = window.setInterval(syncUsersWhenVisible, 10_000)
    window.addEventListener('online', syncUsersWhenVisible)
    document.addEventListener('visibilitychange', syncUsersWhenVisible)
    return () => {
      window.clearInterval(pollingInterval)
      window.removeEventListener('online', syncUsersWhenVisible)
      document.removeEventListener('visibilitychange', syncUsersWhenVisible)
      supabase.removeChannel(channel)
    }
  }, [event.id, loadUsers, loadQrAttendees, showQrAttendees])

  useEffect(() => {
    if (users.length > 0 && currentIndex >= users.length) {
      setCurrentIndex(0)
    }
  }, [users.length, currentIndex])

  useEffect(() => {
    if (!showQrAttendees) return
    void loadQrAttendees()
  }, [showQrAttendees, loadQrAttendees])

  const broadcastMsgIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const supabase = createClient()

    async function fetchLatestBroadcast() {
      try {
        const { data: latest } = await supabase
          .from('broadcast_messages')
          .select('id, content, sender_id, created_at')
          .eq('event_id', event.id)
          .order('created_at', { ascending: false })
          .limit(1)

        const msg = latest?.[0] as any
        if (!msg) {
          setBroadcastMessages([])
          return
        }

        // reset so the UI always shows only one
        broadcastMsgIdsRef.current = new Set([msg.id])

        let senderName = 'ADMIN'
        if (msg.sender_id) {
          const { data: sender } = await supabase
            .from('event_users')
            .select('username')
            .eq('event_id', event.id)
            .eq('id', msg.sender_id)
            .single()
          if (sender?.username) senderName = sender.username
        }

        setBroadcastMessages([
          {
            id: msg.id,
            content: msg.content,
            sender_name: senderName,
            created_at: msg.created_at,
          },
        ])
      } catch {
        // ignore
      }
    }

    // Always fetch on mount (reliable across locations)
    fetchLatestBroadcast()


    const channel = supabase
      .channel(`event-${event.id}-broadcast`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'broadcast_messages',
          filter: `event_id=eq.${event.id}`,
        },
        async (payload) => {
          const msg = payload.new as any
          if (!msg?.id) return
          if (broadcastMsgIdsRef.current.has(msg.id)) return
          broadcastMsgIdsRef.current.add(msg.id)

          let senderName = 'ADMIN'
          try {
            if (msg.sender_id) {
              const { data: sender } = await supabase
                .from('event_users')
                .select('username')
                .eq('event_id', event.id)
                .eq('id', msg.sender_id)
                .single()
              if (sender?.username) senderName = sender.username
            }
          } catch {
            // ignore
          }

          const nextMsg: BroadcastMessage = {
            id: msg.id,
            content: msg.content,
            sender_name: senderName,
            created_at: msg.created_at,
          }

          // Force everyone to converge to the latest message by re-fetching the latest row.
          // This avoids timing issues caused by host deleting + inserting broadcast_messages.
          // If for any reason latest is not found yet, we keep the previous state.
          const before = broadcastMessages
          await fetchLatestBroadcast()
          if (broadcastMessages.length === 0) {
            // restore previous state (rare race)
            setBroadcastMessages(before)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [event.id])

  useEffect(() => {
    function updateTimer() {
      const now = Date.now()
      let endTime = 0

      if (event.status !== 'live') {
        setTimeRemaining(event.status === 'ended' ? 'Event ended' : 'Not live yet')
        return
      }

      if (event.ends_at) {
        endTime = new Date(event.ends_at).getTime()
      } else {
        const createdTime = new Date(event.created_at).getTime()
        endTime = createdTime + event.duration_hours * 60 * 60 * 1000
      }

      const remaining = endTime - now
      if (remaining <= 0) {
        setTimeRemaining('Event ended')
        return
      }

      const hours = Math.floor(remaining / (1000 * 60 * 60))
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000)
      setTimeRemaining(`${hours}h ${minutes}m ${seconds}s`)
    }

    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [event])

  function handleNext() {
    setCurrentIndex((prev) => (prev < users.length - 1 ? prev + 1 : 0))
  }

  function getEventJoinUrl() {
    const url = new URL('/join', window.location.origin)
    url.searchParams.set('code', event.event_code)
    return url.toString()
  }

  async function handleCopyEventLink() {
    try {
      await navigator.clipboard.writeText(getEventJoinUrl())
      setShareStatus('Event link copied')
    } catch (error) {
      console.error('Could not copy the event link:', error)
      setShareStatus('Could not copy the link. Try another sharing option.')
    }
  }

  async function handleNativeShare() {
    if (!navigator.share) {
      setShareStatus('Device sharing is not available. Copy the link or choose an app below.')
      return
    }

    try {
      await navigator.share({
        title: event.show_name,
        text: `Join me at ${event.show_name}`,
        url: getEventJoinUrl(),
      })
      setShareStatus('')
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      console.error('Could not share the event:', error)
      setShareStatus('Could not open device sharing. Copy the link or choose an app below.')
    }
  }

  function handleSocialShare(platform: 'whatsapp' | 'facebook') {
    const eventUrl = getEventJoinUrl()
    const shareUrl = platform === 'whatsapp'
      ? `https://wa.me/?text=${encodeURIComponent(`Join me at ${event.show_name}: ${eventUrl}`)}`
      : `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(eventUrl)}`

    window.open(shareUrl, '_blank', 'noopener,noreferrer')
    setIsShareMenuOpen(false)
  }

  const currentViewUser = users[currentIndex]

  return (
    <main className="min-h-dvh flex flex-col bg-background">
      {/* Broadcast Messages Popup Stack */}
      {broadcastMessages.length > 0 && (
        <div className="fixed top-20 right-4 left-4 md:right-auto md:left-auto md:max-w-sm z-50 space-y-2">
          {broadcastMessages.map((msg) => (
            <div
              key={msg.id}
              className="bg-black/95 backdrop-blur-lg border border-purple-500/50 rounded-2xl shadow-2xl p-4"
            >
              <div className="flex items-start gap-3">
                <div className="shrink-0">
                  <div className="w-10 h-10 rounded-full bg-linear-to-r from-purple-600 to-pink-600 flex items-center justify-center">
                    <Crown className="w-5 h-5 text-white" />
                  </div>
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <p className="text-purple-400 font-bold text-sm">{msg.sender_name}</p>
                    <p className="text-white/40 text-xs">{new Date(msg.created_at).toLocaleTimeString()}</p>
                  </div>
                  <p className="text-white text-sm mt-1">{msg.content}</p>
                </div>
                <button className="text-white/50 hover:text-white/80" onClick={() => setBroadcastMessages([])}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-lg border-b border-border/50">
        <div className="flex flex-col items-center p-4">
          <h1 className="font-bold text-foreground text-center truncate max-w-full">{event.show_name}</h1>
          {event.location && (
            <p className="mt-1 flex max-w-full items-center gap-1 text-center text-xs text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {event.locations && event.locations.length > 1 ? event.locations.join(' · ') : event.location}
              </span>
            </p>
          )}
          <div className="flex items-center justify-center mt-2 relative">
            <div className="flex items-center justify-center gap-2 px-4 py-2 rounded-full border-2 border-primary/50 bg-primary/5 z-10">
              <Clock className="h-4 w-4 text-primary" />
              <span className="text-sm font-mono font-bold text-primary">{timeRemaining}</span>
            </div>
          </div>

          <div className="flex w-full justify-end">
            <div className="flex flex-col sm:flex-row sm:items-center sm:gap-0">
              {event.locations && event.locations.length > 1 && (
                <Button
                  variant="secondary"
                  className="mt-2 sm:mt-0 ml-0 sm:ml-3 rounded-full cursor-pointer border border-primary/30"
                  onClick={() => {
                    setActiveSocialFeed(null)
                    setShowChats(false)
                    setShowQrAttendees(false)
                    setShowLocations(true)
                  }}
                >
                  <Eye className="h-4 w-4 mr-2" />
                  People
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1 px-2 pb-3 sm:gap-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2 max-[320px]:gap-1">
            <div className="relative shrink-0">
              <SelfieImage
                src={currentUser.selfie_url}
                alt={currentUser.username}
                className={`h-7 w-7 rounded-full object-cover ring-2 sm:h-8 sm:w-8 max-[320px]:h-6 max-[320px]:w-6 ${
                  currentUserHasCandyCrown
                    ? 'ring-red-500 shadow-[0_0_12px_rgba(239,68,68,0.85)]'
                    : 'ring-primary'
                }`}
                fallbackClassName={`flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-linear-to-br from-primary/20 to-secondary/20 ring-2 sm:h-8 sm:w-8 max-[320px]:h-6 max-[320px]:w-6 ${
                  currentUserHasCandyCrown
                    ? 'ring-red-500 shadow-[0_0_12px_rgba(239,68,68,0.85)]'
                    : 'ring-primary'
                }`}
              />
              {currentUserHasCandyCrown && (
                <Crown className="absolute -top-2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 fill-amber-300 text-amber-300 drop-shadow-[0_0_6px_rgba(239,68,68,0.95)]" />
              )}
            </div>
            <p className="w-fit min-w-[4rem] max-w-[40vw] shrink-0 break-words text-sm font-semibold text-foreground max-[320px]:min-w-0 max-[320px]:max-w-[24vw] max-[320px]:text-xs" title={currentUser.username}>
              {currentUser.username}
            </p>
          </div>

          <div className="relative flex shrink-0 items-center gap-2 max-[320px]:gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh page"
              title="Refresh page"
              className="h-10 w-10 rounded-full border-2 border-red-500 bg-[#001a18] hover:bg-[#002522] sm:h-12 sm:w-12 max-[320px]:h-7 max-[320px]:w-7"
              onClick={() => window.location.reload()}
            >
              <RefreshCw className="h-6 w-6 text-slate-400 max-[320px]:h-4 max-[320px]:w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Share event"
              title="Share event"
              aria-expanded={isShareMenuOpen}
              aria-controls="event-share-menu"
              className="h-10 w-10 rounded-full border-2 border-red-500 bg-[#001a18] hover:bg-[#002522] sm:h-12 sm:w-12 max-[320px]:h-7 max-[320px]:w-7"
              onClick={() => {
                setIsShareMenuOpen((isOpen) => !isOpen)
                setShareStatus('')
              }}
            >
              <Share2 className="h-6 w-6 text-slate-400 max-[320px]:h-4 max-[320px]:w-4" />
            </Button>
            <div
              className="flex min-h-10 items-center gap-1.5 rounded-full border-2 border-red-500 bg-[#001a18] px-3 sm:min-h-12 sm:gap-2 sm:px-5 max-[320px]:min-h-7 max-[320px]:gap-1 max-[320px]:px-2"
              aria-label={`${userCount} ${userCount === 1 ? 'person' : 'people'} here: ${crowdStatus}`}
              title={`${userCount} ${userCount === 1 ? 'person' : 'people'} here`}
            >
              <span className="flex items-center gap-0.5 text-teal-400 sm:gap-1" aria-hidden="true">
                {Array.from({ length: crowdFlameCount }, (_, index) => (
                  <Flame key={index} className="h-6 w-6 fill-current sm:h-7 sm:w-7 max-[320px]:h-4 max-[320px]:w-4" />
                ))}
              </span>
              <span className={`whitespace-nowrap text-sm font-extrabold leading-tight tracking-wide sm:text-base max-[320px]:text-[10px] ${crowdTextStyle}`}>
                {crowdStatus}
              </span>
            </div>
            {isShareMenuOpen && (
              <div
                id="event-share-menu"
                className="absolute right-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-background p-2 shadow-xl"
                role="group"
                aria-label="Share event options"
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => void handleCopyEventLink()}
                >
                  {shareStatus === 'Event link copied' ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
                  Copy event link
                </button>
                <button
                  type="button"
                  className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => void handleNativeShare()}
                >
                  Share with another app
                </button>
                <button
                  type="button"
                  className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => handleSocialShare('whatsapp')}
                >
                  Share on WhatsApp
                </button>
                <button
                  type="button"
                  className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => handleSocialShare('facebook')}
                >
                  Share on Facebook
                </button>
                {shareStatus && (
                  <p className="px-3 py-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                    {shareStatus}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        {event.locations && event.locations.length > 1 && currentUser.location && (
          <div className="flex justify-end px-4 pb-3">
            <div className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
              <MapPin className="h-3 w-3" />
              <span>{currentUser.location}</span>
            </div>
          </div>
        )}
      </header>

      {/* Main content */}
      {activeSocialFeed ? (
        <SocialVideoFeed
          eventId={event.id}
          sessionToken={session.sessionToken}
          currentUserId={currentUser.id}
          postType={activeSocialFeed}
          onTalk={handleTalkToPostOwner}
          onClose={() => setActiveSocialFeed(null)}
        />
      ) : showQrAttendees ? (
        <div className="flex-1 flex flex-col">
          <div className="p-4 border-b border-border/50 bg-background/80 backdrop-blur sticky top-0 z-10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-primary" />
              <h2 className="font-bold">QR attendees</h2>
              <span className="text-xs text-muted-foreground">({qrAttendees.length})</span>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close QR attendees"
              onClick={() => setShowQrAttendees(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {qrAttendeesError ? (
            <div className="p-4">
              <p className="text-sm text-destructive" role="alert">{qrAttendeesError}</p>
            </div>
          ) : isLoadingQrAttendees ? (
            <div className="p-4">
              <p className="text-sm text-muted-foreground">Loading QR attendees...</p>
            </div>
          ) : qrAttendees.length === 0 ? (
            <div className="flex flex-1 flex-col p-4">
              <p className="w-full text-center text-base font-semibold text-foreground sm:text-lg">
                PEOPLE PRESENT AT THE EVENT
              </p>
              <div className="flex flex-1 flex-col items-center justify-center gap-6 py-6 text-center">
                <div className="max-w-md space-y-3">
                  <h3 className="text-2xl font-bold">Be the first to join in!</h3>
                  <p className="text-sm text-muted-foreground">
                    Are you at the location? Scan the QR code at the event venue to check in physically.
                  </p>
                </div>
                <div className="w-full max-w-sm">
                  <QrCodeReader
                    onScan={handleVenueQrScan}
                    title="Scan the event QR code"
                    description="Use your camera to scan the QR code at this event."
                    scanButtonLabel="TAP TO SCAN QR"
                  />
                </div>
                {qrScanError && <p className="text-sm text-destructive" role="alert">{qrScanError}</p>}
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-3 overflow-y-auto">
              {qrAttendees.map((attendee) => (
                <div
                  key={attendee.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-card/50 p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <SelfieImage
                      src={attendee.selfie_url}
                      alt={attendee.username}
                      className="h-10 w-10 rounded-full object-cover"
                      fallbackClassName="flex h-10 w-10 items-center justify-center rounded-full bg-muted/50"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold">{attendee.username}</span>
                        {attendee.id === currentUser.id && (
                          <span className="text-xs text-muted-foreground">You</span>
                        )}
                      </div>
                      {attendee.location && (
                        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {attendee.location}
                        </div>
                      )}
                    </div>
                  </div>
                  {attendee.id !== currentUser.id && (
                    <Button variant="secondary" onClick={() => handleStartChat(attendee)}>
                      Talk
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : showLocations ? (
        <div className="flex-1 flex flex-col">
          <div className="p-4 border-b border-border/50 bg-background/80 backdrop-blur sticky top-0 z-10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-primary" />
              <h2 className="font-bold">People across locations</h2>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close people across locations"
              onClick={() => {
                setShowLocations(false)
              }}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="p-4 space-y-3 overflow-y-auto">
            {users.length === 0 ? (
              <p className="text-sm text-muted-foreground">No other attendees yet.</p>
            ) : (
              users.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-3 bg-card/50 border border-border/50 rounded-xl p-3"
                >
                  <div className="flex items-center gap-3">
                    <SelfieImage
                      src={u.selfie_url}
                      alt={u.username}
                      className="w-10 h-10 rounded-full object-cover"
                      fallbackClassName="w-10 h-10 rounded-full bg-muted/50 flex items-center justify-center"
                    />
                    <div>
                      <div className="font-semibold">{u.username}</div>
                      {u.location && (
                        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {u.location}
                        </div>
                      )}
                    </div>
                  </div>
                  <Button variant="secondary" onClick={() => handleStartChat(u)}>
                    Talk
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : showChats ? (
        <ChatList
          chats={chats}
          currentUser={currentUser}
          eventId={event.id}
          event={event}
          blockedIds={blockedIds}
          onClose={() => setShowChats(false)}
        />
      ) : (
        <div className="flex-1 flex flex-col">
          {users.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-20 h-20 rounded-full bg-primary/10 p-3 flex items-center justify-center mb-4 overflow-hidden">
                <Image src="/logo.png" alt="LinkedUp" width={64} height={64} className="object-contain" priority />
              </div>
            </div>
          ) : (
            <div className="flex-1 relative">
              {currentViewUser && (
                <UserCard
                  user={currentViewUser}
                  onChat={() => handleStartChat(currentViewUser)}
                  onPass={() => handleNext()}
                  canChat={true}
                />
              )}
            </div>
          )}
        </div>
      )}

      <div className="sticky bottom-0 z-40 bg-background/80 backdrop-blur-lg border-t border-border/50">
        <div className="flex justify-center px-4 pt-2">
          <Button
            type="button"
            variant="outline"
            className="h-7 rounded-full border-white/20 bg-white/10 px-4 text-[10px] font-medium"
            onClick={() => {
              clearLocalSession()
              router.replace('/')
            }}
          >
            Leave Event
          </Button>
        </div>
        <div className="grid grid-cols-5 gap-1 px-2 py-2 sm:px-4">
          <Button
            variant={!showChats && !showQrAttendees && !showLocations && !activeSocialFeed ? 'secondary' : 'ghost'}
            className="flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 sm:px-1"
            onClick={() => {
              setActiveSocialFeed(null)
              setShowChats(false)
              setShowQrAttendees(false)
              setShowLocations(false)
              setCurrentIndex(0)
            }}
          >
            <Home className="h-5 w-5" />
            <span className="w-full truncate text-[9px] font-medium leading-tight sm:text-[10px]">HOME</span>
          </Button>

          <Button
            variant={showChats ? 'secondary' : 'ghost'}
            className="relative flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 sm:px-1"
            onClick={() => {
              setActiveSocialFeed(null)
              setShowQrAttendees(false)
              setShowLocations(false)
              setShowChats((current) => !current)
              if (unreadCount > 0) setUnreadCount(0)
            }}
          >
            <MessageCircle className="h-5 w-5" />
            <span className="w-full truncate text-[9px] font-medium leading-tight sm:text-[10px]">{chatsWithMessages.size > 0 ? `${chatsWithMessages.size} Chat` : 'Chat'}</span>
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 border-2 border-background" />
            )}
          </Button>

          <Button
            variant={showQrAttendees ? 'secondary' : 'ghost'}
            className={`flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 sm:px-1 ${
              showQrAttendees ? 'border border-primary/30 bg-primary/5 text-primary hover:bg-primary/10' : ''
            }`}
            aria-pressed={showQrAttendees}
            onClick={() => {
              setActiveSocialFeed(null)
              setShowQrAttendees(true)
              setShowLocations(false)
              setShowChats(false)
            }}
            title="View attendees who joined by QR code"
          >
            <MapPin className="h-5 w-5" />
            <span className="w-full truncate text-[9px] font-medium leading-tight sm:text-[10px]">LOCATION</span>
          </Button>

          <Button
            variant={activeSocialFeed === 'dump' ? 'secondary' : 'ghost'}
            className="flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 sm:px-1"
            onClick={() => {
              setShowChats(false)
              setShowQrAttendees(false)
              setShowLocations(false)
              setActiveSocialFeed('dump')
            }}
          >
            <LayoutGrid className="h-5 w-5 text-muted-foreground" />
            <span className="w-full truncate text-[9px] font-medium leading-tight sm:text-[10px]">DUMP</span>
          </Button>

          <Button
            variant={activeSocialFeed === 'shop' ? 'secondary' : 'ghost'}
            className="flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 sm:px-1"
            onClick={() => {
              setShowChats(false)
              setShowQrAttendees(false)
              setShowLocations(false)
              setActiveSocialFeed('shop')
            }}
          >
            <Store className="h-5 w-5 text-muted-foreground" />
            <span className="w-full truncate text-[9px] font-medium leading-tight sm:text-[10px]">SHOP</span>
          </Button>

          {/* <Button
            variant="outline"
            className="flex h-auto flex-col items-center justify-center gap-1 rounded-xl border-primary/30 bg-primary/5 px-1 py-2 text-primary hover:bg-primary/10"
            onClick={async () => {
              if (event.status !== 'live') return

              const supabase = createClient()

              if (!event.host_id) return
              const { data: hostRow, error: hostErr } = await supabase
                .from('event_users')
                .select('*')
                .eq('event_id', event.id)
                .eq('auth_user_id', event.host_id)
                .single()

              if (hostErr || !hostRow?.id) return

              const { data: existingChat } = await supabase
                .from('chats')
                .select('id')
                .eq('event_id', event.id)
                .eq('is_active', true)
                .or(
                  `and(user1_id.eq.${currentUser.id},user2_id.eq.${hostRow.id}),and(user1_id.eq.${hostRow.id},user2_id.eq.${currentUser.id})`
                )
                .single()

              let chatId = existingChat?.id

              if (!chatId) {
                const { data: newChat } = await supabase
                  .from('chats')
                  .insert({
                    event_id: event.id,
                    user1_id: currentUser.id,
                    user2_id: hostRow.id,
                    is_active: true,
                  })
                  .select('id')
                  .single()

                chatId = newChat?.id
              }

              if (chatId) {
                router.push(`/show/${event.id}/chat/${chatId}`)
              }
            }}
            disabled={event.status !== 'live'}
            title={event.status !== 'live' ? 'Host setup available when event is live' : 'Chat with host'}
          >
            <Crown className="h-5 w-5" />
            <span className="text-[10px] font-medium leading-tight">Host</span>
          </Button> */}

        </div>
      </div>
    </main>
  )
}