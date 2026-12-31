import { describe, it, expect, vi, afterEach } from 'vitest'
import { getAuthRedirectURL } from './authRedirect'

// ─────────────────────────────────────────────────────────────────────────────
// EXERCISE — completed 2026-12-18 (review notes: the "Exercise review" section
// of refs/teachings/testing-with-stubbed-globals.md). Run it with:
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
    // ── Branch 1: the base — `VITE_SITE_URL || window.location.origin` (line 19)
    it('uses VITE_SITE_URL as the base when it is set', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('/recipe/5')).toBe('https://kitchi.app/recipe/5')
    })
    it('falls back to window.location.origin when VITE_SITE_URL is empty/unset', () => {
        stubEnv({ origin: 'https://preview-abc123.vercel.app' })
        expect(getAuthRedirectURL('/recipe/5')).toBe('https://preview-abc123.vercel.app/recipe/5')
    })
    it('prefers VITE_SITE_URL over a different window origin', () => {
        // The Preview-deploy case the module exists for (authRedirect.js:5-9):
        // the browser is on a fresh *.vercel.app origin, Supabase only allows
        // the canonical one, so the env var has to win.
        stubEnv({ siteUrl: 'https://kitchi.app', origin: 'https://preview-abc123.vercel.app' })
        expect(getAuthRedirectURL('/recipe/5')).toBe('https://kitchi.app/recipe/5')
    })

    // ── Branch 2: the path — `path ?? window.location.pathname` (line 20)
    it('defaults the path to window.location.pathname when no path is passed', () => {
        stubEnv({ siteUrl: 'https://kitchi.app', pathname: '/recipe/42' })
        expect(getAuthRedirectURL()).toBe('https://kitchi.app/recipe/42')
    })
    it('lets an explicit path override the current pathname', () => {
        stubEnv({ siteUrl: 'https://kitchi.app', pathname: '/recipe/42' })
        expect(getAuthRedirectURL('/auth/update-password')).toBe('https://kitchi.app/auth/update-password')
    })
    it('treats an empty-string path as explicit, not as "use the pathname"', () => {
        // Boundary of `??` vs `||`: only null/undefined fall back, so '' is a
        // real (empty) path and lands on the site root, not on /recipe/42.
        stubEnv({ siteUrl: 'https://kitchi.app', pathname: '/recipe/42' })
        expect(getAuthRedirectURL('')).toBe('https://kitchi.app/')
    })

    // ── Branch 3: the join — trim the base's trailing "/", ensure a leading "/" (line 21)
    it('strips a trailing slash on the base so there is no double slash', () => {
        stubEnv({ siteUrl: 'https://kitchi.app/' })
        expect(getAuthRedirectURL('/recipe/5')).toBe('https://kitchi.app/recipe/5')
    })
    it('adds a leading slash when the path lacks one', () => {
        stubEnv({ siteUrl: 'https://kitchi.app' })
        expect(getAuthRedirectURL('dashboard')).toBe('https://kitchi.app/dashboard')
    })
    it('maps a bare "/" path to the site root, even with a trailing-slash base', () => {
        stubEnv({ siteUrl: 'https://kitchi.app/' })
        expect(getAuthRedirectURL('/')).toBe('https://kitchi.app/')
    })
})
