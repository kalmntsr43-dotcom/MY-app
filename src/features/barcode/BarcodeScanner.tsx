import { useEffect, useRef, useState } from 'react'
import { ScanBarcode, X } from 'lucide-react'
import { shouldAcceptCameraBarcode, type CameraBarcodeGate } from '../sale/posSearch'

interface Props {
  onResult: (value: string) => void | Promise<void>
  onError?: (message: string) => void
  label?: string
}

export function BarcodeScanner({ onResult, onError, label = 'مسح بالكاميرا' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<{ stop: () => void } | null>(null)
  const onResultRef = useRef(onResult)
  const onErrorRef = useRef(onError)
  const gateRef = useRef<CameraBarcodeGate>({ lastCode: '', emptyFrames: 0 })
  const [open, setOpen] = useState(false)
  const [manual, setManual] = useState('')
  const [message, setMessage] = useState('')

  function dispatchResult(value: string) {
    try {
      void Promise.resolve(onResultRef.current(value)).catch((caught: unknown) => {
        const text = caught instanceof Error ? caught.message : 'تعذر معالجة الباركود'
        setMessage(text)
        onErrorRef.current?.(text)
      })
    } catch (caught) {
      const text = caught instanceof Error ? caught.message : 'تعذر معالجة الباركود'
      setMessage(text)
      onErrorRef.current?.(text)
    }
  }

  // Keep the latest handlers without restarting an active camera session
  // whenever the parent renders (for example, after adding a scanned item).
  useEffect(() => {
    onResultRef.current = onResult
    onErrorRef.current = onError
  }, [onResult, onError])

  useEffect(() => {
    if (!open) return
    if (!navigator.mediaDevices?.getUserMedia) return

    let active = true
    const video = videoRef.current
    if (!video) return

    gateRef.current = { lastCode: '', emptyFrames: 0 }
    const startCamera = async () => {
      try {
        // Keep the large camera decoder out of the initial POS bundle.
        const [{ BrowserMultiFormatReader: BrowserReader }, { NotFoundException }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ])
        if (!active) return

        const reader = new BrowserReader()
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } } },
          video,
          (result, error) => {
            if (!active) return
            if (result) {
              const value = result.getText().trim()
              const decision = shouldAcceptCameraBarcode(value, gateRef.current)
              gateRef.current = decision.next
              if (decision.accepted && value) dispatchResult(value)
              return
            }

            if (error instanceof NotFoundException) {
              const decision = shouldAcceptCameraBarcode(null, gateRef.current)
              gateRef.current = decision.next
              return
            }

            if (error) {
              const text = error instanceof DOMException && error.name === 'NotAllowedError'
                ? 'تم رفض إذن الكاميرا'
                : 'تعذر قراءة الصورة من الكاميرا'
              setMessage(text)
              onErrorRef.current?.(text)
            }
          },
        )
        if (active) controlsRef.current = controls
        else controls.stop()
      } catch (caught) {
        if (!active) return
        const text = caught instanceof DOMException && caught.name === 'NotAllowedError'
          ? 'تم رفض إذن الكاميرا'
          : 'تعذر تشغيل الكاميرا'
        setMessage(text)
        onErrorRef.current?.(text)
      }
    }

    void startCamera()

    return () => {
      active = false
      controlsRef.current?.stop()
      controlsRef.current = null
    }
  }, [open])

  useEffect(() => {
    let buffer = ''
    let timer: number | undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)) return

      if (event.key === 'Enter') {
        const value = buffer.trim()
        if (value.length >= 3) dispatchResult(value)
        buffer = ''
        if (timer) window.clearTimeout(timer)
        return
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        buffer += event.key
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => { buffer = '' }, 300)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (timer) window.clearTimeout(timer)
    }
  }, [])

  function submitManual() {
    const value = manual.trim()
    if (!value) return
    dispatchResult(value)
    setManual('')
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" aria-pressed={open} className="ui-button ui-button-secondary flex-1" onClick={() => {
          if (open) { setMessage(''); setOpen(false); return }
          if (!navigator.mediaDevices?.getUserMedia) {
            const text = 'مسح الكاميرا غير مدعوم في هذا المتصفح'
            setMessage(text)
            onErrorRef.current?.(text)
          } else {
            setMessage('وجّه الكاميرا نحو الباركود؛ ستبقى مفتوحة لمسح المنتجات بالتتابع.')
          }
          setOpen(true)
        }}>
          {open ? <X size={19} aria-hidden="true" /> : <ScanBarcode size={19} aria-hidden="true" />}{open ? 'إغلاق الكاميرا' : label}
        </button>
        <div className="flex min-w-0 flex-1 gap-2">
          <input
            className="ui-field min-w-0 flex-1" dir="ltr" autoComplete="off"
            placeholder="امسح بالقارئ أو أدخل الباركود"
            aria-label="الباركود اليدوي أو قارئ USB وBluetooth"
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitManual()
              }
            }}
          />
          <button type="button" className="ui-button ui-button-primary shrink-0" disabled={!manual.trim()} onClick={submitManual}>إضافة</button>
        </div>
      </div>
      {open && (
        <div className="overflow-hidden rounded-2xl border border-slate-300 bg-black">
          <video ref={videoRef} aria-label="معاينة الكاميرا لمسح الباركود" className="h-64 w-full object-cover" muted playsInline />
          <p className="bg-slate-950/90 px-3 py-2 text-center text-xs text-white">المسح مستمر — لا تغلق الكاميرا بين المنتجات</p>
        </div>
      )}
      {message && <p className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-surface-soft)] px-3 py-2 text-sm text-[var(--ds-ink)]" role="status">{message}</p>}
    </div>
  )
}
