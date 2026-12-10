'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Candy, Clock3, LockKeyhole } from 'lucide-react'
import Image from 'next/image'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

type CandyColor = 'red' | 'yellow' | 'green' | 'blue' | 'purple'

type IncomingCandyOffer = {
  chatId: string
  partnerId: string
  color: CandyColor
  expiresAt: string
  partnerName: string
}

type CandyGameState = {
  inventory: CandyColor[]
  reservedColors: CandyColor[]
  incomingOffer: IncomingCandyOffer | null
  pendingColor: CandyColor | null
  partnerPendingColor: CandyColor | null
  pendingExpiresAt: string | null
  pendingElsewhere: boolean
  partnerPendingElsewhere: boolean
  waitingForPartner: boolean
  hasSwappedWithPartner: boolean
  gameComplete: boolean
  partnerComplete: boolean
  canPick: boolean
  featuresUnlocked: boolean
}

type CandyMatchGameProps = {
  chatId: string
  sessionToken: string
  partnerName: string
  hasQrFeedAccess?: boolean
  onOpenChat: (chatId: string) => void
  onCompletionChange?: (complete: boolean) => void
}

const CANDY_IMAGE_BY_COLOR: Record<CandyColor, string> = {
  red: '/candies/one.jpeg',
  purple: '/candies/two.jpeg',
  blue: '/candies/three.jpeg',
  green: '/candies/four.jpeg',
  yellow: '/candies/five.jpeg',
}

