import { describe, expect, it } from 'vitest'
import { activityChoices, matchesActivity } from './activityChoices'
describe('smart activity choices', () => {
  it('keeps every existing canonical activity exactly once', () => {
    expect(activityChoices.map(x=>x.value).sort()).toEqual(['clothing','electronics','grocery','household','mixed','perfume','pharmacy','restaurant','wholesale'])
  })
  it('supports Arabic spelling variants and additional general commerce aliases', () => {
    for (const query of ['إكسسوارات','اكسسوارات','قِطع غيار','مواد بناء','قرطاسيه','ألعاب']) expect(activityChoices.filter(x=>matchesActivity(x,query)).map(x=>x.value)).toContain('mixed')
    expect(activityChoices.filter(x=>matchesActivity(x,'صَيْدَلِيَّة')).map(x=>x.value)).toEqual(['pharmacy'])
    expect(activityChoices.filter(x=>matchesActivity(x,'')).length).toBe(9)
    expect(activityChoices.filter(x=>matchesActivity(x,'لايوجدنشاط'))).toEqual([])
  })
})
