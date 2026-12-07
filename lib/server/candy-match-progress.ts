import type { createAdminClient } from '@/lib/supabase/admin'

type AdminClient = ReturnType<typeof createAdminClient>

const SWAPS_TO_UNLOCK = 5

export async function getCandySwapProgress(
  adminClient: AdminClient,
  participantId: string,
): Promise<{ count: number | null; partnerIds: string[]; error: string | null }> {
  const { data: chats, error: chatsError } = await adminClient
    .from('chats')
    .select('id, user1_id, user2_id')
    .or(`user1_id.eq.${participantId},user2_id.eq.${participantId}`)

  if (chatsError) {
    console.error('Candy swap chat lookup failed:', chatsError)
    return { count: null, partnerIds: [], error: 'Could not load candy swap progress.' }
  }

  const chatById = new Map((chats ?? []).map((chat) => [chat.id, chat]))
  const chatIds = [...chatById.keys()]
  if (chatIds.length === 0) return { count: 0, partnerIds: [], error: null }

  const { data: rounds, error: roundsError } = await adminClient
    .from('chat_candy_rounds')
    .select('chat_id, user1_color, user2_color')
    .in('chat_id', chatIds)

  if (roundsError) {
    console.error('Candy swap progress lookup failed:', roundsError)
    return { count: null, partnerIds: [], error: 'Could not load candy swap progress.' }
  }

  const partnerIds = new Set<string>()
  for (const round of rounds ?? []) {
    if (round.user1_color === null || round.user2_color === null) continue

    const chat = chatById.get(round.chat_id)
    if (!chat) {
      console.error('Completed candy swap references an unknown chat:', round.chat_id)
      return { count: null, partnerIds: [], error: 'Could not load candy swap progress.' }
    }

    partnerIds.add(chat.user1_id === participantId ? chat.user2_id : chat.user1_id)
  }

  const partners = [...partnerIds]
  if (partners.length >= SWAPS_TO_UNLOCK) {
    const { error: completionError } = await adminClient
      .from('event_users')
      .update({ candy_completed_at: new Date().toISOString() })
      .eq('id', participantId)
      .is('candy_completed_at', null)

    if (completionError) {
      console.error('Candy swap completion update failed:', completionError)
      return { count: null, partnerIds: partners, error: 'Could not save candy swap completion.' }
    }

    const { error: pendingSwapsError } = await adminClient
      .from('chat_candy_rounds')
      .delete()
      .in('chat_id', chatIds)
      .or('user1_color.is.null,user2_color.is.null')

    if (pendingSwapsError) {
      console.error('Completed candy swap cleanup failed:', pendingSwapsError)
      return { count: null, partnerIds: partners, error: 'Could not finish candy swaps.' }
    }
  }

  return { count: partners.length, partnerIds: partners, error: null }
}
