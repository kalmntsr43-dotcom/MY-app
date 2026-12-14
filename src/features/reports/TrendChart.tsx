import { chartSegments } from './chartSegments'
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import type { buildStoreReport } from '../../domain/reports'
import { formatMoney } from '../../domain/money'
import './charts.css'

type Point = Awaited<ReturnType<typeof buildStoreReport>>['dailyTrend'][number]
interface Props {
  points: readonly Point[]
  selectedIndex: number
  onSelect: (index: number) => void
  visible: { sales: boolean; expenses: boolean; profit: boolean }
  variant?: 'line' | 'bars'
}

const series = [
  { key: 'sales', field: 'netSales', title: 'المبيعات', dash: undefined },
  { key: 'expenses', field: 'expenses', title: 'المصروفات', dash: '7 5' },
  { key: 'profit', field: 'profit', title: 'الربح التقديري', dash: '2 5' },
] as const
const axis = new Intl.NumberFormat('ar-YE-u-nu-latn', { notation: 'compact', maximumFractionDigits: 1 })

export function TrendChart({ points, selectedIndex, onSelect, visible, variant = 'line' }: Props) {
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(360)
  const [inspecting, setInspecting] = useState(false)
  useEffect(() => {
    const element = svg.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const selected = points[selectedIndex]
  if (!selected) return null
  const lines = series.filter(line => visible[line.key]).map(line => ({
    ...line, color: 'var(--report-' + line.key + ')',
    values: points.map(point => line.key === 'profit' && !point.profitAvailable ? null : point[line.field]),
  }))
  const values = lines.flatMap(line => line.values).filter(value => value !== null)
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  const span = max - min
  const divisions = Math.min(4, span)
  const right = width - 74
  const left = 34
  const plotWidth = Math.max(right - left, 1)
  const last = points.length - 1
  const x = (index: number) => right - (last ? index / last : .5) * plotWidth
  const y = (value: number) => span ? 22 + (max - value) / span * 156 : 156
  const barWidth = Math.min(26, plotWidth / Math.max(1, last) * .74 / Math.max(1, lines.length))
  const barCenter = (index: number, order: number) => x(index) + (order - (lines.length - 1) / 2) * barWidth
  const labelStep = Math.max(1, Math.ceil(last / Math.max(1, Math.floor(plotWidth / 84))))
  const markerStep = Math.max(1, Math.ceil(last / Math.max(1, Math.floor(plotWidth / 24))))
  function inspect(event: PointerEvent<SVGSVGElement>) {
    const local = event.clientX - event.currentTarget.getBoundingClientRect().left
    const index = Math.max(0, Math.min(last, Math.round((right - local) / plotWidth * last)))
    if (index !== selectedIndex) onSelect(index)
    setInspecting(true)
  }

  return (
    <div className="trend-plot">
      <div className="trend-caption">
        <bdi>{selected.start === selected.end ? selected.start : selected.start + ' — ' + selected.end}</bdi>
        <span className="print:hidden">{last ? 'المس الرسم أو اسحب لاستكشاف الفترة' : 'المس الرسم لعرض التفاصيل'}</span>
      </div>
      <svg ref={svg} data-chart-variant={variant} className="report-trend-svg" viewBox={`0 0 ${width} 218`} width="100%" height="218"
        role="slider" tabIndex={0} aria-label="استكشاف حركة الفترة" aria-describedby="report-trend-description"
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={selectedIndex} aria-valuetext={selected.label}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); inspect(event) }}
        onPointerMove={event => { if (event.pointerType === 'mouse' || event.buttons) inspect(event) }}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setInspecting(value => !value); return }
          if (event.key === 'Escape') { setInspecting(false); return }
          const keys: Record<string, number> = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1, Home: -selectedIndex, End: last - selectedIndex }
          if (!Object.hasOwn(keys, event.key)) return
          event.preventDefault()
          setInspecting(true)
          onSelect(Math.max(0, Math.min(last, selectedIndex + keys[event.key])))
        }}>
        <defs>
          {lines.map(line => (
            <linearGradient key={line.key} id={id + line.key} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor={line.color} stopOpacity=".28"/><stop offset="1" stopColor={line.color} stopOpacity=".015"/>
            </linearGradient>
          ))}
        </defs>
        {Array.from({ length: divisions + 1 }, (_, index) => {
          const value = divisions ? Math.round(max - span * index / divisions) : 0
          return <g key={index}>
            <line x1={left - 10} x2={right + 8} y1={y(value)} y2={y(value)} stroke="currentColor" opacity=".18" strokeDasharray="3 5"/>
            <text x={right + 16} y={y(value) + 4} direction="ltr">{axis.format(value)}</text>
          </g>
        })}
        {!span && <text x={width / 2} y="75" textAnchor="middle" direction="rtl">
          {values.length ? 'القيم المعروضة تساوي صفراً' : 'لا تتوفر قيم لهذه الفترة'}
        </text>}
        <line x1={left - 10} x2={right + 8} y1={y(0)} y2={y(0)} stroke="currentColor" opacity=".46"/>
        {last > 0 && <line className="trend-guide" x1={x(selectedIndex)} x2={x(selectedIndex)} y1="12" y2="187" stroke="var(--control-focus)" strokeDasharray="4 4"/>}
        {lines.map((line, order) => {
          const active = line.values[selectedIndex]
          const center = variant === 'bars' ? barCenter(selectedIndex, order) : x(selectedIndex) + (last ? 0 : (order - (lines.length - 1) / 2) * -40)
          return <g key={line.key} color={line.color}>
            {variant === 'bars' ? line.values.map((value, index) => value === null ? null : (
              <rect key={points[index].key} className="merchant-trend-bar" data-series={line.key}
                x={barCenter(index, order) - barWidth * .43} y={Math.min(y(0), y(value))}
                width={barWidth * .86} height={Math.abs(y(value) - y(0))}
                rx={Math.min(3, barWidth * .2)} fill="currentColor" opacity={index === selectedIndex ? 1 : .62}/>
            )) : last ? chartSegments(line.values).map(group => {
              const path = group.map(({ index, value }) => x(index) + ',' + y(value)).join(' ')
              return <g key={group[0].index}>
                {order === 0 && group.length > 1 && <polygon points={`${x(group[0].index)},${y(0)} ${path} ${x(group[group.length - 1].index)},${y(0)}`} fill={`url(#${id}${line.key})`}/>}
                <polyline points={path} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={line.dash}/>
                {group.map(({ index, value }, offset) => !offset || offset === group.length - 1 || index % markerStep === 0
                  ? <circle key={index} cx={x(index)} cy={y(value)} r="3" fill="currentColor"/> : null)}
              </g>
            }) : active !== null && <rect x={center - 13} y={Math.min(y(0), y(active))} width="26" height={Math.abs(y(active) - y(0))} rx="6" fill="currentColor" opacity=".75"/>}
            {active !== null && <circle className="trend-marker" cx={center} cy={y(active)} r={7 - order} stroke="currentColor" strokeWidth="2.5" fill="var(--ds-surface)"/>}
          </g>
        })}
        {points.map((point,index) => index === last || (index % labelStep === 0 && last - index >= labelStep)
          ? <text key={point.key} x={x(index)} y="207" textAnchor="middle">{point.label}</text> : null)}
      </svg>
      <div className="trend-readout">
        {lines.map(line => (
          <div key={line.key} style={{color:line.color}}>
            {line.title}
            <strong>{line.values[selectedIndex] === null ? 'غير متاح' : formatMoney(line.values[selectedIndex])}</strong>
          </div>
        ))}
      </div>
      {inspecting && <button type="button" className="trend-breakdown print:hidden" onClick={() => setInspecting(false)} aria-label="إخفاء تفاصيل الفترة">
        <span>إجمالي البيع <bdi>{formatMoney(selected.grossSales)}</bdi></span>
        <span>المرتجعات <bdi>{formatMoney(selected.returns)}</bdi></span>
        <span aria-hidden="true">×</span>
      </button>}
    </div>
  )
}
