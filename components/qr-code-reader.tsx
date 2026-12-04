'use client'

import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { Html5Qrcode } from 'html5-qrcode'
import { Camera, ImageUp, ScanLine, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

const SCANNER_ELEMENT_ID = 'live-events-qr-scanner'

async function createQrScanner() {
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
  return new Html5Qrcode(SCANNER_ELEMENT_ID, {
    formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
    verbose: false,
  })
}

export function QrCodeReader() {
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const hasScannedRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [isScanning, setIsScanning] = useState(false)
  const [isReadingImage, setIsReadingImage] = useState(false)
  const [contents, setContents] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function stopCameraScanner(): Promise<boolean> {
    const scanner = scannerRef.current
    if (!scanner) {
      setIsScanning(false)
      return true
    }

    try {
      if (scanner.isScanning) await scanner.stop()
      scanner.clear()
      scannerRef.current = null
      setIsScanning(false)
      return true
    } catch (stopError) {
      const details = stopError instanceof Error ? ` ${stopError.message}` : ''
      setError(`Could not stop the QR scanner.${details}`)
      return false
    }
  }

  useEffect(() => {
    return () => {
      const scanner = scannerRef.current
      if (!scanner) return

      if (scanner.isScanning) {
        void scanner.stop()
          .then(() => scanner.clear())
          .catch((stopError: unknown) => {
            console.error('Could not stop the QR scanner:', stopError)
          })
      } else {
        scanner.clear()
      }
    }
  }, [])

  async function startCameraScanner() {
    setIsStarting(true)
    setError(null)
    setContents(null)
    hasScannedRef.current = false

    try {
      const scanner = await createQrScanner()
      scannerRef.current = scanner
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
        (decodedContents) => {
          if (hasScannedRef.current) return
          hasScannedRef.current = true
          setContents(decodedContents)
          void stopCameraScanner()
        },
        () => {},
      )
      setIsScanning(true)
    } catch (startError) {
      const details = startError instanceof Error ? ` ${startError.message}` : ''
      setError(`Could not start the camera. Allow camera access and try again.${details}`)
      const scanner = scannerRef.current
      scannerRef.current = null
      if (scanner) {
        if (scanner.isScanning) {
          await scanner.stop().catch((stopError: unknown) => {
            console.error('Could not stop the QR scanner after a startup error:', stopError)
          })
        }
        scanner.clear()
      }
    } finally {
      setIsStarting(false)
    }
  }

  async function handleCameraToggle() {
    if (isScanning) {
      setError(null)
      await stopCameraScanner()
      return
    }

    await startCameraScanner()
  }

  async function handleImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return

    setIsReadingImage(true)
    setError(null)
    setContents(null)

    try {
      if (!(await stopCameraScanner())) return

      const scanner = await createQrScanner()
      scannerRef.current = scanner
      const decodedContents = await scanner.scanFile(file, false)
      setContents(decodedContents)
    } catch (scanError) {
      setError('Could not read a QR code from that image. Try a clearer image.')
    } finally {
      const scanner = scannerRef.current
      scannerRef.current = null
      scanner?.clear()
      setIsScanning(false)
      setIsReadingImage(false)
    }
  }

  const isBusy = isStarting || isReadingImage

  return (
    <Card className="border-border/50 bg-card/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScanLine className="h-5 w-5 text-primary" />
          Scan a QR code
        </CardTitle>
        <CardDescription>
          Scan with your camera or upload a QR code image to see its contents.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative mx-auto w-full max-w-sm overflow-hidden rounded-xl border border-border/50 bg-black">
          <div id={SCANNER_ELEMENT_ID} className="min-h-64 w-full" />
          {!isScanning && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-zinc-400">
              <ScanLine className="h-8 w-8" />
              <span>{isReadingImage ? 'Reading QR code image...' : 'Camera scanner is off'}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <Button
            type="button"
            className="w-full sm:w-auto"
            variant={isScanning ? 'secondary' : 'default'}
            onClick={handleCameraToggle}
            disabled={isBusy}
          >
            <Camera className="mr-2 h-4 w-4" />
            {isStarting ? 'Starting camera...' : isScanning ? 'Stop scanning' : 'Scan with camera'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleImageUpload}
            disabled={isBusy}
          />
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
          >
            <ImageUp className="mr-2 h-4 w-4" />
            Upload QR image
          </Button>
        </div>

        {error && <p className="text-center text-sm text-destructive" role="alert">{error}</p>}

        {contents !== null && (
          <div className="space-y-2 rounded-lg border border-border/50 bg-muted/30 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">QR code contents</p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="Clear QR code contents"
                onClick={() => {
                  setContents(null)
                  setError(null)
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-sm text-muted-foreground">
              {contents}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
