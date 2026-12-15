import { SectionJump } from '../../components/SectionJump'
import { useMemo, useState } from 'react'
import { FileSpreadsheet, Plus, Search } from 'lucide-react'
import { BarcodeScanner } from '../barcode/BarcodeScanner'
import {
  categories,
  columns,
  decodeScan,
  pharmacySearch,
  rules,
  units,
  type Definition,
} from '../../domain/pharmacy'
import { formatMoney } from '../../domain/money'
import { importSheet, preview, saveDefinitions } from './catalog'
import { title, type Workspace } from './workspace'
import type { Product } from '../../domain/types'

export function Editor({ w, onSaved, initial }: { w: Workspace; onSaved?: (p: Product) => void; initial?: Pick<Definition,'name'|'barcode'> }) {
  const [d, set] = useState<Definition>({ category: categories[0], base: 'عبوة', ...initial })
  const field = (key: keyof Definition, numeric = false) => (
    <label key={key}>
      {columns[key]}
      <input
        className="ui-field"
        inputMode={numeric ? 'numeric' : 'text'}
        maxLength={160}
        value={d[key] || ''}
        onChange={(e) => set({ ...d, [key]: e.target.value })}
      />
    </label>
  )
  const scan = (value: string) => set({ ...d, barcode: decodeScan(value).barcode })
  return (
    <form
      className="ph-stack"
      onSubmit={(event) => {
        event.preventDefault()
        void w.update(async () => {
          const [p] = await saveDefinitions(w.store.id, [
            { ...d, barcode: decodeScan(d.barcode || '').barcode },
          ])
          set({ category: d.category, base: 'عبوة' })
          onSaved?.(p)
        }, 'حُفظ التعريف محلياً دون إضافة رصيد. تُسجّل الكمية عند التوريد.')
      }}
    >
      <div className="ph-fields">
        {field('name')}
        <label>
          التصنيف
          <select
            className="ui-field"
            value={d.category}
            onChange={(e) => set({ ...d, category: e.target.value, rule: undefined })}
          >
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        {field('price', true)}
        <label>
          الوحدة الأساسية
          <input
            list="ph-units"
            className="ui-field"
            value={d.base}
            onChange={(e) => set({ ...d, base: e.target.value })}
          />
        </label>
        <datalist id="ph-units">
          {['علبة', 'شريط', 'حبة', 'زجاجة', 'أنبوب', 'عبوة'].map((u) => (
            <option key={u}>{u}</option>
          ))}
        </datalist>
        {field('barcode')}
        {field('strength')}
        {field('form')}
        {field('minimum', true)}
      </div>
      <BarcodeScanner onResult={scan} onError={w.warn} />
      <details>
        <summary>بيانات الصنف والتخزين</summary>
        <div className="ph-fields">
          {field('scientific')}
          {field('ingredient')}
          {field('maker')}
          {field('shelf')}
          {field('storage')}
        </div>
      </details>
      <details>
        <summary>التعبئة والتجزئة</summary>
        <p>
          أدخل الوحدات من الأصغر إلى الأكبر. مثال للتعبئة فقط، 10 حبات في الشريط و3 شرائط في العلبة. تُحسب
          الأسعار من سعر الوحدة الأساسية.
        </p>
        <div className="ph-fields">
          {field('middle')}
          {field('factor', true)}
          {field('pack')}
          {field('count', true)}
        </div>
        <label>
          <input
            type="checkbox"
            checked={d.split === 'نعم'}
            onChange={(e) => set({ ...d, split: e.target.checked ? 'نعم' : 'لا' })}
          />{' '}
          التجزئة معتمدة وفق مرجع موثّق
        </label>
      </details>
      {d.category === 'دواء' && (
        <label>
          ضابط الصرف
          <select
            className="ui-field"
            value={d.rule || rules[0]}
            onChange={(e) => set({ ...d, rule: e.target.value })}
          >
            {rules.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <small>يتوقف البيع عند غياب التحقق أو اشتراط وصفة. لا تسجّل بيانات مرضى.</small>
        </label>
      )}
      {(d.split === 'نعم' || (d.rule && d.rule !== rules[0])) && field('source')}
      <button disabled={w.busy} className="ph-btn main">
        <Plus size={18} />
        حفظ الصنف
      </button>
    </form>
  )
}

function Import({ w }: { w: Workspace }) {
  const [rows, setRows] = useState<Definition[]>([])
  const checked = rows.length ? preview(rows, w.products) : []
  return (
    <details className="ph-panel">
      <summary>
        <FileSpreadsheet size={18} /> استيراد Excel أو CSV
      </summary>
      <div className="ph-stack">
        <a
          className="ph-link"
          download="pharmacy.csv"
          href={
            'data:text/csv;charset=utf-8,' +
            encodeURIComponent('\ufeff' + Object.values(columns).join(',') + '\n')
          }
        >
          تنزيل النموذج الفارغ
        </a>
        <p>
          الحد الأقصى 500 صنف. احفظ الباركود كنص واستعمل الورقة الأولى. ضوابط الصرف الافتراضية توقف بيع
          الدواء.
        </p>
        <input
          className="ui-field"
          type="file"
          accept=".csv,.xlsx"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            setRows([])
            if (file)
              try {
                const data = await importSheet(file)
                preview(data, w.products)
                setRows(data)
              } catch (err) {
                w.warn(err instanceof Error ? err.message : 'تعذر قراءة الملف')
              }
          }}
        />
        {checked.length > 0 && (
          <>
            <div className="ph-scroll">
              {checked.map(({ row, error, product }, i) => (
                <div className="ph-row" key={i}>
                  <span>
                    {i + 2} · {row.name} {row.strength}
                    <small>
                      {row.barcode} · {row.maker} · {product?.attributes.rule}
                    </small>
                  </span>
                  <b>{error || formatMoney(product!.retailPrice)}</b>
                </div>
              ))}
            </div>
            <button
              disabled={w.busy || checked.some((r) => !!r.error)}
              className="ph-btn main"
              onClick={() =>
                w.update(async () => {
                  await saveDefinitions(w.store.id, rows)
                  setRows([])
                }, 'حُفظت التعريفات محلياً')
              }
            >
              تأكيد استيراد {rows.length} صنفاً
            </button>
          </>
        )}
      </div>
    </details>
  )
}

