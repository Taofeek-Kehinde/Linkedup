'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Candy } from 'lucide-react'
import Image from 'next/image'

type CandyColor = 'red' | 'yellow' | 'green' | 'blue' | 'purple'

type CandyRound = {
  roundNumber: number
  myColor: CandyColor
  partnerColor: CandyColor
  matched: boolean
}

type CandyGameState = {
  inventory: Record<CandyColor, number>
  rounds: CandyRound[]
  roundsPlayed: number
  matchCount: number
  pendingRound: number | null
  pendingColor: CandyColor | null
  waitingForPartner: boolean
  gameComplete: boolean
  partnerComplete: boolean
  canPick: boolean
  globalMatchCount: number
  featuresUnlocked: boolean
}

type CandyMatchGameProps = {
  chatId: string
  sessionToken: string
  partnerName: string
  onUnlockProgressChange?: (matchCount: number) => void
}

const CANDY_IMAGE_BY_COLOR: Record<CandyColor, string> = {
  red: '/candies/one.jpeg',
  purple: '/candies/two.jpeg',
  blue: '/candies/three.jpeg',
  green: '/candies/four.jpeg',
  yellow: '/candies/five.jpeg',
}

const CANDIES: Array<{ color: CandyColor; label: string }> = [
  { color: 'red', label: 'Red' },
  { color: 'purple', label: 'Purple' },
  { color: 'blue', label: 'Blue' },
  { color: 'green', label: 'Green' },
  { color: 'yellow', label: 'Yellow' },
]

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
      if (!response.ok) throw new Error(result.error || 'Could not load the candy game.')
      setGame(result)
      onUnlockProgressChange?.(result.globalMatchCount)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the candy game.')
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
    }, game.waitingForPartner ? 2000 : 5000)
    return () => window.clearInterval(intervalId)
  }, [Boolean(game), game?.waitingForPartner, loadGame])

  async function submitCandy(color: CandyColor) {
    if (!game?.canPick || game.inventory[color] < 1 || isSubmitting) return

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
        throw new Error(result.error || 'Could not submit your candy choice.')
      }
      setGame(result)
      onUnlockProgressChange?.(result.globalMatchCount)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not submit your candy choice.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const latestRound = game?.rounds[game.rounds.length - 1]
  const statusText = isLoading
    ? 'Loading candy game...'
    : game?.gameComplete
      ? `Game complete — ${game.matchCount} matching ${game.matchCount === 1 ? 'pair' : 'pairs'}.`
      : game?.partnerComplete
        ? `${partnerName} completed the candy game. Try matching with someone else.`
      : game?.waitingForPartner && game.pendingColor
        ? `Your ${game.pendingColor} candy is waiting for ${partnerName} to choose.`
        : game?.pendingRound !== null && game?.pendingRound !== undefined
          ? 'Choose a candy to complete the swap.'
        : latestRound
          ? latestRound.matched
            ? `Match! You both chose ${latestRound.myColor}.`
            : `Swapped candies — you got ${latestRound.myColor}, ${partnerName} got ${latestRound.partnerColor}.`
          : 'Tap a candy to swap.'

  return (
    <section className="mb-3 rounded-xl border border-purple-500/30 bg-gradient-to-r from-purple-950/70 to-fuchsia-950/50 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-purple-200">
          <Candy className="h-4 w-4" />
          CANDY MATCH
        </div>
        <span className="text-[10px] font-medium text-purple-200/80">
          {game?.matchCount ?? 0}/6 HERE · ROUND {game?.gameComplete ? 'DONE' : game?.pendingRound ?? (game?.roundsPlayed ?? 0) + 1}
        </span>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        {CANDIES.map((candy) => {
          const isSelected = game?.pendingColor === candy.color
          return (
            <button
              key={candy.color}
              type="button"
              className="flex min-w-0 flex-col items-center gap-1 rounded-lg p-1 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`Swap ${candy.label} candy, ${game?.inventory[candy.color] ?? 0} available`}
              aria-pressed={isSelected}
              disabled={isLoading || isSubmitting || !game?.canPick || (game?.inventory[candy.color] ?? 0) < 1}
              onClick={() => void submitCandy(candy.color)}
            >
              <span className="relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-full">
                <Image src={CANDY_IMAGE_BY_COLOR[candy.color]} alt="" width={48} height={48} className="h-full w-full object-cover" />
                {isSelected && <Check className="relative h-4 w-4 text-white drop-shadow" />}
              </span>
              <span className="text-[9px] font-bold leading-none text-white/90">
                {candy.label} · {game?.inventory[candy.color] ?? 0}
              </span>
            </button>
          )
        })}
      </div>

      {game?.rounds.length ? (
        <div className="mt-2 flex items-center justify-center gap-1.5" aria-label="Recent candy swaps">
          {game.rounds.slice(-6).map((round) => (
            <div
              key={round.roundNumber}
              className={`flex h-8 items-center justify-center rounded-full border px-1 ${round.matched ? 'border-emerald-400/60 bg-emerald-500/10' : 'border-white/10 bg-black/20'}`}
              role="img"
              aria-label={`Round ${round.roundNumber}: ${round.matched ? `matched ${round.myColor}` : `swapped; you got ${round.myColor} and your partner got ${round.partnerColor}`}`}
            >
              {[round.myColor, round.partnerColor].map((color, index) => {
                return (
                  <Image
                    key={`${round.roundNumber}-${index}`}
                    src={CANDY_IMAGE_BY_COLOR[color]}
                    alt=""
                    width={24}
                    height={24}
                    className="h-6 w-6 rounded-full object-cover"
                  />
                )
              })}
            </div>
          ))}
        </div>
      ) : null}

      <p className="mt-2 min-h-8 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-center text-xs text-purple-100/90" aria-live="polite">
        {statusText}
      </p>
      <p className="mt-1 text-center text-[10px] text-purple-200/70" aria-live="polite">
        {game?.featuresUnlocked
          ? 'DUMP + SHOP unlocked'
          : `DUMP + SHOP unlock: ${Math.min(game?.globalMatchCount ?? 0, 6)}/6 matches across your chats`}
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
