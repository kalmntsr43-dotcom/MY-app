import { useVisibleArt } from '../../components/useVisibleArt'

// The three curves are a decorative mark from the supplied kit, never a data series.
export function DayWave() {
  const ref = useVisibleArt()
  return (
    <svg ref={ref} className="day-wave" viewBox="0 -3 120 100" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.5">
        <path opacity=".3" d="M8 80 Q40 100 65 55 T115 22" />
        <path opacity=".6" d="M8 70 Q40 90 65 45 T115 12" />
        <path d="M8 60 Q40 80 65 35 T115 2" />
      </g>
      <circle cx="95" cy="24" r="13" fill="currentColor" />
      <circle cx="95" cy="24" r="5" fill="#A6F3D7" />
    </svg>
  )
}

export function OperationArt({ collect }: { collect: boolean }) {
  const ref = useVisibleArt()
  return (
    <svg ref={ref} className="operation-art" viewBox="0 -5 140 90" aria-hidden="true" focusable="false">
      <ellipse cx="70" cy="74" rx="40" ry="6" fill="#071e29" opacity={collect ? '.3' : '.25'} />
      <g className="art-face">
        {collect ? <>
          <ellipse cx="60" cy="51" rx="30" ry="12" fill="#397d71" />
          <ellipse cx="60" cy="41" rx="30" ry="12" fill="#5fae98" />
          <ellipse cx="60" cy="31" rx="30" ry="12" fill="#a3dfc7" />
          <circle cx="97" cy="49" r="21" fill="#c5f0df" />
          <path d="M86 49l8 8 14-17" fill="none" stroke="#235c4f" strokeWidth="4" strokeLinecap="round" />
        </> : <>
          <rect x="34" y="20" width="65" height="48" rx="9" fill="#486a88" transform="rotate(-9 65 40)" />
          <rect x="27" y="12" width="65" height="48" rx="9" fill="#a1c3dc" transform="rotate(-9 65 40)" />
          <path d="M39 26h28M39 35h18" stroke="#527795" strokeWidth="4" strokeLinecap="round" />
          <circle cx="99" cy="53" r="18" fill="#15344d" />
          <path d="M90 53h18M99 44v18" stroke="#b4e6dc" strokeWidth="3" strokeLinecap="round" />
        </>}
      </g>
    </svg>
  )
}
