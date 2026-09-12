// src/components/AnalyticsDemoPanel.jsx
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
//
// The on-screen console for the analytics demo: a floating card, bottom-right,
// whose whole job is to make three abstract concepts VISIBLE and clickable:
//   • the live event feed shows the auto-context attached to every capture()
//   • the distinct-id readout flips when you Simulate login / logout (identify/reset)
//   • the feature-flag toggle gates a chunk of UI at runtime (no redeploy)
//
// It deliberately reaches the client through BOTH dependency-injection styles,
// to prove they land on the same object:
//   - `analytics`      ← module-singleton import   (DI style #1)
//   - `useAnalytics()` ← React context hook          (DI style #2)
// The "same client" badge shows `useAnalytics() === analytics`.
//
// Inline styles (not Tailwind) on purpose — self-contained, obviously a demo,
// nothing to clean out of the palette system when you delete this file.
// ============================================================================

import { useEffect, useReducer } from 'react'
import { analytics } from '../lib/analyticsDemo'        // DI style #1
import { useAnalytics } from './AnalyticsDemoContext'    // DI style #2

const box = {
    position: 'fixed', right: 16, bottom: 16, zIndex: 9999,
    width: 340, maxHeight: '70vh', overflow: 'auto',
    background: '#fffaf3', color: '#2b2b2b',
    border: '1px solid #c8b8a0', borderRadius: 10,
    boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
    font: '12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace', padding: 12,
}
const btn = {
    cursor: 'pointer', border: '1px solid #b08d57', background: '#f3e7d3',
    color: '#5a3e1b', borderRadius: 6, padding: '5px 8px', margin: '2px 3px 2px 0', fontSize: 11,
}
const pill = (on) => ({
    display: 'inline-block', padding: '1px 7px', borderRadius: 999, fontWeight: 700,
    background: on ? '#d9ead0' : '#ead6d6', color: on ? '#2f5d2f' : '#8a3b3b',
})

export default function AnalyticsDemoPanel() {
    // DI style #2: pull the client out of React context.
    const clientFromContext = useAnalytics()
    // Force a re-render whenever the client's state changes (via its pub/sub).
    const [, forceRender] = useReducer((n) => n + 1, 0)

    useEffect(() => analytics.subscribe(forceRender), [])   // subscribe() returns the unsubscribe → effect cleanup
    useEffect(() => { analytics.capture('$pageview', { $title: document.title }) }, []) // one event so the feed isn't empty

    const { distinctId, isAnonymous, events, flags } = analytics.getState()
    const sameClient = clientFromContext === analytics       // the punchline of DI style #1 vs #2
    const newImportUi = flags['new-import-ui']

    return (
        <div style={box}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>🧪 Analytics Demo — local only</div>

            {/* ---- WHO: distinct id + identify/reset ---- */}
            <div style={{ marginBottom: 4 }}>
                distinct_id: <strong>{distinctId}</strong>{' '}
                <span style={pill(!isAnonymous)}>{isAnonymous ? 'anonymous' : 'identified'}</span>
            </div>
            <div style={{ marginBottom: 8 }}>
                DI styles reach same client:{' '}
                <span style={pill(sameClient)}>{sameClient ? 'yes ✓' : 'no ✗'}</span>
            </div>

            {/* ---- capture() via each DI style ---- */}
            <div style={{ marginBottom: 6 }}>
                <button style={btn} onClick={() => analytics.capture('demo_click', { via: 'singleton' })}>
                    capture() via singleton
                </button>
                <button style={btn} onClick={() => clientFromContext.capture('demo_click', { via: 'context' })}>
                    capture() via useAnalytics()
                </button>
            </div>

            {/* ---- identify / reset ---- */}
            <div style={{ marginBottom: 8 }}>
                <button style={btn} onClick={() => analytics.identify('user_42', { email: 'demo@kitchi' })}>
                    Simulate login → identify()
                </button>
                <button style={btn} onClick={() => analytics.reset()}>
                    Simulate logout → reset()
                </button>
            </div>

            {/* ---- feature flag: runtime gate over UI ---- */}
            <div style={{ marginBottom: 4 }}>
                <label style={{ cursor: 'pointer' }}>
                    <input
                        type="checkbox"
                        checked={newImportUi}
                        onChange={(e) => analytics.setFeatureFlag('new-import-ui', e.target.checked)}
                    />{' '}
                    feature flag <code>new-import-ui</code>
                </label>
            </div>
            <div style={{ marginBottom: 8, padding: '4px 6px', borderRadius: 6, background: newImportUi ? '#e8f2e0' : '#efe6da' }}>
                {newImportUi ? '✨ NEW import UI (flag ON)' : '📄 Old import UI (flag OFF)'}
            </div>

            {/* ---- the event feed: auto-context made visible ---- */}
            <div style={{ fontWeight: 700, margin: '4px 0' }}>events (newest first)</div>
            {events.length === 0 && <div style={{ opacity: 0.6 }}>— none yet —</div>}
            {events.map((e, i) => (
                <div key={i} style={{ borderTop: '1px dashed #d8c7ad', padding: '4px 0' }}>
                    <div><strong>{e.event}</strong> · <span style={{ opacity: 0.7 }}>{e.distinct_id}</span></div>
                    <div style={{ opacity: 0.8 }}>
                        $browser={e.properties.$browser} · $pathname={e.properties.$pathname}
                        {e.properties.via ? ` · via=${e.properties.via}` : ''}
                    </div>
                </div>
            ))}
        </div>
    )
}
