// src/lib/analyticsDemo.js
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
// A hand-rolled, in-memory fake of a product-analytics client, shaped like
// PostHog. NO network, NO API key, NO external service. Everything it "sends"
// it just console.log()s and keeps in an in-memory array so the on-screen
// AnalyticsDemoPanel can render it live.
//
// It exists to make three ideas from refs/teachings/posthog-product-analytics.md
// concrete and clickable:
//   1. auto-context   — every capture() auto-attaches browser / url / referrer…
//   2. identify/reset — the anonymous-ID → real-user → anonymous lifecycle
//   3. feature flags  — a runtime on/off gate ("decouple deploy from release")
//
// ---- DI STYLE #1: MODULE SINGLETON -----------------------------------------
// This file creates ONE client and exports it. Import it anywhere and call it
// directly — the exact shape src/lib/supabaseClient.js uses to expose `supabase`.
// No React, no provider, no context needed. See AnalyticsDemoContext.jsx for
// DI STYLE #2, which hands out this *same* object through React context instead.
// ============================================================================

// A fresh random anonymous id. A real SDK persists this in localStorage so the
// same browser keeps one id across visits; we keep it in memory for the demo.
function makeAnonId() {
    return 'anon_' + Math.random().toString(36).slice(2, 10)
}

// ---- auto-context ----------------------------------------------------------
// The properties a real SDK reads off the browser and merges into EVERY event,
// so you never pass them by hand. THIS is the "auto-context" term. PostHog
// prefixes these with `$` ($browser, $current_url, …); we mirror that so the
// feed looks familiar. Read straight off navigator / location / document /
// screen at send time.
function autoContext() {
    const ua = navigator.userAgent
    return {
        $browser: ua.includes('Edg') ? 'Edge'
            : ua.includes('Chrome') ? 'Chrome'
                : ua.includes('Firefox') ? 'Firefox'
                    : ua.includes('Safari') ? 'Safari' : 'Other',
        $current_url: window.location.href,
        $pathname: window.location.pathname,
        $referrer: document.referrer || '$direct',
        $screen: `${window.screen.width}x${window.screen.height}`,
        $viewport: `${window.innerWidth}x${window.innerHeight}`,
    }
}

class AnalyticsDemoClient {
    constructor() {
        this.distinctId = makeAnonId()          // "who" — anonymous until identify()
        this.isAnonymous = true
        this.events = []                        // the in-memory "event store"
        this.flags = { 'new-import-ui': false } // simple boolean flag (original panel)
        this.funnelEvents = []                  // synthetic multi-user events for the funnel demo
        this.rollouts = {                       // per-user rollout state for the flags demo
            'new-import-ui': { percent: 0, killed: false },
        }
        this.listeners = new Set()              // pub/sub so the panel re-renders
    }

