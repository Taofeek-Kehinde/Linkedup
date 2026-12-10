// Database types
export interface Event {
  id: string
  event_code: string
  show_name: string
  location: string | null
  locations: string[] | null
  duration_hours: number
  status: 'upcoming' | 'live' | 'ended' | 'archived'
  host_id: string | null
  starts_at: string | null
  ends_at: string | null
  scheduled_start_at: string | null
  host_selfie_url: string | null
  hidden_from_public?: boolean
  created_at: string
}

export interface EventUser {
  id: string
  event_id: string
  username: string
  vibe_key: string
  selfie_url: string | null
  session_token: string
  is_upgraded: boolean
  is_vip: boolean
  is_active: boolean
  last_seen: string | null
  auth_user_id: string | null
  location: string | null
  created_at: string
  joined_via_qr?: boolean
  candy_completed_at?: string | null
}

export interface Chat {
  id: string
  event_id: string
  user1_id: string
  user2_id: string
  is_active: boolean
  created_at: string
}

export interface Message {
  id: string
  chat_id: string
  sender_id: string
  content: string
  created_at: string
  reply_to_id: string | null
  message_type: 'text' | 'video' | 'audio' | 'candy_missed'
}

export interface BlockedUser {
  id: string
  event_id: string
  blocker_id: string
  blocked_id: string
  created_at: string
}

// Extended types with relations
export interface EventUserWithEvent extends EventUser {
  event?: Event
}

export interface ChatWithUsers extends Chat {
  user1?: EventUser
  user2?: EventUser
  messages?: Message[]
}

export interface MessageWithSender extends Message {
  sender?: EventUser
}

// Session types
export interface UserSession {
  eventUserId: string
  eventId: string
  username: string
  vibeKey: string
  sessionToken: string
  selfieUrl: string | null
  isUpgraded: boolean
  isVip: boolean
  isActive: boolean
  joinedViaQr?: boolean
}

// Form types
export interface CreateEventForm {
  showName: string
  locations: string[]
  durationHours: number
  scheduledStartAt?: string
}

export interface JoinEventForm {
  eventCode: string
}

export interface RejoinForm {
  username: string
  vibeKey: string
}