export function CandyMatchGame({
  chatId,
  sessionToken,
  partnerName,
  hasQrFeedAccess = false,
  onOpenChat,
  onCompletionChange,
}: CandyMatchGameProps) {
  const [game, setGame] = useState<CandyGameState | null>(null)
  const [countdownNow, setCountdownNow] = useState(Date.now())
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [repeatSwapPromptOpen, setRepeatSwapPromptOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const previousGameRef = useRef<CandyGameState | null>(null)
  const noticeTimeoutRef = useRef<number | null>(null)

  const notifyCandySwap = useCallback((message: string) => {
    setNotice(message)
    if (noticeTimeoutRef.current !== null) {
      window.clearTimeout(noticeTimeoutRef.current)
    }
    noticeTimeoutRef.current = window.setTimeout(() => setNotice(null), 6000)

    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Candy swap', {
        body: message,
        icon: '/logo.png',
        tag: `candy-${chatId}`,
      })
    }
  }, [chatId])

  const loadGame = useCallback(async () => {
    try {
      const response = await fetch(`/api/chats/${chatId}/candy`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const result = await response.json() as CandyGameState & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not load candy swaps.')
      const previousGame = previousGameRef.current
      if (
        result.partnerPendingColor
        && (!previousGame?.partnerPendingColor || previousGame.pendingExpiresAt !== result.pendingExpiresAt)
      ) {
        notifyCandySwap(`${partnerName} offered ${result.partnerPendingColor}. Reply within 10 seconds.`)
      } else if (previousGame?.partnerPendingColor && !result.partnerPendingColor && !result.hasSwappedWithPartner) {
        notifyCandySwap(`${partnerName}'s candy offer expired. You can try again or swap with someone else.`)
      }
      if (previousGame?.waitingForPartner && !result.waitingForPartner) {
        notifyCandySwap(result.hasSwappedWithPartner
          ? `${partnerName} accepted your candy offer.`
          : `Your candy offer to ${partnerName} expired. You can try again or swap with someone else.`)
      }
      previousGameRef.current = result
      setGame(result)
      onCompletionChange?.(result.gameComplete)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load candy swaps.')
    } finally {
      setIsLoading(false)
    }
  }, [chatId, notifyCandySwap, onCompletionChange, partnerName, sessionToken])

  useEffect(() => {
    void loadGame()
  }, [loadGame])

  useEffect(() => {
    if (!game) return

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadGame()
    }, game.waitingForPartner || game.partnerPendingColor ? 1000 : 2000)
    return () => window.clearInterval(intervalId)
  }, [Boolean(game), game?.waitingForPartner, game?.partnerPendingColor, loadGame])

  useEffect(() => {
    if (!game?.pendingExpiresAt || (!game.waitingForPartner && !game.partnerPendingColor)) return

    const timeoutId = window.setTimeout(
      () => void loadGame(),
      Math.max(0, new Date(game.pendingExpiresAt).getTime() - Date.now()) + 50,
    )
    return () => window.clearTimeout(timeoutId)
  }, [game?.pendingExpiresAt, game?.waitingForPartner, game?.partnerPendingColor, loadGame])

  useEffect(() => {
    if (!game?.pendingExpiresAt && !game?.incomingOffer) return

    const updateCountdown = () => setCountdownNow(Date.now())
    updateCountdown()
    const intervalId = window.setInterval(updateCountdown, 250)
    return () => window.clearInterval(intervalId)
  }, [game?.pendingExpiresAt, game?.incomingOffer?.expiresAt])

  useEffect(() => () => {
    if (noticeTimeoutRef.current !== null) window.clearTimeout(noticeTimeoutRef.current)
  }, [])

  async function submitCandy(color: CandyColor) {
    if (!game || isSubmitting) return
    if (game.hasSwappedWithPartner) {
      setRepeatSwapPromptOpen(true)
      return
    }
    if (!game.canPick || !game.inventory.includes(color)) return

    setIsSubmitting(true)
    setError(null)
    try {
      const response = await fetch(`/api/chats/${chatId}/candy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': sessionToken,
        },
        body: JSON.stringify({ color }),
      })
      const result = await response.json() as CandyGameState & { error?: string }
      if (!response.ok) {
        if (response.status === 409) {
          await loadGame()
          setError(result.error || 'That candy swap is no longer available.')
          return
        }
        throw new Error(result.error || 'Could not submit your candy offer.')
      }
      previousGameRef.current = result
      setGame(result)
      onCompletionChange?.(result.gameComplete)
      notifyCandySwap(result.waitingForPartner
        ? `You offered ${color}. ${partnerName} has 10 seconds to reply.`
        : `${partnerName} accepted your candy offer.`)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not submit your candy offer.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const selectedIndex = game?.pendingColor ? game.inventory.indexOf(game.pendingColor) : -1
  const reservedIndexes = new Set<number>()
  if (game) {
    const reservedByColor = new Map<CandyColor, number>()
    for (const color of game.reservedColors) {
      const reservedOffset = reservedByColor.get(color) ?? 0
      const index = game.inventory
        .map((inventoryColor, inventoryIndex) => inventoryColor === color ? inventoryIndex : -1)
        .filter((inventoryIndex) => inventoryIndex !== -1)[reservedOffset]
      if (index !== undefined) reservedIndexes.add(index)
      reservedByColor.set(color, reservedOffset + 1)
    }
  }

  const statusText = isLoading
    ? 'Loading candy swaps...'
    : game?.gameComplete
      ? 'All five candies match. DUMP + SHOP unlocked.'
      : game?.partnerComplete
        ? `${partnerName} completed their candy set. Choose someone else to swap with.`
        : game?.hasSwappedWithPartner
          ? `Your swap with ${partnerName} is final. Choose another chat to swap with someone else.`
          : game?.waitingForPartner && game.pendingColor
            ? `Your ${game.pendingColor} candy is waiting for ${partnerName}.`
            : game?.partnerPendingColor
              ? `${partnerName} offered ${game.partnerPendingColor}. Choose a different candy to complete the swap.`
              : game?.pendingElsewhere
                ? 'You have a candy offer waiting in another chat. Finish it before starting another swap.'
                : game?.partnerPendingElsewhere
                  ? `${partnerName} has a candy offer waiting in another chat.`
              : 'Choose one of your candies to offer.'

  const pendingSeconds = game?.pendingExpiresAt
    ? Math.max(0, Math.ceil((new Date(game.pendingExpiresAt).getTime() - countdownNow) / 1000))
    : 0
  const incomingOffer = game?.incomingOffer ?? null
  const incomingOfferSeconds = incomingOffer
    ? Math.max(0, Math.ceil((new Date(incomingOffer.expiresAt).getTime() - countdownNow) / 1000))
    : 0
  const showPendingCountdown = pendingSeconds > 0
    && Boolean(game?.waitingForPartner || game?.partnerPendingColor)

  return (
    <>
      {showPendingCountdown && (
        <div
          className="fixed left-1/2 top-3 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-purple-300/40 bg-purple-950/95 px-4 py-2 text-sm text-white shadow-xl"
          role="status"
          aria-live="polite"
        >
          <Clock3 className="h-4 w-4 shrink-0" />
          <span>
            {game?.partnerPendingColor
              ? `Reply to ${partnerName} in`
              : `Your offer expires in`}
          </span>
          <span className="font-mono font-bold tabular-nums">{pendingSeconds}s</span>
        </div>
      )}
      {incomingOffer && incomingOfferSeconds > 0 && (
        <div
          className="fixed left-1/2 top-14 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-emerald-300/40 bg-emerald-950/95 px-4 py-3 text-sm text-white shadow-xl"
          role="status"
          aria-live="polite"
        >
          <div className="min-w-0">
            <p className="font-semibold">{incomingOffer.partnerName} wants to swap candy with you</p>
            <p className="text-xs text-emerald-100/80">
              Reply in {incomingOfferSeconds}s - {incomingOffer.color} candy offered
            </p>
          </div>
          <button
            type="button"
            className="shrink-0 rounded-lg bg-emerald-300 px-3 py-1.5 text-xs font-semibold text-emerald-950 hover:bg-emerald-200"
            onClick={() => onOpenChat(incomingOffer.chatId)}
          >
            Open chat
          </button>
        </div>
      )}
      <section className="mb-3 rounded-xl border border-purple-500/30 bg-gradient-to-r from-purple-950/70 to-fuchsia-950/50 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-purple-200">
          <Candy className="h-4 w-4" />
          CANDY SWAP
        </div>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {game?.inventory.map((color, index) => {
          const isSelected = index === selectedIndex
          return (
            <button
              key={index}
              type="button"
              className={`flex min-w-0 items-center justify-center rounded-lg p-1 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50 ${game.hasSwappedWithPartner ? 'opacity-50' : ''}`}
              aria-label={game.hasSwappedWithPartner
                ? `${color} candy locked; swap with ${partnerName} is final`
                : game.partnerPendingColor === color
                  ? `${color} candy unavailable because your partner offered the same color`
                  : reservedIndexes.has(index)
                    ? `${color} candy reserved for another pending swap`
                    : `Offer ${color} candy`}
              aria-pressed={isSelected}
              disabled={isLoading
                || isSubmitting
                || (!game.canPick && !game.hasSwappedWithPartner)
                || (!game.hasSwappedWithPartner && game.partnerPendingColor === color)
                || (!game.hasSwappedWithPartner && reservedIndexes.has(index))}
              onClick={() => void submitCandy(color)}
            >
              <span className={`relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-full ${isSelected ? 'ring-2 ring-white ring-offset-2 ring-offset-purple-950' : ''}`}>
                <Image src={CANDY_IMAGE_BY_COLOR[color]} alt="" width={48} height={48} className="h-full w-full object-cover" />
                {game.hasSwappedWithPartner
                  ? <LockKeyhole className="absolute h-4 w-4 text-white drop-shadow" />
                  : isSelected
                    ? <Check className="absolute h-4 w-4 text-white drop-shadow" />
                    : null}
              </span>
            </button>
          )
        })}
      </div>

      <p className="mt-2 min-h-8 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-center text-xs text-purple-100/90" aria-live="polite">
        {statusText}
      </p>
      <p className="mt-1 text-center text-[10px] text-purple-200/70" aria-live="polite">
        {game?.featuresUnlocked
          ? 'Candy crown earned. DUMP + SHOP unlocked.'
          : hasQrFeedAccess
            ? 'QR check-in unlocks DUMP + SHOP. Match all five candies to earn the crown.'
          : 'Get all five candies the same color to unlock DUMP + SHOP'}
      </p>
      {notice && <p className="mt-2 text-center text-xs text-emerald-200" role="status">{notice}</p>}
      {error && <p className="mt-2 text-center text-xs text-red-300" role="alert">{error}</p>}
      {!isLoading && !game && (
        <button
          type="button"
          className="mt-2 w-full text-center text-xs text-purple-200 underline"
          onClick={() => void loadGame()}
        >
          Retry loading candies
        </button>
      )}
      <Dialog open={repeatSwapPromptOpen} onOpenChange={setRepeatSwapPromptOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Swap already completed</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Your swap with {partnerName} is final. Open another chat to swap with someone else.
          </p>
        </DialogContent>
      </Dialog>
      </section>
    </>
  )
}
