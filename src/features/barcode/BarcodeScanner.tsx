import { useEffect, useRef, useState } from 'react'
import { NotFoundException } from '@zxing/library'
import { BrowserMultiFormatReader as BrowserReader } from '@zxing/browser'

interface Props {
  onResult: (value: string) => void
  onError?: (message: string) => void
  label?: string
}

export function BarcodeScanner({ onResult, onError, label = 'مسح بالكاميرا' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<{ stop: () => void } | null>(null)
  const lastRef = useRef<{ value: string; time: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [manual, setManual] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!open) return
    if (!navigator.mediaDevices?.getUserMedia) {
      const text = 'مسح الكاميرا غير مدعوم في هذا المتصفح'
      setMessage(text)
      onError?.(text)
      return
    }

    const reader = new BrowserReader()
    const video = videoRef.current
    if (!video) return

    void reader
      .decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video, (result, error) => {
        if (result) {
          const value = result.getText().trim()
          if (!value) return
          const now = Date.now()
          if (lastRef.current?.value === value && now - lastRef.current.time < 2000) return
          lastRef.current = { value, time: now }
          onResult(value)
        } else if (error && !(error instanceof NotFoundException)) {
          const text = error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'تم رفض إذن الكاميرا'
            : 'تعذر تشغيل الكاميرا'
          setMessage(text)
          onError?.(text)
        }
      })
      .then((controls) => { controlsRef.current = controls })
      .catch((caught) => {
        const text = caught instanceof DOMException && caught.name === 'NotAllowedError'
          ? 'تم رفض إذن الكاميرا'
          : 'تعذر تشغيل الكاميرا'
        setMessage(text)
        onError?.(text)
      })

    return () => {
      controlsRef.current?.stop()
      controlsRef.current = null
    }
  }, [open, onResult, onError])

  useEffect(() => {
    let buffer = ''
    let timer: number | undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
      if (event.key === 'Enter') {
        if (buffer.trim()) onResult(buffer.trim())
        buffer = ''
        if (timer) window.clearTimeout(timer)
        return
      }
      if (event.key.length === 1) {
        buffer += event.key
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => { buffer = '' }, 80)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (timer) window.clearTimeout(timer)
    }
  }, [onResult])

  function submitManual() {
    const value = manual.trim()
    if (!value) return
    onResult(value)
    setManual('')
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button type="button" className="min-h-11 flex-1 rounded-xl border border-emerald-300 px-3" onClick={() => setOpen((value) => !value)}>
          {open ? 'إغلاق الكاميرا' : label}
        </button>
        <input
          className="min-h-11 min-w-0 flex-1 rounded-xl border px-3"
          placeholder="باركود يدوي"
          value={manual}
          onChange={(event) => setManual(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submitManual()
          }}
        />
      </div>
      {open && (
        <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-black">
          <video ref={videoRef} className="h-64 w-full object-cover" muted playsInline />
        </div>
      )}
      {message && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{message}</p>}
    </div>
  )
}
