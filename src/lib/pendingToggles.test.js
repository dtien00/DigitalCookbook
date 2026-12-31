import { describe, it, expect } from 'vitest'
import { overlayPendingIds, overlayPendingEntries, recordPending } from './pendingToggles'

describe('overlayPendingIds', () => {
    it('returns the fetched ids when nothing was tapped', () => {
        expect(overlayPendingIds(['a', 'b'], new Map())).toEqual(new Set(['a', 'b']))
    })

    it('treats a missing pending map as no taps', () => {
        expect(overlayPendingIds(['a'], null)).toEqual(new Set(['a']))
    })

    it('keeps an id added while the fetch was in flight', () => {
        // The race this exists for: the answer was read before the insert.
        expect(overlayPendingIds([], new Map([['a', true]]))).toEqual(new Set(['a']))
    })

    it('drops an id removed while the fetch was in flight', () => {
        expect(overlayPendingIds(['a', 'b'], new Map([['a', false]]))).toEqual(new Set(['b']))
    })

    it('is idempotent when the answer already reflects the tap', () => {
        // The write landed before the read: adding again changes nothing.
        expect(overlayPendingIds(['a'], new Map([['a', true]]))).toEqual(new Set(['a']))
        expect(overlayPendingIds([], new Map([['a', false]]))).toEqual(new Set())
    })

    it('accepts any iterable of ids and never mutates its inputs', () => {
        const fetched = new Set(['a'])
        const pending = new Map([['b', true]])
        const out = overlayPendingIds(fetched, pending)
        expect(out).toEqual(new Set(['a', 'b']))
        expect(out).not.toBe(fetched)
        expect(fetched).toEqual(new Set(['a']))
        expect(pending).toEqual(new Map([['b', true]]))
    })
})

describe('overlayPendingEntries', () => {
    it('returns the fetched entries when nothing was tapped', () => {
        const fetched = new Map([['ben', { notify: true }]])
        expect(overlayPendingEntries(fetched, new Map())).toEqual(fetched)
        expect(overlayPendingEntries(fetched, null)).toEqual(fetched)
    })

    it('keeps an entry added while the fetch was in flight', () => {
        const out = overlayPendingEntries([], new Map([['ben', { notify: false }]]))
        expect(out).toEqual(new Map([['ben', { notify: false }]]))
    })

    it('drops an entry removed while the fetch was in flight', () => {
        const fetched = [['ben', { notify: true }], ['cy', { notify: false }]]
        const out = overlayPendingEntries(fetched, new Map([['ben', null]]))
        expect(out).toEqual(new Map([['cy', { notify: false }]]))
    })

    it('lets the tap win over the fetched value for the same key', () => {
        // e.g. the notify checkbox was changed while the follows were loading.
        const out = overlayPendingEntries([['ben', { notify: false }]], new Map([['ben', { notify: true }]]))
        expect(out.get('ben')).toEqual({ notify: true })
    })
})

describe('recordPending', () => {
    const inFlight = () => ({ current: new Map() })

    it('records nothing, and undoes nothing, when no first fetch is in flight', () => {
        const ref = { current: null }
        const undo = recordPending(ref, 'a', true)
        expect(ref.current).toBe(null)
        expect(() => undo()).not.toThrow()
    })

    it('records the state a tap left behind', () => {
        const ref = inFlight()
        recordPending(ref, 'a', true)
        expect(ref.current).toEqual(new Map([['a', true]]))
    })

    it('a failed tap takes its record back out, so the answer decides', () => {
        const ref = inFlight()
        const undo = recordPending(ref, 'a', true)
        undo()
        expect(ref.current).toEqual(new Map())
        // The fetch then answers that the like was already there: it shows.
        expect(overlayPendingIds(['a'], ref.current)).toEqual(new Set(['a']))
    })

    it('a failed tap restores the record of an earlier tap that succeeded', () => {
        const ref = inFlight()
        recordPending(ref, 'a', true) // like: saved
        const undoUnlike = recordPending(ref, 'a', false) // unlike: fails
        undoUnlike()
        expect(ref.current.get('a')).toBe(true)
    })

    it("a failed tap leaves a newer tap's record alone", () => {
        const ref = inFlight()
        const entry = { notify: true }
        const undoFollow = recordPending(ref, 'ben', { notify: false })
        recordPending(ref, 'ben', entry) // the notify box, ticked after
        undoFollow()
        expect(ref.current.get('ben')).toBe(entry)
    })

    it('does nothing once the fetch has answered or a new one has started', () => {
        const ref = inFlight()
        const undo = recordPending(ref, 'a', true)
        const newer = new Map([['b', true]])
        ref.current = newer
        undo()
        expect(ref.current).toBe(newer)
        expect(newer).toEqual(new Map([['b', true]]))

        ref.current = null
        expect(() => undo()).not.toThrow()
    })
})
