import { describe, expect, it, vi } from 'vitest'
import { LatestRead } from './latestRead'

function deferred<T>() {
  let resolve!: (value:T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('latest read boundary', () => {
  it('publishes only the newest result when reads finish out of order', async () => {
    const gate = new LatestRead()
    const older = deferred<string>(), newer = deferred<string>()
    const publish = vi.fn()
    const first = gate.run(() => older.promise, publish, 'failed')
    const second = gate.run(() => newer.promise, publish, 'failed')
    newer.resolve('new'); await second
    older.resolve('old'); await first
    expect(publish.mock.calls).toEqual([[{ok:true,data:'new'}]])
  })
  it('does not publish a stale failure or an unmounted result', async () => {
    const gate = new LatestRead(), pending = deferred<string>()
    const publish = vi.fn()
    const first = gate.run(() => pending.promise,publish,'failed')
    await gate.run(async ()=>'current',publish,'failed')
    pending.reject(new Error('obsolete')); await first
    const last=deferred<string>()
    const second=gate.run(()=>last.promise,publish,'failed')
    gate.invalidate(); last.resolve('unmounted'); await second
    expect(publish.mock.calls).toEqual([[{ok:true,data:'current'}]])
  })
  it('reports read failures without rejecting the caller, then permits retry', async () => {
    const gate = new LatestRead(), publish = vi.fn()
    await expect(gate.run(async()=>{throw new Error('IndexedDB failed')},publish,'fallback')).resolves.toBeUndefined()
    await gate.run(async()=>{throw null},publish,'fallback')
    await gate.run(async()=>7,publish,'fallback')
    expect(publish.mock.calls).toEqual([[{ok:false,error:'IndexedDB failed'}],[{ok:false,error:'fallback'}],[{ok:true,data:7}]])
  })
})
