import { describe, it, expect, vi, afterEach } from 'vitest'
import { getAuthRedirectURL } from './authRedirect'

// ─────────────────────────────────────────────────────────────────────────────
// EXERCISE (fill this in yourself). Run it with:
//     npx vitest run src/lib/authRedirect.test.js
//
// Unlike scaleQuantity / parseQuantity, getAuthRedirectURL is NOT pure: it reads
// two AMBIENT inputs the caller never passes —
//     • import.meta.env.VITE_SITE_URL   (build-time env, set per Vercel env)
//     • window.location.origin / .pathname
// See src/lib/authRedirect.js:18-22.
//
// This project's Vitest runs in a bare Node environment (no jsdom), so `window`
// doesn't exist and VITE_SITE_URL is undefined. THAT is the new skill here:
// before you can assert, you must CONTROL the ambient inputs by *stubbing* them.
// The branches-→-representatives-→-boundaries method from the pure-function
// lesson still applies once the inputs are under your control.
//
// Method + the why: refs/teachings/testing-with-stubbed-globals.md
// ─────────────────────────────────────────────────────────────────────────────

// Provided setup. stubEnv() puts both ambient inputs under test control; the
// afterEach undoes the stubs so tests can't leak into each other.
function stubEnv({ siteUrl, origin = 'http://localhost:5175', pathname = '/' }) {
    // '' is falsy, so omitting siteUrl exercises the window.location.origin fallback.
    vi.stubEnv('VITE_SITE_URL', siteUrl ?? '')
    vi.stubGlobal('window', { location: { origin, pathname } })
}

afterEach(() => {
    vi.unstubAllEnvs()     // undo vi.stubEnv
    vi.unstubAllGlobals()  // undo vi.stubGlobal
})

describe('getAuthRedirectURL', () => {
    // ── WORKED EXAMPLE (the template) — copy this shape into each pending test:
    //    stubEnv(...) → call getAuthRedirectURL(...) → assert the string.
    it('uses VITE_SITE_URL as the base when it is set', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('/recipe/5')).toBe('https://kitchi.app/recipe/5')
    })

    // ── YOUR TURN. These are it.todo (shown as "todo", not fake-green). For each:
    //    change `it.todo('x')` → `it('x', () => { ... })`, choose the stubEnv
    //    inputs, PREDICT the output by reading authRedirect.js, then assert.
    //    Red-first is fine — read the diff and reconcile to green.
    it('falls back to window.location.origin when VITE_SITE_URL is empty/unset', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('')).toBe('https://kitchi.app/')
    })  // stub origin, no siteUrl
    it('defaults the path to window.location.pathname when no path is passed', () => {
        stubEnv({ siteUrl: '' })
        expect(getAuthRedirectURL('')).toBe('http://localhost:5175/')
    })  // call getAuthRedirectURL() with no arg
    it('lets an explicit path override the current pathname', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('recipe/5')).toBe('https://kitchi.app/recipe/5')
    })  // path arg wins over pathname
    it('strips a trailing slash on the base so there is no double slash', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('//recipe/5')).toBe('https://kitchi.app/recipe/5')
    })  // boundary: siteUrl ends in "/"
    it.todo('adds a leading slash when the path lacks one')                             // "dashboard" → ".../dashboard"

    // ── STRETCH (optional): add one more boundary worth pinning. Hints: what does
    //    a bare "/" path produce? If VITE_SITE_URL is set AND origin differs,
    //    which one wins (and which line makes that call)?
})
