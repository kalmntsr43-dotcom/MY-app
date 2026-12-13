import { DepthIcon } from '../../components/ui'
import { Users, Wallet, ClipboardList, Banknote } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Employee, EmployeeLedgerEntry, EmployeePayTerm, EmployeeWorkEntry, Store } from '../../domain/types'
import { createEmployee, createPayTerm, getEmployeeBalance, listEmployees, postEmployeeMovement, recordWork, approveWork, reverseEmployeeMovement, setEmployeeStatus, summarizeEmployeeLedger, type EmployeeBalance } from '../../domain/employeeLedger'
import { db } from '../../data/db'
import { approveCloudWork, createCloudEmployee, createCloudPayTerm, loadEmployeeCloudBundle, postCloudEmployeeMovement, recordCloudWork, reverseCloudEmployeeMovement, setCloudEmployeeStatus } from '../../data/employeeCloud'

const money = (value: number) => `${Math.round(value).toLocaleString('en-US')} ر.ي`
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') }
const unitLabel = (unit: string) => unit === 'day' ? 'يوم' : unit === 'shift' ? 'وردية' : 'ساعة'
const movementLabel: Record<string, string> = { wage_accrual: 'راتب عن العمل', bonus_accrual: 'مكافأة', advance_issued: 'سلفة مصروفة', payment: 'صرف راتب', deduction: 'خصم', advance_recovery: 'خصم سلفة من الراتب', advance_repayment: 'إرجاع سلفة', reversal: 'تصحيح تسجيل سابق' }

