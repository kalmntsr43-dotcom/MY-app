import { useEffect, useRef, useState } from 'react'
import { Camera, FileSpreadsheet, FileText, Files, Image, Sheet, X } from 'lucide-react'
import './invoiceSource.css'

const images = '.jpg,.jpeg,.png,.webp'
const accepted = images + ',.pdf,.csv,.xlsx'
const choices = [
  { label:'الكاميرا', icon:Camera, accept:'image/jpeg,image/png,image/webp', capture:true },
  { label:'معرض الصور', icon:Image, accept:images },
  { label:'PDF', icon:FileText, accept:'.pdf' },
  { label:'Excel', icon:FileSpreadsheet, accept:'.xlsx' },
  { label:'CSV', icon:Sheet, accept:'.csv' },
  { label:'ملفات متعددة', icon:Files, accept:accepted, multiple:true },
]

function Preview({ file }: { file:File }) {
  const image = /\.(png|jpe?g|webp)$/i.test(file.name)
  const pdf = /\.pdf$/i.test(file.name)
  const [issue, fail] = useState('')
  const [sample, setSample] = useState('')
  const target = useRef<HTMLCanvasElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (file.size > 8_000_000 || !file.size) return
    if (image && picture.current) {
      const url = URL.createObjectURL(file)
      picture.current.src = url
      return () => URL.revokeObjectURL(url)
    }
    let stopped = false
    let release: (() => void) | undefined
    async function show() {
      if (pdf) {
        const [{getDocument,GlobalWorkerOptions},worker] = await Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs'),import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
        ])
        const data = await file.arrayBuffer()
        if (stopped) return
        GlobalWorkerOptions.workerSrc = worker.default
        const task = getDocument({data:new Uint8Array(data),disableFontFace:true,stopAtErrors:true})
        release = () => { void task.destroy().catch(() => {}) }
        try {
          const doc = await task.promise
          const page = await doc.getPage(1)
          const canvas = target.current
          const canvasContext = canvas?.getContext('2d')
          if (!canvas || !canvasContext || stopped) return
          const base = page.getViewport({scale:1})
          const viewport = page.getViewport({scale:1080 / Math.max(base.width,base.height)})
          canvas.width = viewport.width
          canvas.height = viewport.height
          await page.render({canvas, canvasContext, viewport}).promise
          if (!stopped) setSample('الصفحة الأولى من ' + doc.numPages)
        } finally {
          if (!stopped) { release(); release = undefined }
        }
      } else if (/\.csv$/i.test(file.name)) {
        const text = await file.slice(0, 2048).text()
        if (!stopped) setSample(text.split(/\r?\n/).slice(0,4).join('\n'))
      } else if (/\.xlsx$/i.test(file.name)) {
        const excel = await import('read-excel-file/browser')
        if (stopped) return
        const sheet = await excel.readSheet(file)
        if (!stopped) setSample(sheet.slice(0,4).map(line => line.slice(0,10).join('  ·  ')).join('\n').slice(0,2048))
      } else throw new Error()
    }
    void show().catch(() => { if (!stopped) fail('تعذّرت المعاينة. يمكنك محاولة القراءة أو اختيار ملف آخر.') })
    return () => { stopped = true; release?.() }
  }, [file, image, pdf])
  if (file.size > 8_000_000 || !file.size) return <p role="alert">اختر ملفاً غير فارغ لا يتجاوز 8 ميجابايت.</p>
  if (issue) return <p role="alert">{issue}</p>
  return <figure>
    {image && <img ref={picture} alt="معاينة صورة الفاتورة" onError={() => fail('تعذّر فتح الصورة. تحقّق من صيغتها.')} />}
    {pdf && <canvas ref={target} aria-label="الصفحة الأولى من الفاتورة" />}
    {!image && <figcaption dir="auto">{sample || 'جارٍ تحضير المعاينة…'}</figcaption>}
  </figure>
}

interface Props {
  disabled:boolean
  files: File[]
  reviewing: boolean
  choose: (files: File[], direct: boolean) => void
  remove: (index:number) => void
  read: (file:File) => void
}

export function InvoiceSource({ disabled, files, reviewing, choose, remove, read }: Props) {
  const current = files[0]
  const [previewing, setPreviewing] = useState(!reviewing)
  const input = useRef<HTMLInputElement>(null)
  function select(accept:string, capture=false, multiple=false) {
    const field = input.current
    if (!field || disabled) return
    field.accept = accept
    field.multiple = multiple
    if (capture) field.setAttribute('capture','environment')
    else field.removeAttribute('capture')
    field.click()
  }
  return <div className="invoice-source">
    <input ref={input} hidden type="file" disabled={disabled} onChange={event => {
      const selected = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (selected.length) choose(selected,false)
    }} />
    {!current && <div className="invoice-options">
      {choices.map(({ label, icon:Icon, accept, capture, multiple }) =>
        <button key={label} disabled={disabled} type="button" onClick={() => select(accept,capture,multiple)}>
          <Icon size={23} aria-hidden="true" />{label}
        </button>
      )}
    </div>}
    {current && <div className="invoice-pages">
      <p>{files.length > 1 ? 'كل ملف فاتورة مستقلة. أكمل شراء الأولى قبل التالية. تبقى القائمة في هذه الشاشة فقط.' : 'المستند الأصلي'}</p>
      {files.map((file,index) => <div className="invoice-filename" key={index}>
        <bdi>{file.name}</bdi>
        <span>{Math.ceil(file.size / 1000)} KB</span>
        <button type="button" disabled={disabled} aria-label={'إزالة ' + file.name} onClick={() => remove(index)}><X size={18} /></button>
      </div>)}
      <details open={previewing} onToggle={event => setPreviewing(event.currentTarget.open)}>
        <summary>معاينة المستند الأول</summary>
        {previewing && <Preview file={current} />}
      </details>
      {!reviewing && <button className="ui-button ui-button-primary w-full" disabled={disabled || !current.size || current.size > 8_000_000} type="button" onClick={() => read(current)}>قراءة الفاتورة</button>}
    </div>}
    {files.length < 2 && <details className="invoice-direct">
      <summary>قراءة مباشرة لملف واحد</summary>
      <label>ملف الفاتورة<input type="file" accept={accepted} className="ui-field mt-1" disabled={disabled}
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) choose([file],true)
        }} /></label>
      {reviewing && <p>اختيار ملف جديد يستبدل المراجعة الحالية.</p>}
    </details>}
  </div>
}
