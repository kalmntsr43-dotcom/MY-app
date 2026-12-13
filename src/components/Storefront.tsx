import { useId } from 'react'

import { useVisibleArt } from './useVisibleArt'
export function Storefront({ restaurant = false }: { restaurant?: boolean }) {
  const ref = useVisibleArt()
  const id = useId()
  const fill = (name: string) => `url(#${id}-${name})`
  return (
    <svg ref={ref} className="storefront" viewBox="0 0 312 218" fill="none" aria-hidden="true" focusable="false">
      <defs>
        {[
          ['slab', '#9fa6ff', '#4c4eae'], ['base', '#6468d1', '#242f72'],
          ['front', '#e0edff', '#90a7ed'], ['wall', '#8a92ef', '#4a57b9'],
          ['roof', '#dddfff', '#8f8aeb'], ['glass', '#253f8d', '#0e2359'],
          ['aqua', '#94fff3', '#10c7c2'], ['stripe', '#f4faff', '#adbdee'],
          ['leaf', '#78f4c9', '#009f98'],
        ].map(([name, start, end]) => (
          <linearGradient key={name} id={id + '-' + name} x1="0" x2=".5" y1="0" y2="1">
            <stop stopColor={start}/><stop offset="1" stopColor={end}/>
          </linearGradient>
        ))}
      </defs>
      <g stroke="#a6faff" opacity=".28">
        <ellipse cx="154" cy="157" rx="148" ry="54" strokeDasharray="3 6"/>
        <ellipse cx="154" cy="157" rx="135" ry="48"/>
      </g>
      <path d="m31 153 106-48 145 37v10q0 4-6 7l-91 49q-8 4-16 2L36 170q-5-2-5-7z" fill={fill('base')}/>
      <path d="m34 151 95-43q6-3 13-1l135 32q11 3 0 9l-92 49q-8 4-16 2L35 159q-9-3-1-8" fill={fill('slab')} stroke="#b9c2ff" strokeWidth="1.4"/>
      <path d="m58 152 93-36 105 24-78 46z" fill="#202e71" opacity=".5"/>
      <path d="m75 61 114 30v83L75 143z" fill={fill('front')}/>
      <path d="m189 91 57-33v84l-57 32z" fill={fill('wall')}/>
      <path d="m201 104 33-18v41l-33 18z" stroke="#a4aef5" strokeWidth="3" fill={fill('glass')}/>
      <path d="m203 129 27-42m-15 49 19-31" stroke="#b1d6ff" opacity=".16" strokeWidth="5"/>
      <path d="m217 95v41" stroke="#9cacf7" strokeWidth="3"/>
      <path d="m86 91 56 15v42l-56-15zm64 17 27 7v55l-27-8z" fill={fill('glass')} stroke="#627bc1" strokeWidth="2"/>
      <path d="m91 130 28-31m-11 38 29-32m16 35 20-24" stroke="#97ccfe" strokeWidth="5" opacity=".2"/>
      <path d="M114 99v42m40-2v8" stroke="#c5ddff" strokeWidth="3" strokeLinecap="round"/>
      <path d="m84 131 58 15v6l-58-15zm57 28 37 10-7 5-37-11z" fill="#eff5ff"/>
      <path d="m134 163 37 11v5l-37-10z" fill="#889be5"/>
      <path d="m68 49 123 32 60-34v15l-60 35L68 64z" fill="#4856b7"/>
      <path d="m68 49 59-31 124 29-60 34z" fill={fill('roof')} stroke="#eef2ff" strokeWidth="1.6" strokeLinejoin="round"/>
      <path d="m84 48 45-23 105 24-45 24z" fill="#6e78d1"/>
      <path d="m92 50 37-19 96 22-36 20z" fill="#9fa5f6"/>
      {Array.from({ length: 8 }, (_, index) => (
        <g key={index} transform={`translate(${68 + index * 15.375} ${63 + index * 4})`}>
          <path d="M0 0 15.6 4 5.6 24-10 20Z" fill={fill(index % 2 ? 'stripe' : 'aqua')}/>
          <path d="m-10 20 15.6 4v4c0 12-15.6 8-15.6-4z" fill={index % 2 ? '#acb7ff' : '#079eaa'}/>
        </g>
      ))}
      <path d="m191 95-10 20v7q8 8 13-2z" fill="#657ada"/>
      <g transform="translate(125 23) skewY(14)">
        <rect width="43" height="32" rx="8" fill="#4453ac" transform="translate(4 -2)"/>
        <rect width="43" height="32" rx="8" fill="#162758" stroke="#92f4ef" strokeWidth="2"/>
        <g stroke="#76f7df" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          {restaurant ? <path d="M8 22h27M11 19a10 10 0 0 1 21 0zM21 8V6"/> : <path d="M9 8h4l3 11h14l3-8H14M18 24h.5M28 24h.5"/>}
        </g>
      </g>
      <path d="M70 148q-27-9-23-23 19 3 23 23M69 145q-15-32-2-34 12 9 2 34M69 149q1-23 15-22 3 15-15 22" fill={fill('leaf')}/>
      <path d="M57 145h24l-4 15q-8 5-16 0z" fill={fill('stripe')}/>
      <ellipse cx="69" cy="145" rx="12" ry="3.5" fill="#d1faff"/>
      <path d="m206 161 22 5 20-11v17l-20 12-22-6z" fill="#0eaab5"/>
      <path d="m206 161 22 5v18l-22-6z" fill="#56e0d2"/>
      <path d="m206 161 20-11 22 5-20 11z" fill="#affff1"/>
      <path d="m216 163 20-11m-20 11v7" stroke="white" strokeWidth="4"/>
      <path d="m45 51 2 7 7 2-7 2-2 7-2-7-7-2 7-2zm225 38 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#92fff0"/>
      <circle cx="216" cy="23" r="3" fill="#a3adff"/><circle cx="23" cy="116" r="2.5" fill="#b8b5ff"/>
    </svg>
  )
}
