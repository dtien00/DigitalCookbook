import { describe, it, expect } from 'vitest'
import {
    isDraftRecipe,
    draftTitle,
    describeDraftAge,
    describeBatchResult,
    describeDraftsInProgress,
} from './recipeDrafts'

describe('isDraftRecipe', () => {
    it('is true only when published_at is null', () => {
        expect(isDraftRecipe({ published_at: null })).toBe(true)
        expect(isDraftRecipe({ published_at: '2026-12-01T10:00:00Z' })).toBe(false)
    })

    it('treats a row without the column as published, not as a draft', () => {
        expect(isDraftRecipe({ title: 'Soup' })).toBe(false)
        expect(isDraftRecipe({ published_at: undefined })).toBe(false)
    })

    it('is false for no recipe at all', () => {
        expect(isDraftRecipe(null)).toBe(false)
        expect(isDraftRecipe(undefined)).toBe(false)
    })
})

describe('draftTitle', () => {
    it('uses the title, trimmed', () => {
        expect(draftTitle({ title: '  Midnight Ramen ' })).toBe('Midnight Ramen')
    })

    it('falls back for a draft saved before a title was typed', () => {
        expect(draftTitle({ title: '' })).toBe('Untitled draft')
        expect(draftTitle({ title: '   ' })).toBe('Untitled draft')
        expect(draftTitle({ title: null })).toBe('Untitled draft')
        expect(draftTitle({})).toBe('Untitled draft')
    })
})

describe('describeDraftAge', () => {
    // Local-time constructors, so the calendar-day maths is checked in
    // whatever zone the suite runs in.
    const now = new Date(2026, 11, 18, 9, 30)

    it('says today for a draft begun earlier today', () => {
        expect(describeDraftAge(new Date(2026, 11, 18, 0, 5), now)).toBe('Started today')
    })

    it('counts calendar days, so last night is yesterday', () => {
        expect(describeDraftAge(new Date(2026, 11, 17, 23, 50), now)).toBe('Started yesterday')
    })

    it('counts days up to a week', () => {
        expect(describeDraftAge(new Date(2026, 11, 15, 12, 0), now)).toBe('Started 3 days ago')
        expect(describeDraftAge(new Date(2026, 11, 12, 12, 0), now)).toBe('Started 6 days ago')
    })

    it('switches to a date after a week', () => {
        const label = describeDraftAge(new Date(2026, 11, 1, 12, 0), now)
        expect(label.startsWith('Started ')).toBe(true)
        expect(label).not.toMatch(/ago|today|yesterday/)
        expect(label).not.toMatch(/2026/)
    })

    it('adds the year for a draft from an earlier year', () => {
        expect(describeDraftAge(new Date(2025, 10, 20, 12, 0), now)).toMatch(/2025/)
    })

    it('accepts an ISO string, as the database returns it', () => {
        expect(describeDraftAge(new Date(2026, 11, 18, 8, 0).toISOString(), now)).toBe('Started today')
    })

    it('treats a timestamp a little in the future (clock skew) as today', () => {
        expect(describeDraftAge(new Date(2026, 11, 18, 9, 31), now)).toBe('Started today')
    })

    it('copes with a missing or broken date', () => {
        expect(describeDraftAge('not a date', now)).toBe('Started recently')
        expect(describeDraftAge(undefined, now)).toBe('Started recently')
    })
})

describe('describeBatchResult', () => {
    it('reports saved recipes alone', () => {
        expect(describeBatchResult(2, 0)).toBe('2 recipes saved')
        expect(describeBatchResult(1, 0)).toBe('1 recipe saved')
    })

    it('reports drafts alone', () => {
        expect(describeBatchResult(0, 3)).toBe('3 drafts kept for later')
        expect(describeBatchResult(0, 1)).toBe('1 draft kept for later')
    })

    it('reports both', () => {
        expect(describeBatchResult(1, 2)).toBe('1 recipe saved, 2 drafts kept for later')
    })

    it('still says something when everything was skipped', () => {
        expect(describeBatchResult(0, 0)).toBe('0 recipes saved')
    })
})

describe('describeDraftsInProgress', () => {
    it('agrees in number', () => {
        expect(describeDraftsInProgress(1)).toBe('You have 1 draft in progress.')
        expect(describeDraftsInProgress(4)).toBe('You have 4 drafts in progress.')
    })
})
