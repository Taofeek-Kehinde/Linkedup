import type { createAdminClient } from '@/lib/supabase/admin'

type AdminClient = ReturnType<typeof createAdminClient>

export type CandyColor = 'red' | 'purple' | 'blue' | 'green' | 'yellow'

const CANDY_COLORS: CandyColor[] = ['red', 'purple', 'blue', 'green', 'yellow']

type CandyRoundRow = {
  chat_id: string
  created_at: string
  user1_color: CandyColor | null
  user2_color: CandyColor | null
  user1_gave_color: CandyColor | null
  user2_gave_color: CandyColor | null
}

export type IncomingCandyOffer = {
  chatId: string
  partnerId: string
  color: CandyColor
  expiresAt: string
}

type CandyInventoryRow = {
  red_count: number
  purple_count: number
  blue_count: number
  green_count: number
  yellow_count: number
}

export type CandyInventoryProgress = {
  inventory: CandyColor[] | null
  reservedColors: CandyColor[]
  pendingChatIds: string[]
  incomingOffers: IncomingCandyOffer[]
  partnerIds: string[]
  complete: boolean | null
  error: string | null
}

function emptyProgress(error: string): CandyInventoryProgress {
  return {
    inventory: null,
    reservedColors: [],
    pendingChatIds: [],
    incomingOffers: [],
    partnerIds: [],
    complete: null,
    error,
  }
}

export async function getCandyInventoryProgress(
  adminClient: AdminClient,
  participantId: string,
): Promise<CandyInventoryProgress> {
  const { error: expiryError } = await adminClient.rpc('expire_event_candy_offers', {
    p_participant_id: participantId,
  })

  if (expiryError) {
    console.error('Candy offer expiry failed:', expiryError)
    return emptyProgress(expiryError.code === '42883' || expiryError.code === 'PGRST202'
      ? 'Candy offer timeout setup is incomplete. Apply scripts/037_expire_candy_offers.sql and scripts/040_persist_missed_candy_offers.sql in Supabase.'
      : 'Could not expire pending candy offers.')
  }

  const { data: inventoryRow, error: inventoryError } = await adminClient
    .from('event_candy_inventories')
    .select('red_count, purple_count, blue_count, green_count, yellow_count')
    .eq('participant_id', participantId)
    .maybeSingle()

  if (inventoryError) {
    console.error('Candy inventory lookup failed:', inventoryError)
    return emptyProgress(inventoryError.code === '42P01'
      ? 'Candy game setup is incomplete. Apply scripts/036_event_candy_inventory.sql in Supabase.'
      : 'Could not load candy inventory.')
  }

  let inventoryCounts = inventoryRow as CandyInventoryRow | null
  if (!inventoryCounts) {
    const { error: insertError } = await adminClient
      .from('event_candy_inventories')
      .insert({ participant_id: participantId })

    if (insertError && insertError.code !== '23505') {
      console.error('Candy inventory initialization failed:', insertError)
      return emptyProgress('Could not initialize candy inventory.')
    }

    const { data: initializedInventory, error: retryError } = await adminClient
      .from('event_candy_inventories')
      .select('red_count, purple_count, blue_count, green_count, yellow_count')
      .eq('participant_id', participantId)
      .maybeSingle()

    if (retryError || !initializedInventory) {
      console.error('Candy inventory reload failed:', retryError)
      return emptyProgress('Could not load candy inventory.')
    }
    inventoryCounts = initializedInventory as CandyInventoryRow
  }

  const inventory = CANDY_COLORS.flatMap((color) =>
    Array.from({ length: inventoryCounts[`${color}_count`] }, () => color),
  )

  if (inventory.length !== 5) {
    console.error('Candy inventory does not contain exactly five candies.')
    return emptyProgress('Candy inventory is inconsistent.')
  }

  const { data: chats, error: chatsError } = await adminClient
    .from('chats')
    .select('id, user1_id, user2_id, is_active')
    .or(`user1_id.eq.${participantId},user2_id.eq.${participantId}`)

  if (chatsError) {
    console.error('Candy swap chat lookup failed:', chatsError)
    return emptyProgress('Could not load candy swap history.')
  }

  const chatById = new Map((chats ?? []).map((chat) => [chat.id, chat]))
  const chatIds = [...chatById.keys()]
  const partnerIds = new Set<string>()
  const reservedColors: CandyColor[] = []
  const pendingChatIds = new Set<string>()
  const incomingOffers: IncomingCandyOffer[] = []

  if (chatIds.length > 0) {
    const { data: rounds, error: roundsError } = await adminClient
      .from('chat_candy_rounds')
      .select('chat_id, created_at, user1_color, user2_color, user1_gave_color, user2_gave_color')
      .in('chat_id', chatIds)

    if (roundsError) {
      console.error('Candy swap history lookup failed:', roundsError)
      return emptyProgress('Could not load candy swap history.')
    }

    for (const round of (rounds ?? []) as CandyRoundRow[]) {
      const chat = chatById.get(round.chat_id)
      if (!chat) continue

      const isUser1 = chat.user1_id === participantId
      if (round.user1_color !== null && round.user2_color !== null) {
        partnerIds.add(isUser1 ? chat.user2_id : chat.user1_id)
        continue
      }

      const offeredColor = isUser1 ? round.user1_gave_color : round.user2_gave_color
      pendingChatIds.add(round.chat_id)
      if (offeredColor !== null) reservedColors.push(offeredColor)

      const partnerOfferColor = isUser1 ? round.user2_gave_color : round.user1_gave_color
      if (partnerOfferColor !== null && chat.is_active) {
        incomingOffers.push({
          chatId: round.chat_id,
          partnerId: isUser1 ? chat.user2_id : chat.user1_id,
          color: partnerOfferColor,
          expiresAt: new Date(new Date(round.created_at).getTime() + 10_000).toISOString(),
        })
      }
    }
  }

  const complete = inventory.every((color) => color === inventory[0])

  return {
    inventory,
    reservedColors,
    pendingChatIds: [...pendingChatIds],
    incomingOffers,
    partnerIds: [...partnerIds],
    complete,
    error: null,
  }
}
