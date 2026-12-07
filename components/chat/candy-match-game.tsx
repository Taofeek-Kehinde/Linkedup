'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Candy } from 'lucide-react'
import Image from 'next/image'

type CandyColor = 'red' | 'yellow' | 'green' | 'blue' | 'purple'

type CandyGameState = {
  inventory: CandyColor[]
  swapCount: number
  partnerSwapCount: number
  pendingColor: CandyColor | null
  partnerPendingColor: CandyColor | null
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
  onUnlockProgressChange?: (swapCount: number) => void
}

const CANDY_IMAGE_BY_COLOR: Record<CandyColor, string> = {
  red: '/candies/one.jpeg',
  purple: '/candies/two.jpeg',
  blue: '/candies/three.jpeg',
  green: '/candies/four.jpeg',
  yellow: '/candies/five.jpeg',
}

export function CandyMatchGame({ chatId, sessionToken, partnerName, onUnlockProgressChange }: CandyMatchGameProps) {
  const [game, setGame] = useState<CandyGameState | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadGame = useCallback(async () => {
    try {
      const response = await fetch(`/api/chats/${chatId}/candy`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const result = await response.json() as CandyGameState & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not load candy swaps.')
      setGame(result)
      onUnlockProgressChange?.(result.swapCount)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load candy swaps.')
    } finally {
      setIsLoading(false)
    }
  }, [chatId, onUnlockProgressChange, sessionToken])

  useEffect(() => {
    void loadGame()
  }, [loadGame])

  useEffect(() => {
    if (!game) return

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadGame()
    }, game.waitingForPartner || game.partnerPendingColor ? 2000 : 5000)
    return () => window.clearInterval(intervalId)
  }, [Boolean(game), game?.waitingForPartner, game?.partnerPendingColor, loadGame])

  async function submitCandy(color: CandyColor) {
    if (!game?.canPick || !game.inventory.includes(color) || isSubmitting) return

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
          return
        }
        throw new Error(result.error || 'Could not submit your candy offer.')
      }
      setGame(result)
      onUnlockProgressChange?.(result.swapCount)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not submit your candy offer.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const selectedIndex = game?.pendingColor ? game.inventory.indexOf(game.pendingColor) : -1
  const statusText = isLoading
    ? 'Loading candy swaps...'
    : game?.gameComplete
      ? 'You swapped candies with five people. DUMP + SHOP unlocked.'
      : game?.partnerComplete
        ? `${partnerName} has completed five swaps for this event.`
        : game?.hasSwappedWithPartner
          ? `Your swap with ${partnerName} is final.`
          : game?.waitingForPartner && game.pendingColor
            ? `Your ${game.pendingColor} candy is waiting for ${partnerName}.`
            : game?.partnerPendingColor
              ? `${partnerName} offered ${game.partnerPendingColor}. Choose a different candy to complete the swap.`
              : 'Choose one of your candies to offer.'

  return (
    <section className="mb-3 rounded-xl border border-purple-500/30 bg-gradient-to-r from-purple-950/70 to-fuchsia-950/50 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-purple-200">
          <Candy className="h-4 w-4" />
          CANDY SWAP
        </div>
        <span className="text-[10px] font-medium text-purple-200/80">
          {Math.min(game?.swapCount ?? 0, 5)}/5 PARTNERS
        </span>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {game?.inventory.map((color, index) => {
          const isSelected = index === selectedIndex
          return (
            <button
              key={index}
              type="button"
              className="flex min-w-0 items-center justify-center rounded-lg p-1 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={game.partnerPendingColor === color
                ? `${color} candy unavailable because your partner offered the same color`
                : `Offer ${color} candy`}
              aria-pressed={isSelected}
              disabled={isLoading || isSubmitting || !game.canPick || game.partnerPendingColor === color}
              onClick={() => void submitCandy(color)}
            >
              <span className={`relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-full ${isSelected ? 'ring-2 ring-white ring-offset-2 ring-offset-purple-950' : ''}`}>
                <Image src={CANDY_IMAGE_BY_COLOR[color]} alt="" width={48} height={48} className="h-full w-full object-cover" />
                {isSelected && <Check className="absolute h-4 w-4 text-white drop-shadow" />}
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
          ? 'DUMP + SHOP unlocked'
          : `Swap with ${5 - Math.min(game?.swapCount ?? 0, 5)} different people to unlock DUMP + SHOP`}
      </p>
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
    </section>
  )
}
