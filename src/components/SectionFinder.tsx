import { Search } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Store } from '../domain/types'
import { dailyActions, type getWorkspaceNavigation } from './workspaceNavigation'

function simplify(text: string) {
  return text.trim().replace(/[أإآ]/g,'ا').replace(/[\u0640\u064b-\u065f]/g,'').replace(/ة/g,'ه')
}

/** Search only links already offered to this role, store and connectivity mode. */
export function SectionFinder({ groups, store, onSelect }: {
  groups: ReturnType<typeof getWorkspaceNavigation>
  store: Store
  onSelect?: () => void
}) {
  const [query, setQuery] = useState('')
  const term = simplify(query)
  const sections = groups.flatMap(group => group.items)
  const links = term ? [
    ...sections.map(item => ({ to: item.to, label: item.label, hint: item.mobile, icon: item.icon })),
    ...dailyActions(store).filter(action => sections.some(item => item.to === action.route))
      .map(item => ({ to: item.to, label: item.title, hint: item.detail, icon: item.icon })),
  ].filter(item => simplify(item.label + ' ' + item.hint).includes(term))
    .filter((item, index, all) => all.findIndex(other => item.to === other.to) === index) : []
  return (
    <div className="market-finder" data-searching={Boolean(term)}>
      <label>
        <Search size={18} aria-hidden="true" />
        <input type="search" placeholder="ابحث عن قسم أو عملية" aria-label="ابحث عن قسم أو عملية"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      {term && <div>
        {!links.length && <p role="status">لم نجد نتيجة. جرّب كلمة أخرى.</p>}
        {links.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} onClick={() => { setQuery(''); onSelect?.() }}>
            <Icon size={18} aria-hidden="true" />{label}
          </Link>
        ))}
      </div>}
    </div>
  )
}
