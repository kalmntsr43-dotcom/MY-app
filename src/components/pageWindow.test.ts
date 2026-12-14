import { describe, it, expect } from 'vitest'
import { pageWindow } from './pageWindow'

describe('PERF10 bounded catalog and report rows',()=>{
  it.each([0,1,49,50,51,1000,10000])('reaches each of %i rows exactly once', length=>{
    const source=Array.from({length},(_,i)=>i)
    const seen:number[]=[]
    const {last}=pageWindow(length,0)
    for(let i=0;i<=last;i++){
      const {start,end}=pageWindow(length,i)
      expect(end-start).toBeLessThanOrEqual(50)
      seen.push(...source.slice(start,end))
    }
    expect(seen).toEqual(source)
  })
  it('clamps both ends after data changes',()=>{
    expect(pageWindow(51,45)).toEqual({index:1,last:1,start:50,end:51})
    expect(pageWindow(50,-1)).toEqual({index:0,last:0,start:0,end:50})
  })
})
