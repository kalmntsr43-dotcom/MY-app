import { useState, type ReactNode } from 'react'
import { pageWindow } from './pageWindow'

/** Limit mounted rows, never the source used for totals, search or export. */
export function PagedItems<T>({items,columns,children}:{
  items: readonly T[]
  columns?: number
  children: (item: T, pageIndex: number) => ReactNode
}) {
  const [page,setPage] = useState(0)
  const {start,end,index,last} = pageWindow(items.length,page)
  const controls = last > 0 && (
    <div className="col-span-full flex flex-wrap items-center justify-center gap-2 p-3 text-sm">
      <button type="button" className="ui-button ui-button-secondary" onClick={()=>setPage(index-1)} disabled={index===0}>السابق</button>
      <span role="status" aria-live="polite">{start+1} إلى {end} من {items.length}</span>
      <button type="button" className="ui-button ui-button-secondary" onClick={()=>setPage(index+1)} disabled={index===last}>التالي</button>
    </div>
  )
  return <>
    {items.slice(start,end).map(children)}
    {controls && (columns ? <tr><td colSpan={columns}>{controls}</td></tr> : controls)}
  </>
}