export function EmployeesScreen({ store }: { store: Store }) {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [terms, setTerms] = useState<EmployeePayTerm[]>([])
  const [work, setWork] = useState<EmployeeWorkEntry[]>([])
  const [ledger, setLedger] = useState<EmployeeLedgerEntry[]>([])
  const [balance, setBalance] = useState<EmployeeBalance | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [localOnlyCount, setLocalOnlyCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const actionLock = useRef(false)
  const refreshSequence = useRef(0)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [startedOn, setStartedOn] = useState(today)
  const [frequency, setFrequency] = useState<'daily'|'weekly'|'monthly'>('daily')
  const [amount, setAmount] = useState('')
  const [workUnit, setWorkUnit] = useState<'day'|'shift'|'hour'>('day')
  const [standardUnits, setStandardUnits] = useState('1')
  const [effectiveFrom, setEffectiveFrom] = useState(today)
  const [payTermId, setPayTermId] = useState('')
  const [workDate, setWorkDate] = useState(today)
  const [quantity, setQuantity] = useState('1')
  const [workNote, setWorkNote] = useState('')
  const [movementType, setMovementType] = useState<'bonus_accrual'|'advance_issued'|'payment'|'deduction'|'advance_recovery'|'advance_repayment'>('payment')
  const [movementAmount, setMovementAmount] = useState('')
  const [movementDescription, setMovementDescription] = useState('')
  const [movementReason, setMovementReason] = useState('')
  const [movementDate, setMovementDate] = useState(today)
  const pendingKeys = useRef(new Map<string, { fingerprint: string; key: string }>())
  const cloudEnabled = store.syncStatus === 'linked'
  function getActionKey(slot: string, fingerprint: string) {
    let digest = 14695981039346656037n
    for (let index = 0; index < fingerprint.length; index += 1) {
      digest ^= BigInt(fingerprint.charCodeAt(index))
      digest = BigInt.asUintN(64, digest * 1099511628211n)
    }
    const fingerprintHash = digest.toString(16)
    const existing = pendingKeys.current.get(slot)
    if (existing?.fingerprint === fingerprintHash) return existing.key

    const storageKey = `employee-pending:${store.id}:${slot}`
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) {
        const parsed = JSON.parse(saved) as { fingerprint?: unknown; key?: unknown }
        if (parsed.fingerprint === fingerprintHash && typeof parsed.key === 'string' && parsed.key) {
          pendingKeys.current.set(slot, { fingerprint: fingerprintHash, key: parsed.key })
          return parsed.key
        }
      }
    } catch {
      // In-memory idempotency remains available when browser storage is unavailable.
    }

    const key = 'employee-' + slot + ':' + crypto.randomUUID()
    pendingKeys.current.set(slot, { fingerprint: fingerprintHash, key })
    try {
      localStorage.setItem(storageKey, JSON.stringify({ fingerprint: fingerprintHash, key }))
    } catch {
      // The server still enforces idempotency for the lifetime of this screen.
    }
    return key
  }
  function clearActionKey(slot: string) {
    pendingKeys.current.delete(slot)
    try { localStorage.removeItem(`employee-pending:${store.id}:${slot}`) } catch {
      // Ignore storage cleanup failures; the server-side result remains authoritative.
    }
  }

  const selected = employees.find(item => item.id === selectedId) ?? null
  const canManage = cloudEnabled ? store.role === 'owner' || store.role === 'manager' : store.role === 'owner'

  const refresh = useCallback(async (nextId: string) => {
    const sequence = ++refreshSequence.current
    if (cloudEnabled) {
      const bundle = await loadEmployeeCloudBundle(store.id)
      const localEmployees = await db.employees.where('storeId').equals(store.id).toArray()
      if (sequence !== refreshSequence.current) return
      const remoteIds = new Set(bundle.employees.map((item) => item.id))
      setLocalOnlyCount(localEmployees.filter((item) => !remoteIds.has(item.id)).length)
      const all = bundle.employees.sort((a,b) => a.fullName.localeCompare(b.fullName, 'ar'))
      setEmployees(all)
      const activeId = all.some(item => item.id === nextId) ? nextId : all[0]?.id ?? ''
      setSelectedId(activeId)
      if (!activeId) { setTerms([]); setWork([]); setLedger([]); setBalance(null); return }
      const nextTerms = bundle.payTerms.filter(item => item.employeeId === activeId).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))
      const nextWork = bundle.workEntries.filter(item => item.employeeId === activeId).sort((a,b)=>b.workDate.localeCompare(a.workDate))
      const nextLedger = bundle.ledgerEntries.filter(item => item.employeeId === activeId).sort((a,b)=>b.dateKey.localeCompare(a.dateKey) || b.createdAt.localeCompare(a.createdAt))
      setTerms(nextTerms); setWork(nextWork); setLedger(nextLedger)
      setBalance(bundle.balanceByEmployee.get(activeId) ?? summarizeEmployeeLedger([]))
      setPayTermId(nextTerms.find(t=>!t.effectiveTo)?.id ?? nextTerms[0]?.id ?? '')
      return
    }
    const all = await listEmployees(store.id)
    if (sequence !== refreshSequence.current) return
    setEmployees(all.sort((a,b) => a.fullName.localeCompare(b.fullName, 'ar')))
    const activeId = all.some(item => item.id === nextId) ? nextId : all[0]?.id ?? ''
    setSelectedId(activeId)
    if (!activeId) { setTerms([]); setWork([]); setLedger([]); setBalance(null); return }
    const [nextTerms,nextWork,nextLedger,nextBalance] = await Promise.all([
      db.employeePayTerms.where('[storeId+employeeId]').equals([store.id,activeId]).toArray(),
      db.employeeWorkEntries.where('[storeId+employeeId+workDate]').between([store.id,activeId,'0000-01-01'],[store.id,activeId,'\\uffff']).toArray(),
      db.employeeLedgerEntries.where('[storeId+employeeId+dateKey]').between([store.id,activeId,'0000-01-01'],[store.id,activeId,'\\uffff']).toArray(),
      getEmployeeBalance(store.id,activeId),
    ])
    if (sequence !== refreshSequence.current) return
    setTerms(nextTerms.sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom)))
    setWork(nextWork.sort((a,b)=>b.workDate.localeCompare(a.workDate)))
    setLedger(nextLedger.sort((a,b)=>b.dateKey.localeCompare(a.dateKey) || b.createdAt.localeCompare(a.createdAt)))
    setBalance(nextBalance)
    setPayTermId(nextTerms.find(t=>!t.effectiveTo)?.id ?? nextTerms[0]?.id ?? '')
  }, [store.id, cloudEnabled])

  useEffect(() => {
    void refresh('').catch((caught) => setError(caught instanceof Error ? caught.message : 'تعذر تحميل بيانات الموظفين.'))
    return () => { refreshSequence.current += 1 }
  }, [refresh])
  useEffect(() => {
    if (!cloudEnabled) return
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh(selectedId).catch((caught) => setError(caught instanceof Error ? caught.message : 'تعذر تحديث بيانات الموظفين.'))
    }
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    const refreshInterval = window.setInterval(refreshWhenVisible, 30_000)
    return () => {
      window.clearInterval(refreshInterval)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [cloudEnabled, selectedId, refresh])

  async function run(action: () => Promise<unknown>, message: string, afterSuccess?: () => void, refreshId: string | (() => string) = selectedId) {
    if (actionLock.current) return
    actionLock.current = true
    setBusy(true); setError(''); setSuccess('')
    try { await action(); await refresh(typeof refreshId === 'function' ? refreshId() : refreshId); afterSuccess?.(); setSuccess(message) }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ العملية.') }
    finally { actionLock.current = false; setBusy(false) }
  }

  if (!canManage) return <div className="mx-auto max-w-4xl p-4 sm:p-6"><section className="rounded-2xl border border-notice-200 bg-notice-50 p-5 text-notice-950"><h1 className="text-xl font-black">بيانات الموظفين للمالك فقط</h1><p className="mt-2 text-sm leading-7">الدور المحلي لهذا المحل ليس تفويضاً خادمياً. لا تعرض هذه الشاشة بيانات الأجور إلا عند اختيار دور المالك، لكن هذا القيد على الواجهة وحدها ولا يُعد حماية أمنية على الخادم.</p></section></div>

  return <main dir="rtl" className="employees-premium-page mx-auto w-full max-w-6xl space-y-4 px-3 py-5 sm:px-5 md:px-8">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-ds-brand-deep p-5 text-white shadow-sm sm:p-6">
      <div className="flex min-w-0 flex-1 items-start gap-3"><DepthIcon icon={Users} kind="menu" size="feature" /><div className="min-w-0"><p className="text-xs font-bold text-teal-200">إدارة العاملين والأجور</p>
      <h1 className="mt-1 text-2xl font-black">الموظفون</h1>
      <p className="mt-2 text-sm leading-7 text-slate-200">اعرف كم للعامل، وكم استلم، وكم باقي له. سجل أيام العمل والراتب والسلف من هنا.</p></div></div>
      <button type="button" disabled={busy} onClick={() => { const editor = document.getElementById('employee-create-panel'); if (!(editor instanceof HTMLDetailsElement)) return; editor.open = true; editor.querySelector('summary')?.focus({ preventScroll: true }); editor.scrollIntoView({ block: 'start', behavior: 'instant' }) }} className="min-h-11 rounded-xl border border-white/30 px-4 text-sm font-bold text-white disabled:opacity-50">موظف جديد</button>
      <button type="button" disabled={busy} onClick={()=>void refresh(selectedId).catch((caught)=>setError(caught instanceof Error?caught.message:'تعذر تحديث البيانات.'))} className="min-h-11 rounded-xl border border-white/30 px-4 text-sm font-bold text-white disabled:opacity-50">تحديث البيانات</button>
    </header>
    <div className="employee-notice rounded-xl border border-notice-300 bg-notice-50 p-3 text-sm leading-6 text-notice-950">
      {cloudEnabled ? <><strong>اتصال سحابي مباشر:</strong> تُحمّل بيانات الموظفين من الخادم، وتُنفذ العمليات الحساسة عبر إجراءات خادمية بصلاحيات المالك أو المدير. لا تُرسل بيانات الرواتب إلى مزامنة الكاشير العامة. يلزم اتصال بالإنترنت للحفظ والتحديث.</> : <><strong>وضع محلي:</strong> بيانات الموظفين محفوظة على هذا الجهاز فقط حتى يكتمل ربط المحل السحابي. لا تعتمد عليها بين الأجهزة حالياً.</>}
    </div>
    {cloudEnabled && localOnlyCount > 0 && <p className="employee-notice rounded-xl border border-notice-300 bg-notice-50 p-3 text-sm leading-6 text-notice-950">يوجد {localOnlyCount} موظفاً محفوظاً محلياً من استخدام سابق. لم نرفع هذه السجلات أو نحذفها؛ البيانات المعروضة الآن هي السجلات السحابية فقط، ويجب مراجعة السجلات المحلية قبل نقلها يدوياً.</p>}
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
    {success && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">{success}</p>}
    <div className="employee-layout">
      <section className="ui-surface min-w-0 rounded-2xl p-4 sm:p-5">
        <h2 className="text-lg font-black text-[var(--ds-ink)]">قائمة الموظفين</h2>
        <div className="mt-3 space-y-2">
          {employees.map(employee=><button type="button" key={employee.id} disabled={busy} aria-pressed={selectedId===employee.id} onClick={()=>{if(employee.id===selectedId)return;refreshSequence.current++;setTerms([]);setWork([]);setLedger([]);setBalance(null);setPayTermId('');setMovementAmount('');setMovementDescription('');setMovementReason('');setSelectedId(employee.id);void refresh(employee.id).catch(caught=>setError(caught instanceof Error?caught.message:'تعذر تحديث بيانات الموظف.'))}} className={`employee-select flex min-h-12 w-full items-center justify-between rounded-xl border px-3 text-start ${selectedId===employee.id?'border-ds-brand-deep bg-ds-brand-deep text-white':'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'}`}>
            <span className="ui-initial" aria-hidden="true">{Array.from(employee.fullName.trim())[0]}</span>
            <span className="min-w-0 flex-1 font-bold">{employee.fullName}</span>
            <span className="text-xs">{employee.status==='active'?'نشط':'موقوف'}</span></button>)}
          {!employees.length && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">لا يوجد موظفون مسجلون لهذا المحل.</p>}
        </div>
        <details id="employee-create-panel" style={{ scrollMarginTop: "calc(var(--workspace-header-height, 68px) + 16px)" }} className="mt-4 rounded-xl border border-slate-200 p-3" open={!employees.length}>
          <summary className="min-h-10 cursor-pointer py-2 font-extrabold text-ds-action">إضافة موظف</summary>
          <form className="mt-3 space-y-2" onSubmit={e=>{e.preventDefault();const fingerprint=JSON.stringify([name,phone,jobTitle,startedOn]);const key=getActionKey('create',fingerprint);let createdEmployeeId=selectedId;void run(async()=>{if(cloudEnabled){createdEmployeeId=await createCloudEmployee({storeId:store.id,fullName:name,phone,jobTitle,startedOn,idempotencyKey:key})}else{const item=await createEmployee({storeId:store.id,fullName:name,phone,jobTitle,startedOn});createdEmployeeId=item.id}},'تم تسجيل الموظف.',()=>{clearActionKey('create');setName('');setPhone('');setJobTitle('')},()=>createdEmployeeId)}}>
            <input required value={name} onChange={e=>setName(e.target.value)} placeholder="اسم الموظف *" className="ui-field"/>
            <input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف (اختياري)" className="ui-field"/>
            <input list="employee-job-options" value={jobTitle} onChange={e=>setJobTitle(e.target.value)} placeholder="المسمى أو المهمة — اختر أو اكتب واحفظ" className="ui-field"/>
            <datalist id="employee-job-options"><option value="بائع"/><option value="كاشير"/><option value="عامل"/><option value="محاسب"/><option value="مدير محل"/></datalist>
            <label className="block text-xs font-bold text-slate-600">تاريخ بدء العمل<input type="date" value={startedOn} onChange={e=>setStartedOn(e.target.value)} className="ui-field mt-1"/></label>
            <button disabled={busy} aria-busy={busy} className="ui-button ui-button-primary w-full ">حفظ الموظف</button>
          </form>
        </details>
      </section>
      <section className="min-w-0 space-y-4">
        {selected && <>
          <div className="ui-surface min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold text-ds-action">ملف الموظف</p><h2 className="text-xl font-black text-ds-ink dark:text-slate-100">{selected.fullName}</h2><p className="mt-1 text-sm text-slate-500">{selected.jobTitle || 'بدون مسمى'}{selected.phone ? ' · '+selected.phone : ''}</p></div><button type="button" disabled={busy} onClick={()=>void run(()=>cloudEnabled?setCloudEmployeeStatus(store.id,selected.id,selected.status==='active'?'inactive':'active'):setEmployeeStatus(store.id,selected.id,selected.status==='active'?'inactive':'active'),selected.status==='active'?'تم إيقاف الموظف.':'تم إعادة تفعيل الموظف.')} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold">{selected.status==='active'?'إيقاف الموظف':'إعادة التفعيل'}</button></div>
            <div className="employee-balances">
              {[['إجمالي الراتب والمكافآت',balance?.earned??0],['المدفوع',balance?.paid??0],['الخصومات',balance?.deductions??0],['باقي للعامل',balance?.payable??0],['السلف التي أخذها',balance?.advancesIssued??0],['السلف التي رجّعها أو خُصمت',((balance?.advancesRepaid??0)+(balance?.advancesRecovered??0))],['باقي السلف عليه',balance?.advanceBalance??0]].map(([label,value])=><div key={String(label)} className="rounded-xl bg-slate-50 p-3"><p className="text-[11px] font-bold text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-black tabular-nums text-ds-ink">{balance ? money(Number(value)) : '—'}</p></div>)}
            </div>
          </div>
          <div className="employee-forms">
            <form onSubmit={e=>{e.preventDefault();const fingerprint=JSON.stringify([selected.id,frequency,amount,workUnit,standardUnits,effectiveFrom]);const key=getActionKey('payTerm',fingerprint);void run(()=>cloudEnabled?createCloudPayTerm({storeId:store.id,employeeId:selected.id,frequency,amountYer:Number(amount),workUnit,standardUnitsPerPeriod:Number(standardUnits),effectiveFrom,idempotencyKey:key}):createPayTerm({storeId:store.id,employeeId:selected.id,frequency,amountYer:Number(amount),workUnit,standardUnitsPerPeriod:Number(standardUnits),effectiveFrom}), 'تم حفظ اتفاق الأجر الجديد.',()=>clearActionKey('payTerm'))}} className="space-y-3 ui-surface min-w-0 rounded-2xl p-4">
              <h3 className="flex items-center gap-2 font-black text-[var(--ds-ink)]"><DepthIcon icon={Wallet} kind="collect" size="metric" />اتفاق الأجر</h3>
              <select value={frequency} onChange={e=>{const v=e.target.value as typeof frequency;setFrequency(v);if(v==='daily')setStandardUnits('1')}} className="ui-field"><option value="daily">يومي</option><option value="weekly">أسبوعي</option><option value="monthly">شهري</option></select>
              <input required type="number" min="1" step="1" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="مبلغ الفترة بالريال اليمني" className="ui-field"/>
              <select value={workUnit} onChange={e=>setWorkUnit(e.target.value as typeof workUnit)} className="ui-field"><option value="day">وحدة العمل: يوم</option><option value="shift">وحدة العمل: وردية</option><option value="hour">وحدة العمل: ساعة</option></select>
              {frequency!=='daily'&&<label className="block text-xs font-bold text-slate-600">عدد الوحدات القياسية في الفترة<input type="number" min="1" step="1" value={standardUnits} onChange={e=>setStandardUnits(e.target.value)} className="ui-field mt-1"/></label>}
              <label className="block text-xs font-bold text-slate-600">ساري من<input type="date" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} className="ui-field mt-1"/></label>
              <button disabled={busy} aria-busy={busy} className="ui-button ui-button-primary w-full ">حفظ اتفاق الأجر</button>
              <p className="text-xs leading-5 text-slate-500">الأجر الأسبوعي/الشهري يوزع على عدد الوحدات القياسية الذي تحدده هنا، ثم يُحتسب فقط ما سُجل واعتمد. التقريب إلى أقرب ريال صحيح.</p>
              {terms.map(term=><div key={term.id} className="rounded-lg bg-slate-50 p-2 text-xs dark:bg-slate-800">{term.frequency==='daily'?'يومي':term.frequency==='weekly'?'أسبوعي':'شهري'} · {money(term.amountYer)} · {term.standardUnitsPerPeriod} {unitLabel(term.workUnit)} · {term.effectiveFrom}{term.effectiveTo?' إلى '+term.effectiveTo:' · مفتوح'}</div>)}
            </form>
            <form onSubmit={e=>{e.preventDefault();const fingerprint=JSON.stringify([selected.id,payTermId,workDate,quantity,workNote]);const key=getActionKey('work',fingerprint);const input={storeId:store.id,employeeId:selected.id,payTermId,workDate,workUnit:terms.find(t=>t.id===payTermId)?.workUnit??'day',quantity:Number(quantity),note:workNote};void run(()=>cloudEnabled?recordCloudWork({...input,idempotencyKey:key}):recordWork(input), 'تم تسجيل العمل. اضغط تأكيد العمل حتى يُحسب الراتب.',()=>clearActionKey('work'))}} className="space-y-3 ui-surface min-w-0 rounded-2xl p-4">
              <h3 className="flex items-center gap-2 font-black text-[var(--ds-ink)]"><DepthIcon icon={ClipboardList} kind="menu" size="metric" />تسجيل العمل الفعلي</h3>
              <select required value={payTermId} onChange={e=>setPayTermId(e.target.value)} className="ui-field"><option value="">اختر اتفاق الأجر</option>{terms.map(t=><option key={t.id} value={t.id}>{t.frequency==='daily'?'يومي':t.frequency==='weekly'?'أسبوعي':'شهري'} · {money(t.amountYer)} · {unitLabel(t.workUnit)}</option>)}</select>
              <label className="block text-xs font-bold text-slate-600">تاريخ العمل<input type="date" value={workDate} onChange={e=>setWorkDate(e.target.value)} className="ui-field mt-1"/></label>
              <input required type="number" min="1" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} placeholder="عدد الوحدات الفعلية" className="ui-field"/>
              <input value={workNote} onChange={e=>setWorkNote(e.target.value)} placeholder="ملاحظة اختيارية" className="ui-field"/>
              <button disabled={busy||!payTermId} aria-busy={busy} className="ui-button ui-button-primary w-full ">حفظ سجل العمل</button>
              {work.slice(0,8).map(item=><div key={item.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-2 text-xs dark:bg-slate-800"><span>{item.workDate} · {item.quantity} {unitLabel(item.workUnit)} · {item.status==='draft'?'بانتظار التأكيد':item.status==='approved'?'مؤكد':'ملغى'}</span>{item.status==='draft'&&<button type="button" disabled={busy} onClick={()=>void run(()=>cloudEnabled?approveCloudWork(store.id,item.id):approveWork(store.id,item.id),'تم تأكيد العمل وحساب الراتب.')} className="ui-button ui-button-primary text-xs">تأكيد العمل</button>}</div>)}
            </form>
          </div>
          <form onSubmit={e=>{e.preventDefault();if(busy||!balance)return;const enteredAmount=Number(movementAmount);if(!Number.isSafeInteger(enteredAmount)||enteredAmount<=0){setError('اكتب مبلغاً صحيحاً أكبر من صفر.');return}const description=movementDescription.trim()||movementLabel[movementType];if((movementType==='payment'||movementType==='deduction'||movementType==='advance_recovery')&&enteredAmount>balance.payable){setError('المبلغ أكبر من باقي راتب العامل.');return}if((movementType==='advance_recovery'||movementType==='advance_repayment')&&enteredAmount>balance.advanceBalance){setError('المبلغ أكبر من باقي السلفة على العامل.');return}if(!window.confirm('العامل: '+selected.fullName+'\nالعملية: '+movementLabel[movementType]+'\nالمبلغ: '+money(Number(movementAmount))+'\nهل تريد الحفظ؟'))return;const fingerprint=JSON.stringify([selected.id,movementType,movementAmount,movementDate,description,movementReason]);const key=getActionKey('movement',fingerprint);const input={storeId:store.id,employeeId:selected.id,movementType,amountYer:Number(movementAmount),dateKey:movementDate,description,reason:movementReason};void run(()=>cloudEnabled?postCloudEmployeeMovement({...input,idempotencyKey:key}):postEmployeeMovement({...input,idempotencyKey:key}), 'تم الحفظ في حساب العامل.',()=>{clearActionKey('movement');setMovementAmount('');setMovementDescription('');setMovementReason('')})}} className="grid gap-3 ui-surface min-w-0 rounded-2xl p-4 sm:grid-cols-2 sm:p-5">
            <div className="sm:col-span-2"><h3 className="flex items-center gap-2 font-black text-[var(--ds-ink)]"><DepthIcon icon={Banknote} kind="credit" size="metric" />ماذا تريد أن تسجل؟</h3><p className="mt-1 text-xs text-slate-500">اختر العملية واكتب المبلغ. إذا أخطأت يمكنك تصحيح التسجيل.</p></div>
            <div role="group" aria-label="اختر العملية" className="grid grid-cols-2 gap-2 sm:col-span-2">
              {([['payment','صرف راتب'],['advance_issued','إعطاء سلفة'],['bonus_accrual','إضافة مكافأة'],['deduction','تسجيل خصم'],['advance_recovery','خصم سلفة من الراتب'],['advance_repayment','إرجاع سلفة نقداً']] as const).map(([value,label]) => (
                <button key={value} type="button" disabled={busy} aria-pressed={movementType===value} onClick={()=>setMovementType(value)} className={movementType===value?'ui-button ui-button-primary':'ui-button ui-button-secondary'}>{label}</button>
              ))}
            </div>
            <p className="text-sm text-slate-600 sm:col-span-2">{movementType==='payment'?'سجل المبلغ الذي سلمته للعامل فعلاً.':movementType==='advance_issued'?'سجل السلفة التي أعطيتها للعامل.':movementType==='bonus_accrual'?'أضف مكافأة إلى حساب العامل، دون صرفها الآن.':movementType==='deduction'?'سجل مبلغ الخصم من راتب العامل.':movementType==='advance_recovery'?'خصم السلفة من باقي الراتب، دون دفع نقدي.':'سجل المبلغ الذي رجعه العامل نقداً.'}</p>
            <input required type="number" min="1" step="1" value={movementAmount} onChange={e=>setMovementAmount(e.target.value)} placeholder="المبلغ بالريال اليمني" className="ui-field"/>
            <input type="date" value={movementDate} onChange={e=>setMovementDate(e.target.value)} className="ui-field"/>
            <input value={movementDescription} onChange={e=>setMovementDescription(e.target.value)} placeholder="ملاحظة (اختياري)" className="ui-field"/>
            <input value={movementReason} onChange={e=>setMovementReason(e.target.value)} placeholder="السبب أو الملاحظة" className="min-h-12 rounded-xl border px-3 sm:col-span-2"/>
            <button disabled={busy || !balance} aria-busy={busy} className="ui-button ui-button-primary  sm:col-span-2">{busy?'جاري الحفظ...':!balance?'جاري تحميل الحساب...':'حفظ العملية'}</button>
          </form>
          <section className="ui-surface min-w-0 rounded-2xl p-4 sm:p-5">
            <h3 className="font-black text-ds-ink">كشف الحساب</h3>
            <div className="mt-3 space-y-2">{ledger.map(item=><article key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 p-3"><div className="min-w-0"><p className="font-bold text-slate-800">{movementLabel[item.movementType]??item.movementType}</p><p className="mt-1 text-xs text-slate-500">{item.dateKey} · {item.description}{item.reason?' · '+item.reason:''}</p><p className="text-[11px] text-slate-400">التغيير في باقي الراتب: {money(item.payableDelta)} · التغيير في السلف: {money(item.advanceBalanceDelta)}</p></div><div className="flex items-center gap-2"><strong className="whitespace-nowrap text-sm tabular-nums text-ds-ink">{money(item.amountYer)}</strong>{item.movementType!=='reversal'&&!ledger.some(x=>x.reversalOfId===item.id)&&<button type="button" disabled={busy} onClick={()=>{const reason=window.prompt('لماذا تريد تصحيح هذه العملية؟');if(reason?.trim())void run(()=>cloudEnabled?reverseCloudEmployeeMovement(store.id,selected.id,item.id,reason):reverseEmployeeMovement(store.id,selected.id,item.id,reason),'تم تصحيح العملية مع حفظ التسجيل السابق.')}} className="ui-button ui-button-danger text-xs">تصحيح</button>}</div></article>)}
              {!ledger.length&&<p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">لا توجد حركات مالية بعد.</p>}</div>
          </section>
        </>}
      </section>
    </div>
  </main>
}
