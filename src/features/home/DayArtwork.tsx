import { useVisibleArt } from '../../components/useVisibleArt'

// Decorative connected-pulse linework, deliberately not a data chart or trend indicator.
export function DayLedgerArt() {
  const ref = useVisibleArt()
  return (
    <svg ref={ref} className="day-ledger-art" viewBox="0 0 120 100" aria-hidden="true" focusable="false">
      <g className="art-face" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        {Array.from({ length: 7 }, (_, i) => <path key={i} d="M-8 13L16 30L44 5L75 24L128 -13" transform={`translate(0 ${i * 8})`} />)}
      </g>
    </svg>
  )
}

export function OperationArt({ collect }: { collect: boolean }) {
  const ref = useVisibleArt()
  return (
    <svg ref={ref} className="operation-art" viewBox="0 -5 140 90" aria-hidden="true" focusable="false">
      <ellipse cx="70" cy="74" rx="40" ry="6" fill="var(--art-shadow)" opacity={collect ? '.3' : '.25'} />
      <g className="art-face">
        {collect ? <>
          <ellipse cx="60" cy="51" rx="30" ry="12" fill="var(--art-collect-base)" />
          <ellipse cx="60" cy="41" rx="30" ry="12" fill="var(--art-collect-mid)" />
          <ellipse cx="60" cy="31" rx="30" ry="12" fill="var(--art-collect-top)" />
          <circle cx="97" cy="49" r="21" fill="var(--art-collect-light)" />
          <path d="M86 49l8 8 14-17" fill="none" stroke="var(--art-collect-ink)" strokeWidth="4" strokeLinecap="round" />
        </> : <>
          <rect x="34" y="20" width="65" height="48" rx="9" fill="var(--art-sale-base)" transform="rotate(-9 65 40)" />
          <rect x="27" y="12" width="65" height="48" rx="9" fill="var(--art-sale-top)" transform="rotate(-9 65 40)" />
          <path d="M39 26h28M39 35h18" stroke="var(--art-sale-line)" strokeWidth="4" strokeLinecap="round" />
          <circle cx="99" cy="53" r="18" fill="var(--art-sale-ink)" />
          <path d="M90 53h18M99 44v18" stroke="var(--art-sale-light)" strokeWidth="3" strokeLinecap="round" />
        </>}
      </g>
    </svg>
  )
}
