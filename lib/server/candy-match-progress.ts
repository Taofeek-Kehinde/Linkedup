import type { createAdminClient } from '@/lib/supabase/admin'

type AdminClient = ReturnType<typeof createAdminClient>

export async function getCandyMatchCount(
  adminClient: AdminClient,
  participantId: string,
): Promise<{ count: number | null; error: string | null }> {
  const { data: chats, error: chatsError } = await adminClient
    .from('chats')
    .select('id')
    .or(`user1_id.eq.${participantId},user2_id.eq.${participantId}`)

  if (chatsError) {
    console.error('Candy match chat lookup failed:', chatsError)
    return { count: null, error: 'Could not load candy match progress.' }
  }

  const chatIds = (chats ?? []).map((chat) => chat.id)
  if (chatIds.length === 0) return { count: 0, error: null }

  const { data: rounds, error: roundsError } = await adminClient
    .from('chat_candy_rounds')
    .select('user1_color, user2_color')
    .in('chat_id', chatIds)

  if (roundsError) {
    console.error('Candy match progress lookup failed:', roundsError)
    return { count: null, error: 'Could not load candy match progress.' }
  }

  const count = (rounds ?? []).filter((round) =>
    round.user1_color !== null && round.user1_color === round.user2_color,
  ).length

  if (count >= 6) {
    const { error: completionError } = await adminClient
      .from('event_users')
      .update({ candy_completed_at: new Date().toISOString() })
      .eq('id', participantId)
      .is('candy_completed_at', null)

    if (completionError) {
      console.error('Candy game completion update failed:', completionError)
      return { count: null, error: 'Could not save candy game completion.' }
    }

    const { error: pendingRoundsError } = await adminClient
      .from('chat_candy_rounds')
      .delete()
      .in('chat_id', chatIds)
      .or('user1_color.is.null,user2_color.is.null')

    if (pendingRoundsError) {
      console.error('Completed candy game cleanup failed:', pendingRoundsError)
      return { count: null, error: 'Could not finish the candy game.' }
    }
  }

  return { count, error: null }
}
