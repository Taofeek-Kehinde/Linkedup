'use client'

import { useEffect, useState, useRef } from 'react'
import { Clock, Mic, Video, X, Square, Send, ArrowLeft, User, Sticker, MoreVertical, Crown, LockKeyhole } from 'lucide-react'
import type { Chat, EventUser, Message, UserSession, Event } from '@/lib/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useRouter, useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getLocalSession, clearLocalSession } from '@/lib/utils/session'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { CandyMatchGame } from '@/components/chat/candy-match-game'
import { SelfieCapture } from '@/components/join/selfie-capture'
import { useCallback } from 'react'
import EmojiPicker from 'emoji-picker-react'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

export default function ChatPage() {
  const params = useParams()
  const eventId = params.eventId as string
  const chatId = params.chatId as string

  const router = useRouter()
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null)

  const [session, setSession] = useState<UserSession | null>(null)
  const [chat, setChat] = useState<Chat | null>(null)
  const [partner, setPartner] = useState<EventUser | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [newMessage, setNewMessage] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isSending, setIsSending] = useState(false)
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [event, setEvent] = useState<Event | null>(null)
  const [timeRemaining, setTimeRemaining] = useState('')
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [selectedEmojis, setSelectedEmojis] = useState<string[]>([])
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false)
  const [failedPartnerSelfie, setFailedPartnerSelfie] = useState(false)
  const [showReportDialog, setShowReportDialog] = useState(false)
  const [showBlockDialog, setShowBlockDialog] = useState(false)
  const [showVideoOptions, setShowVideoOptions] = useState(false)
  const [postCaptureType, setPostCaptureType] = useState<'dump' | 'shop' | null>(null)
  const [candyGameComplete, setCandyGameComplete] = useState(false)
  const [isPublishingPost, setIsPublishingPost] = useState(false)
  const [postError, setPostError] = useState<string | null>(null)
  const [postNotice, setPostNotice] = useState<string | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [isProcessingAction, setIsProcessingAction] = useState(false)

  // Latest broadcast popup (admin -> all attendees). Keep only one.
  const [broadcastMsg, setBroadcastMsg] = useState<{ id: string; content: string; sender_name: string; created_at: string } | null>(null)


  const [blockedPopupOpen, setBlockedPopupOpen] = useState(false)
  const [blockedPopupText, setBlockedPopupText] = useState('')


  // Recording states
  const [isRecording, setIsRecording] = useState(false)
  const [recordingType, setRecordingType] = useState<'video' | 'audio' | null>(null)
  const [recordingTime, setRecordingTime] = useState(0)

  async function hasBlockedRelation(supabase: ReturnType<typeof createClient>, user1Id: string, user2Id: string) {
    const { data } = await supabase
      .from('blocked_users')
      .select('id')
      .eq('event_id', eventId)
      .or(
        `and(blocker_id.eq.${user1Id},blocked_id.eq.${user2Id}),and(blocker_id.eq.${user2Id},blocked_id.eq.${user1Id})`
      )
      .limit(1)
      .maybeSingle()

    return Boolean(data)
  }

  // Load initial data
  useEffect(() => {
    async function loadData() {
      if (!eventId || !chatId) {
        router.push('/')
        return
      }

      const localSession = getLocalSession()
      if (!localSession || localSession.eventId !== eventId) {
        router.push('/')
        return
      }
      setSession(localSession)

      const supabase = createClient()

      // Load chat
      const { data: chatData } = await supabase
        .from('chats')
        .select('*')
        .eq('id', chatId)
        .single()

      if (!chatData) {
        router.push(`/show/${eventId}`)
        return
      }
      if (!chatData.is_active) {
        router.push(`/show/${eventId}`)
        return
      }

      // Access control: only participants can view this chat (prevents seeing other users' chats)
      const isParticipant =
        chatData.user1_id === localSession.eventUserId ||
        chatData.user2_id === localSession.eventUserId

      if (!isParticipant) {
        router.push(`/show/${eventId}`)
        return
      }

      setChat(chatData)



      // Load partner
      const partnerId = chatData.user1_id === localSession.eventUserId
        ? chatData.user2_id
        : chatData.user1_id

      const isBlocked = await hasBlockedRelation(supabase, localSession.eventUserId, partnerId)
      if (isBlocked) {
        setChat(chatData)
        setBlockedPopupText('This conversation is blocked. You cannot send messages.')
        setBlockedPopupOpen(true)
        setIsLoading(false)
        return
      }


      const { data: partnerData } = await supabase
        .from('event_users')
        .select('*')
        .eq('id', partnerId)
        .single()

      setPartner(partnerData)

      // Load messages
      const { data: messagesData } = await supabase
        .from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('created_at', { ascending: true })

      setMessages(messagesData || [])

      // Load event
      const { data: eventData } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .single()

      if (!eventData || eventData.status === 'ended') {
        // Event already ended => block chat and logout user
        clearLocalSession()
        router.push('/')
        return
      }


      setEvent(eventData)
      setIsLoading(false)
    }

    loadData()
  }, [eventId, chatId, router])

  // Real-time broadcast popup (admin -> all attendees). Keep only latest.
  useEffect(() => {
    if (!eventId) return

    const supabase = createClient()
    let mounted = true

    async function loadExistingLatest() {
      try {
        const { data } = await supabase
          .from('broadcast_messages')
          .select('id, content, sender_id, created_at')
          .eq('event_id', eventId)
          .order('created_at', { ascending: false })
          .limit(1)

        const msg = (data && data[0]) as any
        if (!msg || !mounted) return

        let sender_name = 'ADMIN'
        if (msg.sender_id) {
          const { data: sender } = await supabase
            .from('event_users')
            .select('username')
            .eq('event_id', eventId)
            .eq('id', msg.sender_id)
            .single()
          if (sender?.username) sender_name = sender.username
        }

        setBroadcastMsg({
          id: msg.id,
          content: msg.content,
          sender_name,
          created_at: msg.created_at,
        })
      } catch {
        // ignore
      }
    }

    loadExistingLatest()

    const channel = supabase
      .channel(`event-${eventId}-broadcast-chat-${chatId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'broadcast_messages',
          filter: `event_id=eq.${eventId}`,
        },
        async (payload) => {
          const msg = payload.new as any
          if (!msg?.id) return

          let sender_name = 'ADMIN'
          try {
            if (msg.sender_id) {
              const { data: sender } = await supabase
                .from('event_users')
                .select('username')
                .eq('event_id', eventId)
                .eq('id', msg.sender_id)
                .single()
              if (sender?.username) sender_name = sender.username
            }
          } catch {
            // ignore
          }

          setBroadcastMsg({
            id: msg.id,
            content: msg.content,
            sender_name,
            created_at: msg.created_at,
          })
        }
      )
      .subscribe()

    return () => {
      mounted = false
      supabase.removeChannel(channel)
    }
  }, [eventId, chatId])

  // Real-time subscription for new messages
  useEffect(() => {
    if (!chat) return


    const supabase = createClient()
    const channel = supabase
      .channel(`chat-${chatId}-messages`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const newMsg = payload.new as Message

          if (newMsg.sender_id !== session?.eventUserId && session) {
            playBeep()
            showNotification(
              newMsg.message_type === 'candy_missed' ? 'A candy offer expired.' : newMsg.content,
              partner?.username || 'Chat',
            )
          }


          setMessages(prev => {
            if (prev.some(m => m.id === newMsg.id)) return prev
            return [...prev, newMsg]
          })
        }
      )
      .subscribe()

return () => {
       supabase.removeChannel(channel)
     }
   }, [chat, chatId, session?.eventUserId, partner?.username])

   // Real-time subscription for partner presence
   useEffect(() => {
     if (!partner) return

     const supabase = createClient()
     const channel = supabase
       .channel(`partner-${partner.id}-presence`)
       .on(
         'postgres_changes',
         { event: 'UPDATE', schema: 'public', table: 'event_users', filter: `id=eq.${partner.id}` },
         (payload) => {
           const updatedPartner = payload.new as EventUser
           setPartner(updatedPartner)
         }
       )
       .subscribe()

     return () => {
       supabase.removeChannel(channel)
     }
   }, [partner?.id])



  // Cleanup recording on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop())
      }
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current)
      }
    }
  }, [])


  // Live camera preview (video recording)
  const [isCameraReady, setIsCameraReady] = useState(false)
  const previewVideoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (!isRecording || recordingType !== 'video') {
      setIsCameraReady(false)
      return
    }

    const interval = setInterval(() => {
      const stream = streamRef.current
      const el = previewVideoRef.current
      if (stream && el) {
        try {
          el.srcObject = stream
          el.muted = true
          el.playsInline = true
          el.play().catch(() => {})
          setIsCameraReady(true)
          clearInterval(interval)
        } catch {
          // keep trying
        }
      }
    }, 200)

    return () => clearInterval(interval)
  }, [isRecording, recordingType])

  // Live event timer
  useEffect(() => {
    let interval: NodeJS.Timeout


      const updateTimer = (): void => {

      if (!event) {
        setTimeRemaining('')
        return
      }

      const now = Date.now()
      let endTime = 0

      if (event.ends_at) {
        endTime = new Date(event.ends_at).getTime()
      } else {
        const createdTime = new Date(event.created_at).getTime()
        endTime = createdTime + (event.duration_hours * 60 * 60 * 1000)
      }

      const remaining = endTime - now
      if (remaining <= 0) {
        // Event ended while user is still on the chat => show message and logout
        setTimeRemaining('Event ended')
        clearLocalSession()
        router.push('/')
        return
      }


      const hours = Math.floor(remaining / (1000 * 60 * 60))
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000)
      setTimeRemaining(`${hours}h ${minutes}m ${seconds}s`)
    }

    if (event) {
      updateTimer()
      interval = setInterval(updateTimer, 1000)
    }

    return () => {
      if (interval) clearInterval(interval)
    }
  }, [event])

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function sendMessage(content: string, type: 'text' | 'video' | 'audio' = 'text') {
    if (!session || !chat || !partner || isSending) return

    const supabase = createClient()
    const isBlocked = await hasBlockedRelation(supabase, session.eventUserId, partner.id)
    if (isBlocked) {
      router.push(`/show/${eventId}`)
      return
    }

    setIsSending(true)
    const replyToId = replyTo?.id || null
    setReplyTo(null)

    const { data, error } = await supabase
      .from('messages')
      .insert({
        chat_id: chatId,
        sender_id: session.eventUserId,
        content: content,
        reply_to_id: replyToId,
        message_type: type
      })
      .select()
      .single()

    if (error) {
      console.error('Send error:', error)
      // Still add the message locally so it shows - this is a workaround
      // In production you'd want proper error handling
      const tempMessage: Message = {
        id: `temp-${Date.now()}`,
        chat_id: chatId,
        sender_id: session.eventUserId,
        content: content,
        created_at: new Date().toISOString(),
        reply_to_id: replyToId,
        message_type: type,
      }
      setMessages(prev => [...prev, tempMessage])
    } else if (data) {
      // Add message to state immediately
      setMessages(prev => {
        if (prev.some(m => m.id === data.id)) return prev
        return [...prev, data]
      })
    }

    setIsSending(false)
    inputRef.current?.focus()
  }

  function handleTextSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isMultiSelectMode && selectedEmojis.length > 0) {
      const emojiMessage = selectedEmojis.join('')
      sendMessage(emojiMessage, 'text')
      setSelectedEmojis([])
      setIsMultiSelectMode(false)
      setShowEmojiPicker(false)
      return
    }
    if (!newMessage.trim() || isSending) return
    sendMessage(newMessage.trim(), 'text')
    setNewMessage('')
  }

  function onEmojiClick(emojiObject: any) {
    const emoji = emojiObject.emoji
    if (isMultiSelectMode) {
      setSelectedEmojis(prev => {
        if (prev.includes(emoji)) {
          return prev.filter(e => e !== emoji)
        }
        return [...prev, emoji]
      })
    } else {
      setNewMessage(prev => prev + emoji)
      setShowEmojiPicker(false)
    }
  }

  function toggleMultiSelectMode() {
    setIsMultiSelectMode(!isMultiSelectMode)
    if (!isMultiSelectMode) {
      setSelectedEmojis([])
    }
  }

  async function sendSelectedEmojis() {
    if (selectedEmojis.length === 0) return
    const emojiMessage = selectedEmojis.join('')
    await sendMessage(emojiMessage, 'text')
    setSelectedEmojis([])
    setIsMultiSelectMode(false)
    setShowEmojiPicker(false)
  }

  function setReply(message: Message) {
    setReplyTo(message)
  }

function cancelReply() {
     setReplyTo(null)
   }

   async function reportUser() {
     if (!partner || !reportReason.trim() || !chat || isProcessingAction) return

     setIsProcessingAction(true)
     const supabase = createClient()

     const { error: reportError } = await supabase.from('reports').insert({
       event_id: eventId,
       reporter_id: session?.eventUserId,
       reported_id: partner.id,
       reason: reportReason,
     })

     if (!reportError && session) {
       const { data: hostData } = await supabase
         .from('event_users')
         .select('id')
         .eq('event_id', eventId)
         .eq('username', 'HOST')
         .single()

       if (hostData) {
         const findHostChat = () => supabase
           .from('chats')
           .select('id, is_active')
           .eq('event_id', eventId)
           .or(
             `and(user1_id.eq.${session.eventUserId},user2_id.eq.${hostData.id}),and(user1_id.eq.${hostData.id},user2_id.eq.${session.eventUserId})`
           )
           .order('is_active', { ascending: false })
           .order('created_at', { ascending: true })
           .limit(1)
           .maybeSingle()

         const { data: existingHostChat, error: lookupError } = await findHostChat()
         if (lookupError) console.error('Could not look up report host chat:', lookupError)

         let hostChatId = existingHostChat?.id

         if (existingHostChat && !existingHostChat.is_active) {
           const { error: reactivateError } = await supabase
             .from('chats')
             .update({ is_active: true })
             .eq('id', existingHostChat.id)
           if (reactivateError) {
             console.error('Could not reopen report host chat:', reactivateError)
             const { data: activeChat, error: reloadError } = await findHostChat()
             if (reloadError) console.error('Could not reload report host chat:', reloadError)
             hostChatId = activeChat?.is_active ? activeChat.id : null
           }
         }

         if (!hostChatId) {
           const { data: newHostChat, error: createError } = await supabase
             .from('chats')
             .insert({
               event_id: eventId,
               user1_id: session.eventUserId,
               user2_id: hostData.id,
               is_active: true,
             })
             .select('id')
             .single()

           hostChatId = newHostChat?.id || null
           if (!hostChatId && createError?.code === '23505') {
             const { data: raceWinner, error: raceError } = await findHostChat()
             if (raceError) console.error('Could not reload report host chat after a concurrent create:', raceError)
             hostChatId = raceWinner?.is_active ? raceWinner.id : null
           } else if (createError) {
             console.error('Could not create report host chat:', createError)
           }
         }

         if (hostChatId) {
           await supabase.from('messages').insert({
             chat_id: hostChatId,
             sender_id: session.eventUserId,
             content: JSON.stringify({
               type: 'user_report',
               reported_id: partner.id,
               reason: reportReason.trim(),
             }),
             message_type: 'text',
           })
         }
       }
     }

     setShowReportDialog(false)
     setReportReason('')
     setIsProcessingAction(false)
   }

   async function blockUser() {
     if (!partner || !chat || !session || isProcessingAction) return

     setIsProcessingAction(true)
     const supabase = createClient()

     await supabase.from('blocked_users').insert({
       event_id: eventId,
       blocker_id: session.eventUserId,
       blocked_id: partner.id,
     })

     await supabase.from('chats').update({ is_active: false }).eq('id', chat.id)

     setShowBlockDialog(false)
     setIsProcessingAction(false)
     router.push(`/show/${eventId}`)
   }

  // Start video recording
  async function startVideoRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      streamRef.current = stream

      const mediaRecorder = new MediaRecorder(stream)
      mediaRecorderRef.current = mediaRecorder

      const chunks: BlobPart[] = []

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      }

mediaRecorder.onstop = async () => {
        try {
          // Ensure all final chunks are collected before creating the blob
          if (chunks.length === 0) {
            console.warn('Video onstop: no chunks captured')
            return
          }

          const blob = new Blob(chunks, { type: 'video/webm' })
          const formData = new FormData()
          formData.append('file', blob, 'video.webm')
          formData.append('eventId', eventId)
          formData.append('chatId', chatId)

          const uploadRes = await fetch('/api/upload-message-media', {
            method: 'POST',
            body: formData,
          })

          if (!uploadRes.ok) {
            console.error('Upload failed:', await uploadRes.text())
            return
          }

          const data = await uploadRes.json()
          if (data?.url) {
            await sendMessage(data.url, data.type || 'video')
          } else {
            console.error('Upload response missing url:', data)
          }
        } catch (err) {
          console.error('Video onstop error:', err)
        } finally {
          if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop())
          }
        }
      }

      // Start recording (keep it consistent with auto-stop timing)
      mediaRecorder.start(1000)
      setIsRecording(true)

      setRecordingType('video')
      setRecordingTime(0)

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => {
          if (prev >= 2) {
            stopRecording()
            return 3
          }
          return prev + 1
        })
      }, 1000)

    } catch (error) {
      console.error('Video recording error:', error)
    }
  }

  async function publishSocialVideo(
    blob: Blob | null,
    recordingMode: 'selfie' | 'back',
    durationSeconds: number,
  ) {
    if (!blob || !postCaptureType || !session) {
      setPostError('Could not identify this video post. Please record it again.')
      return
    }

    setIsPublishingPost(true)
    setPostError(null)
    setPostNotice(null)
    try {
      const formData = new FormData()
      formData.append('file', blob, blob.type.includes('mp4') ? 'video.mp4' : 'video.webm')
      formData.append('postType', postCaptureType)
      formData.append('recordingMode', recordingMode)
      formData.append('durationSeconds', String(durationSeconds))

      const response = await fetch(`/api/events/${eventId}/posts`, {
        method: 'POST',
        headers: { 'x-event-session-token': session.sessionToken },
        body: formData,
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || `Could not post to ${postCaptureType.toUpperCase()}.`)

      setPostNotice(`Posted to ${postCaptureType.toUpperCase()}.`)
      setPostCaptureType(null)
    } catch (publishError) {
      setPostError(publishError instanceof Error ? publishError.message : 'Could not publish your video.')
    } finally {
      setIsPublishingPost(false)
    }
  }

  // Start audio recording
  async function startAudioRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream

      const mediaRecorder = new MediaRecorder(stream)
      mediaRecorderRef.current = mediaRecorder

      const chunks: BlobPart[] = []

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      }

      mediaRecorder.onstop = async () => {
        const blob = new Blob(chunks, { type: 'audio/webm' })

        const formData = new FormData()
        formData.append('file', blob, 'audio.webm')
        formData.append('eventId', eventId)
        formData.append('chatId', chatId)

        const uploadRes = await fetch('/api/upload-message-media', {
          method: 'POST',
          body: formData,
        })

        if (uploadRes.ok) {
          const { url, type } = await uploadRes.json()
          await sendMessage(url, type)
        }

        if (streamRef.current) {
          streamRef.current.getTracks().forEach(track => track.stop())
        }
      }

      mediaRecorder.start(1000)
      setIsRecording(true)
      setRecordingType('audio')
      setRecordingTime(0)

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => {
          if (prev >= 2) {
            stopRecording()
            return 3
          }
          return prev + 1
        })
      }, 1000)

    } catch (error) {
      console.error('Audio recording error:', error)
    }
  }

  function stopRecording() {
    // Stop the recorder even if React state hasn't updated yet.
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop()
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current)
    }
    setIsRecording(false)
    setRecordingType(null)
    setRecordingTime(0)
  }

  // Beep sound
  const playBeep = useCallback(() => {
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)()
      const oscillator = audioContext.createOscillator()
      const gainNode = audioContext.createGain()

      oscillator.connect(gainNode)
      gainNode.connect(audioContext.destination)

      oscillator.frequency.value = 800
      oscillator.type = 'sine'

      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime)
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2)

      oscillator.start(audioContext.currentTime)
      oscillator.stop(audioContext.currentTime + 0.2)
      setTimeout(() => audioContext.close(), 300)
    } catch (e) {
      console.warn('Audio not supported', e)
    }
  }, [])

  // Browser notification
  const showNotification = useCallback((content: string, username: string) => {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('New message from ' + username, {
        body: content.length > 50 ? content.slice(0, 50) + '...' : content,
        icon: '/logo.png',
        tag: 'chat-' + chatId,
      })
    }
  }, [chatId])

  if (isLoading || !session) {
    return (
      <main className="min-h-dvh flex items-center justify-center bg-background">
        <Spinner className="w-8 h-8" />
      </main>
    )
  }

  if (postCaptureType) {
    return (
      <SelfieCapture
        variant="peep"
        purpose={postCaptureType}
        recordOnCameraChoice
        onCapture={publishSocialVideo}
        onBack={() => {
          setPostCaptureType(null)
          setPostError(null)
        }}
        isLoading={isPublishingPost}
        error={postError}
      />
    )
  }

  return (
    <main className="min-h-dvh flex flex-col bg-background">
      {/* Broadcast popup */}
      {broadcastMsg && (
        <div className="fixed top-20 right-4 left-4 md:right-auto md:left-auto md:max-w-sm z-50">
          <div className="bg-black/95 backdrop-blur-lg border border-purple-500/50 rounded-2xl shadow-2xl p-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0">
                <div className="w-10 h-10 rounded-full bg-linear-to-r from-purple-600 to-pink-600 flex items-center justify-center">
                  <Crown className="w-5 h-5 text-white" />
                </div>
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="text-purple-400 font-bold text-sm">{broadcastMsg.sender_name}</p>
                  <p className="text-white/40 text-xs">{new Date(broadcastMsg.created_at).toLocaleTimeString()}</p>
                </div>
                <p className="text-white text-sm mt-1">{broadcastMsg.content}</p>
              </div>
              <button className="text-white/50 hover:text-white/80" onClick={() => setBroadcastMsg(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recording Overlay (video preview) */}
{isRecording && recordingType === 'video' && (

        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center">
          <div className="relative w-[320px] max-w-[90vw]">
            <video
              ref={previewVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-auto rounded-2xl border border-white/10"
            />
            <div className="absolute -top-2 -right-2 bg-white text-black rounded-full px-2 py-1 text-sm font-bold">
              {recordingTime}s
            </div>
          </div>
          <div className="text-center mt-4 space-y-2">
            <p className="text-white text-lg font-semibold">Recording video...</p>
            <p className="text-white text-sm">Auto-send in {3 - recordingTime}s</p>
          </div>
        </div>
      )}

      <Dialog open={showVideoOptions} onOpenChange={setShowVideoOptions}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record a video</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Button
              className="w-full justify-start"
              onClick={() => {
                setShowVideoOptions(false)
                void startVideoRecording()
              }}
            >
              <Video className="mr-2 h-4 w-4" />
              Send a 3-second chat video
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={!candyGameComplete}
              onClick={() => {
                setShowVideoOptions(false)
                setPostError(null)
                setPostCaptureType('dump')
              }}
            >
              {!candyGameComplete
                ? <LockKeyhole className="mr-2 h-4 w-4" />
                : <Video className="mr-2 h-4 w-4" />}
              DUMP video · 3s selfie or 9s back camera
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={!candyGameComplete}
              onClick={() => {
                setShowVideoOptions(false)
                setPostError(null)
                setPostCaptureType('shop')
              }}
            >
              {!candyGameComplete
                ? <LockKeyhole className="mr-2 h-4 w-4" />
                : <Video className="mr-2 h-4 w-4" />}
              SHOP video · 9s back camera only
            </Button>
            {!candyGameComplete && (
              <p className="text-center text-xs text-muted-foreground">
                Get all five candies the same color to unlock DUMP and SHOP.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>


      {/* Stylish blocked popup */}
      {blockedPopupOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black/80 backdrop-blur-md shadow-2xl">
            <div className="p-5 border-b border-white/10">
              <p className="text-sm font-semibold text-white/80">Conversation</p>
              <h2 className="text-lg font-bold text-white">Blocked</h2>
            </div>
            <div className="p-5">
              <p className="text-white/70 text-sm leading-relaxed">{blockedPopupText}</p>
            </div>
            <div className="p-5 flex justify-end">
              <Button
                onClick={() => {
                  setBlockedPopupOpen(false)
                  router.push(`/show/${eventId}`)
                }}
                className="rounded-full bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white"
              >
                Back to chat list
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-lg border-b border-border/50 shadow-lg">
        {event && timeRemaining && (
          <div className="w-full p-3 bg-linear-to-r from-primary/20 to-primary/10 border-b border-primary/30">
            <div className="flex items-center justify-center gap-2 font-mono font-bold text-lg">
              <Clock className="h-5 w-5" />
              <span>{timeRemaining}</span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 p-4">
<Button variant="ghost" size="icon" onClick={() => router.push(`/show/${eventId}`)}>
            <ArrowLeft className="h-5 w-5" />
          </Button>

{(() => {
             const selfieUrl = (partner?.selfie_url || '').trim()
             const showFallback = failedPartnerSelfie || selfieUrl.length === 0
             const isActive = partner?.is_active && !partner?.last_seen
             return showFallback ? (
               <div className="relative">
                 <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center">
                   <User className="h-5 w-5 text-muted-foreground" />
                 </div>
                 {isActive && (
                   <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 rounded-full border-2 border-background"></div>
                 )}
               </div>
             ) : (
               <div className="relative">
                 <img
                   src={selfieUrl}
                   alt={partner?.username || 'Partner'}
                   className="w-10 h-10 rounded-full object-cover"
                   onError={() => setFailedPartnerSelfie(true)}
                 />
                 {isActive && (
                   <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-green-500 rounded-full border-2 border-background"></div>
                 )}
               </div>
             )
           })()}

           <div className="flex-1 min-w-0">
             <h1 className="font-semibold text-foreground truncate">{partner?.username || 'Unknown'}</h1>
             <p className="text-xs text-muted-foreground">
               {partner?.is_active && !partner?.last_seen
                 ? 'Online'
                 : partner?.last_seen
                 ? `Last seen ${new Date(partner.last_seen).toLocaleTimeString()}`
                 : 'Offline'}
             </p>
           </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="w-8 h-8 p-0">
                <div className="flex flex-col gap-1">
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                </div>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setShowReportDialog(true)}>
                Report User
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowBlockDialog(true)} className="text-destructive">
                Block User
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Report Dialog */}
      <Dialog open={showReportDialog} onOpenChange={setShowReportDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report {partner?.username}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Why are you reporting this user?"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
            />
            <Button onClick={reportUser} disabled={!reportReason.trim() || isProcessingAction} className="w-full">
              Submit Report
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Block Dialog */}
      <Dialog open={showBlockDialog} onOpenChange={setShowBlockDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Block {partner?.username}?</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              This will end the conversation and prevent future messages from this user.
            </p>

            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setShowBlockDialog(false)}
                className="flex-1"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={blockUser}
                disabled={isProcessingAction}
                className="flex-1"
              >
                Block
              </Button>
            </div>
          </div>
        </DialogContent>
         </Dialog>

         {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center p-8">
            <p className="text-muted-foreground">
              Start the conversation! Say hi to {partner?.username}.
            </p>
          </div>
        ) : (
          messages.map((message) => {
            const isOwn = message.sender_id === session.eventUserId
            const messageType = message.message_type
              || 'text'

            if (messageType === 'candy_missed') {
              return (
                <div key={message.id} className="flex justify-center">
                  <div
                    className="max-w-[85%] rounded-full border border-amber-400/20 bg-amber-950/30 px-4 py-2 text-center text-xs text-amber-100/80"
                    role="note"
                  >
                    {isOwn
                      ? `Your ${message.content} candy offer to ${partner?.username || 'your chat partner'} expired.`
                      : `You missed a ${message.content} candy from ${partner?.username || 'your chat partner'}.`}
                    <span className="ml-2 text-[10px] text-amber-100/50">
                      {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              )
            }

            return (
              <div
                key={message.id}
                className={`flex ${isOwn ? 'justify-end' : 'justify-start'} group`}
              >
                <div
                  className={`max-w-[70%] px-4 py-2 rounded-2xl relative ${isOwn
                    ? 'bg-primary text-primary-foreground rounded-br-md'
                    : 'bg-secondary text-secondary-foreground rounded-bl-md'
                    }`}
                >
                  {messageType === 'video' && message.content && (
                    <video
                      src={message.content}
                      controls
                      playsInline
                      className="max-w-full rounded-lg max-h-75"
                    />
                  )}

                  {messageType === 'audio' && message.content && (
                    <audio
                      src={message.content}
                      controls
                      className="max-w-full"
                      controlsList="nodownload"
                    />
                  )}

                  {messageType === 'text' && (
                    <p className="text-sm whitespace-pre-wrap wrap-break-word">{message.content}</p>
                  )}

                  <p className={`text-xs mt-1 ${isOwn ? 'text-primary-foreground/60' : 'text-muted-foreground'}`}>
                    {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="absolute top-1 right-1 h-7 w-7 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-accent/50 rounded-full"
                        aria-label="Chat message options"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent sideOffset={5} align="end" className="w-32 p-1">
                      <DropdownMenuItem
                        onClick={() => setReply(message)}
                        className="cursor-pointer text-xs py-1.5"
                      >
                        Reply
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                </div>
              </div>
            )
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="sticky bottom-0 bg-background border-t border-border/50 p-4">
        {session && partner && chat && !candyGameComplete && (
          <CandyMatchGame
            chatId={chat.id}
            sessionToken={session.sessionToken}
            partnerName={partner.username}
            onOpenChat={(offerChatId) => router.push(`/show/${eventId}/chat/${offerChatId}`)}
            onCompletionChange={setCandyGameComplete}
          />
        )}
        {candyGameComplete && (
          <p className="mb-3 text-center text-xs text-emerald-400" role="status">
            Candy game complete. DUMP and SHOP are available whenever you want to record.
          </p>
        )}
        {postNotice && (
          <p className="mb-2 text-center text-xs text-emerald-400" role="status">{postNotice}</p>
        )}

        {replyTo && (
          <div className="mb-3 p-3 bg-accent/50 rounded-lg border flex items-start gap-2">
            <button onClick={cancelReply} className="text-muted-foreground hover:text-foreground">
              <X className="h-3 w-3" />
            </button>
            <p className="text-xs text-muted-foreground flex-1">
              Replying to: {replyTo.content.length > 50 ? replyTo.content.slice(0, 50) + '...' : replyTo.content}
            </p>
          </div>
        )}

        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-10 w-10 shrink-0"
            onClick={() => setShowVideoOptions(true)}
            title="Choose where to post a video"
          >
            <Video className="h-5 w-5" />
          </Button>

          {/* Removed voice note (audio) + sticker picker buttons */}

          <form onSubmit={handleTextSubmit} className="flex-1 flex gap-2">
            <Input
              ref={inputRef}
              placeholder="Type a message..."
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              className="flex-1 bg-input"
              autoComplete="off"
            />
            <Button
              type="submit"
              size="icon"
              disabled={!newMessage.trim() || isSending}
            >
              {isSending ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            </Button>
          </form>
        </div>
      </div>

    </main>
  )
}