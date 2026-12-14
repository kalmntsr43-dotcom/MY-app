import { activityPresentation, orderedProductCategories } from './activityPresentation'
import { describe, expect, it } from 'vitest'
import { dailyActions, getMobilePrimary, getWorkspaceNavigation } from './workspaceNavigation'
import { canOpenWorkspaceRoute } from '../domain/workspacePermissions'
import cashScreen from '../features/cash/CashScreen?raw'

describe('stage 1 daily gateway and navigation', () => {
  for (const activity of ['grocery', 'restaurant', 'electronics', 'clothing', 'perfume', 'household', 'wholesale', 'mixed'] as const) {
    for (const role of ['owner', 'manager', 'cashier'] as const) {
      it(`keeps ${activity}/${role} permitted, consistent and discoverable`, () => {
        const store = { activity, role }
        const actions = dailyActions(store)
        const destinations = getWorkspaceNavigation(store, false, false).flatMap(group => group.items)
        expect(new Set(actions.map(action => action.to)).size).toBe(actions.length)
        expect(actions.every(action => canOpenWorkspaceRoute(role, action.route))).toBe(true)
        expect(actions.every(action => destinations.some(item => item.to === action.route))).toBe(true)
        expect(actions[0]?.id).toBe('sale')
        expect(actions[1]?.id).toBe('collect')
        if (role === 'cashier') {
          expect(actions.some(action => ['debt', 'close', 'expense', 'menu'].includes(action.id))).toBe(false)
          expect(getMobilePrimary(store)).toEqual(['/pos', '/debts'])
          expect(destinations.some(item => item.to === '/staff-invitations')).toBe(true)
        } else {
          expect(actions.slice(2, 7).map(action => action.id)).toEqual(['debt', 'expense', 'purchase', 'return', 'close'])
          expect(actions.at(-1)?.id).toBe('reports')
          expect(getMobilePrimary(store)).toEqual(['/', '/pos', '/debts', '/cash'])
        }
        expect(actions.some(action => action.id === 'kitchen')).toBe(activity === 'restaurant')
        expect(actions.some(action => action.id === 'credit')).toBe(activity !== 'restaurant')
        expect(getWorkspaceNavigation(store, false, true).flatMap(group => group.items).some(item => ['/settings', '/employees', '/staff-invitations'].includes(item.to))).toBe(false)
      })
    }
  }
  it('routes closing to the existing guarded cash form, not a new financial operation', () => {
    expect(dailyActions({ activity: 'grocery', role: 'owner' }).find(action => action.id === 'close')?.to).toBe('/cash#close-day')
    expect(cashScreen).toContain("useOperationTarget('close-day')")
    expect(cashScreen).toContain('id="close-day" tabIndex={-1}')
    expect(cashScreen).toContain('onClick={closeToday}')
    expect(cashScreen).toContain('closeDay(store.id, parseIntegerAmount(actual), closeNote, dayKey)')
    expect(cashScreen).toContain('adenDateKey() !== dayKey')
    expect(cashScreen).toContain('if (cashActionLock.current || !dataReady || close || pendingCashAction) return')
  })
})

describe('stage 4 activity presentation without feature restrictions', () => {
  const activities = Object.keys(activityPresentation) as (keyof typeof activityPresentation)[]
  it('keeps all nine activities and distinct labels and product hints', () => {
    expect(activities).toHaveLength(9)
    expect(activities.slice().sort()).toEqual(['grocery','electronics','clothing','perfume','household','wholesale','mixed','restaurant','pharmacy'].sort())
    expect(new Set(activities.map(a => activityPresentation[a].label)).size).toBe(9)
    expect(new Set(activities.map(a => activityPresentation[a].productHint)).size).toBe(9)
  })
  for (const activity of activities) {
    it('preserves all categories and existing custom values for '+activity, () => {
      const categories = orderedProductCategories(activity,'تصنيف خاص')
      expect(categories).toHaveLength(9)
      expect(categories.slice(0,activityPresentation[activity].preferredCategories.length)).toEqual(activityPresentation[activity].preferredCategories)
      expect(new Set(categories)).toEqual(new Set(orderedProductCategories('mixed','تصنيف خاص')))
      const actions=dailyActions({activity,role:'owner'})
      expect(actions.find(action=>action.id==='products')?.title).toBe(activityPresentation[activity].productAction)
      expect(getWorkspaceNavigation({activity,role:'owner'},false,false).flatMap(g=>g.items).find(item=>item.to==='/products')?.label).toBe(activityPresentation[activity].products)
    })
  }
})