    // A tiny deterministic string hash (FNV-1a). Same input → same number,
    // every time, on every machine. That determinism is what makes a % rollout
    // *stable per user* instead of a coin flip that flickers on each page load.
    _hash(str) {
        let h = 2166136261
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i)
            h = Math.imul(h, 16777619)
        }
        return h >>> 0
    }

    // ---- pub/sub (lets the panel subscribe to state changes) ----
    subscribe(fn) {
        this.listeners.add(fn)
        return () => this.listeners.delete(fn) // caller uses this as the effect cleanup
    }
    _notify() {
        this.listeners.forEach((fn) => fn())
    }

    // ---- the core call: capture(event, properties) ----
    // You pass the event name and YOUR properties; the client merges in
    // auto-context, the distinct id ("who"), and a timestamp ("when").
    capture(event, props = {}) {
        const payload = {
            event,
            timestamp: new Date().toISOString(),        // when
            distinct_id: this.distinctId,               // who
            properties: { ...props, ...autoContext() }, // yours + auto-context
        }
        this.events.unshift(payload)                    // newest first
        if (this.events.length > 30) this.events.pop()  // cap the demo feed
        console.log('[analyticsDemo] capture →', event, payload.properties)
        this._notify()
        return payload
    }

    // identify(): bind this anonymous browser to a real user id, keeping the
    // pre-login trail. In the real app this fires inside App.jsx's
    // onAuthStateChange when a session appears — see
    // refs/teachings/posthog-product-analytics.md (App.jsx:322).
    identify(userId, traits = {}) {
        const previousAnon = this.distinctId
        this.distinctId = userId
        this.isAnonymous = false
        this.capture('$identify', { $anon_distinct_id: previousAnon, ...traits })
    }

    // reset(): forget the identity and mint a fresh anonymous id, so the next
    // person on a shared browser isn't attributed to the last. Fires on logout
    // (App.jsx:332, the `event === 'SIGNED_OUT'` branch).
    reset() {
        this.distinctId = makeAnonId()
        this.isAnonymous = true
        this.capture('$reset')
    }

    // ---- feature flags: a runtime gate you flip without redeploying ----
    isFeatureEnabled(flag) {
        return !!this.flags[flag]
    }
    setFeatureFlag(flag, on) {
        this.flags[flag] = !!on
        this.capture('$feature_flag_called', { flag, enabled: !!on })
    }

    // ---- per-user feature-flag rollout (the real leverage) ----
    // The flag value is NOT a global boolean; it's computed for a specific user
    // at call time. Kill switch wins over everything (instant off, no redeploy).
    // Otherwise: bucket the user into 0–99 by hashing their id + the flag name,
    // and enable them if their bucket falls under the rollout percentage.
    isEnabledForUser(flag, distinctId) {
        const r = this.rollouts[flag]
        if (!r || r.killed) return false
        return (this._hash(distinctId + ':' + flag) % 100) < r.percent
    }
    getRollout(flag) {
        return this.rollouts[flag] || { percent: 0, killed: false }
    }
    setRolloutPercent(flag, percent) {
        if (!this.rollouts[flag]) this.rollouts[flag] = { percent: 0, killed: false }
        this.rollouts[flag].percent = Math.max(0, Math.min(100, percent))
        this._notify()
    }
    setKillSwitch(flag, killed) {
        if (!this.rollouts[flag]) this.rollouts[flag] = { percent: 0, killed: false }
        this.rollouts[flag].killed = !!killed
        this._notify()
    }

    // ---- funnel simulation + math (turning events into a decision) ----
    // `counts` is how many synthetic users reach each ordered step; it must be
    // non-increasing (you can't publish without first starting). Each user emits
    // one event per step they reach, tagged with their own id — exactly the raw
    // material a real funnel query aggregates.
    simulateFunnel(steps, counts) {
        const total = counts[0]
        for (let u = 0; u < total; u++) {
            const id = 'sim_' + Math.random().toString(36).slice(2, 7)
            let depth = 0
            for (let s = 0; s < steps.length; s++) if (u < counts[s]) depth = s
            for (let s = 0; s <= depth; s++) {
                this.funnelEvents.push({ event: steps[s], distinct_id: id })
            }
        }
        this._notify()
    }
    // Count unique users who completed EVERY step up to k (an ordered funnel):
    // the intersection of the id-sets for steps 0..k.
    computeFunnel(steps) {
        const idsByStep = steps.map(
            (st) => new Set(this.funnelEvents.filter((e) => e.event === st).map((e) => e.distinct_id)),
        )
        return steps.map((step, k) => {
            let inter = [...(idsByStep[0] || [])]
            for (let i = 1; i <= k; i++) inter = inter.filter((id) => idsByStep[i].has(id))
            return { step, count: inter.length }
        })
    }
    clearFunnel() {
        this.funnelEvents = []
        this._notify()
    }

    // Snapshot for the panel to render.
    getState() {
        return {
            distinctId: this.distinctId,
            isAnonymous: this.isAnonymous,
            events: this.events,
            flags: this.flags,
        }
    }
}

// THE SINGLETON — constructed once at module load, shared by every importer.
// This is the whole of DI style #1: `import { analytics } from './analyticsDemo'`.
export const analytics = new AnalyticsDemoClient()