export function Catalog({ w }: { w: Workspace }) {
  const [query, set] = useState('')
  const search = useMemo(() => pharmacySearch(w.products), [w.products])
  const found = useMemo(() => search(query), [search, query])
  return (
    <div className="ph-split">
      <div className="ph-stack">
        <SectionJump target="ph-guide-query">البحث في دليل الأصناف</SectionJump>
        <section className="ph-panel">
          <h2>تعريف صنف جديد</h2>
          <Editor w={w} />
        </section>
        <Import w={w} />
      </div>
      <section className="ph-panel">
        <h2>
          <Search size={19} /> دليل الأصناف · {found.length}
        </h2>
        <input id="ph-guide-query"
          className="ui-field"
          type="search"
          placeholder="الاسم أو المادة الفعالة أو الشركة أو الباركود"
          value={query}
          onChange={(e) => set(e.target.value)}
        />
        {found.slice(0, 100).map((p) => (
          <details key={p.id}>
            <summary>
              {title(p)} · {p.attributes?.maker} {formatMoney(p.retailPrice)}
            </summary>
            <p>
              {p.category} · {p.barcode} · {p.attributes?.scientific} {p.attributes?.ingredient}
            </p>
            <p>
              الرف {p.attributes?.shelf || 'غير محدد'} · {p.attributes?.rule} · {p.attributes?.storage}
            </p>
            <p>
              {units(p.attributes || {}, true)
                .map((u) => u.label + ' × ' + u.factor)
                .join(' / ')}{' '}
              · حد الطلب {p.reorderLevel}
            </p>
          </details>
        ))}
        {found.length > 100 && <p>تظهر أول 100 نتيجة. ضيّق نطاق البحث.</p>}
        {!found.length && <p>لا توجد أصناف مطابقة.</p>}
      </section>
    </div>
  )
}
