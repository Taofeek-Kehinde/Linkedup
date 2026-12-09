import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import RegisterSW from "@/components/RegisterSW";
import InstallApp from "@/components/InstallApp";
import { SplashScreen } from '@/components/splash-screen'
import './globals.css'


const _geist = Geist({ subsets: ['latin'] })
const _geistMono = Geist_Mono({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'TalkingStage - Connect at Events',
  description:
    'Real-time event-based social app. Join events, take selfies, and connect with people around you.',

  manifest: '/manifest.json',

  icons: {
    icon: [
      { url: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/app-icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/app-icon-192.png',
    apple: '/app-icon-192.png',
  },

  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'TalkingStage',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="dark bg-background">
      <body className="font-sans antialiased min-h-dvh">

      <SplashScreen />
      <RegisterSW />
      <InstallApp />

        {/* PAGE CONTENT */}
        <main>{children}</main>

      
      </body>
    </html>
  )
}
