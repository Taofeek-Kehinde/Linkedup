'use client'

import Image from 'next/image'
import { useEffect, useState } from 'react'

export function SplashScreen() {
  const [isVisible, setIsVisible] = useState(true)
  const [isExiting, setIsExiting] = useState(false)

  useEffect(() => {
    const exitTimeout = window.setTimeout(() => setIsExiting(true), 2700)
    const hideTimeout = window.setTimeout(() => setIsVisible(false), 3000)
    return () => {
      window.clearTimeout(exitTimeout)
      window.clearTimeout(hideTimeout)
    }
  }, [])

  if (!isVisible) return null

  return (
    <div
      className={`splash-screen${isExiting ? ' splash-screen--exiting' : ''}`}
      role="status"
      aria-label="Swap Candies, Make Friends"
    >
      <div className="splash-screen__layout">
        <div className="splash-screen__content">
          <Image
            src="/app-icon-192.png"
            alt=""
            width={144}
            height={144}
            priority
            className="splash-screen__logo"
          />
        </div>
        <div className="splash-screen__title" aria-hidden="true">
          <span className="splash-screen__typed splash-screen__typed--title">SWAP CANDIES AT EVENTS</span>
          <span className="splash-screen__typed splash-screen__typed--tagline">MAKE NEW FRIENDS</span>
        </div>
      </div>
    </div>
  )
}
