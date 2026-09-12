// src/components/AnalyticsLab.jsx
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
//
// A tabbed "lab" that answers the "how would I actually LEVERAGE this?" question
// for three concepts, each in its own runnable tab:
//
//   1. Context vs. singleton  — WHEN a provider beats a singleton: reactive
//                               shared state (theme) that re-renders consumers,
//                               vs. a singleton counter that goes visibly stale.
//   2. Funnel                 — turning raw captured events into a DECISION:
//                               simulate users, read the conversion, find the drop.
//   3. Feature flags          — per-user % rollout + kill switch: release without
//                               redeploy, ramp 0→100, slam off when it breaks.
//
// Inline styles on purpose (self-contained; nothing to clean out of the palette).
// ============================================================================

import { useEffect, useReducer, useState, useMemo } from 'react'
import { analytics } from '../lib/analyticsDemo'          // DI style #1 (singleton)
import { useAnalytics } from './AnalyticsDemoContext'       // DI style #2 (context)
import { ThemeProvider, useTheme } from './ThemeDemoContext'
import { counter } from '../lib/counterSingletonDemo'

// ---------- shared inline styles ----------
const shell = {
    position: 'fixed', right: 16, bottom: 16, zIndex: 9999, width: 380, maxWidth: '92vw',
    maxHeight: '82vh', display: 'flex', flexDirection: 'column',
    background: '#fffaf3', color: '#2b2b2b', border: '1px solid #c8b8a0', borderRadius: 10,
    boxShadow: '0 8px 24px rgba(0,0,0,0.18)', font: '12px/1.45 ui-monospace, Menlo, monospace',
}
const btn = {
    cursor: 'pointer', border: '1px solid #b08d57', background: '#f3e7d3', color: '#5a3e1b',
    borderRadius: 6, padding: '5px 8px', margin: '2px 3px 2px 0', fontSize: 11,
}
const tabBtn = (active) => ({
    ...btn, background: active ? '#b08d57' : '#f3e7d3', color: active ? '#fff' : '#5a3e1b',
    fontWeight: active ? 700 : 400,
})
const note = { opacity: 0.85, marginTop: 6, fontStyle: 'italic' }
const h = { fontWeight: 700, margin: '2px 0 6px' }

// =====================================================================
// TAB 1 — Context vs. singleton (reactive state is context's real job)
// =====================================================================
function ThemeToggle() {
    const { theme, toggle } = useTheme()
    return <button style={btn} onClick={toggle}>toggle theme (now: {theme.name})</button>
}
function ThemeBadge({ label }) {
    const { theme } = useTheme() // this consumer re-renders whenever the context value changes
    return (
        <span style={{
            display: 'inline-block', padding: '4px 10px', marginRight: 6, borderRadius: 6,
            background: theme.bg, color: theme.fg, border: `1px solid ${theme.accent}`,
        }}>{label}: {theme.name}</span>
    )
}
function SingletonCounterContrast() {
    const [renders, forceRender] = useReducer((n) => n + 1, 0)
    return (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed #d8c7ad' }}>
            <div style={h}>counter-example: a singleton that goes stale</div>
            <div>on-screen count: <strong style={{ fontSize: 16 }}>{counter.count}</strong> · this component has rendered {renders + 1}×</div>
            <button style={btn} onClick={() => counter.increment()}>counter.count++ (mutate singleton)</button>
            <button style={btn} onClick={forceRender}>force re-render</button>
            <div style={note}>
                Click ++ a few times — the number does NOT move; React was never told the object changed.
                Hit “force re-render” and it jumps to the true value. THAT gap is why reactive state
                (theme, auth session) needs context, and a service handle (supabase, the analytics
                client) is fine as a bare singleton.
            </div>
        </div>
    )
}
function ContextVsSingleton() {
    return (
        <ThemeProvider>
            <div style={h}>context: one change, every consumer re-renders</div>
            <ThemeToggle />
            <div style={{ margin: '8px 0' }}>
                <ThemeBadge label="Consumer A" />
                <ThemeBadge label="Consumer B" />
            </div>
            <div style={note}>
                Two separate components, both calling <code>useTheme()</code>. One toggle re-renders
                BOTH — no props threaded between them. That broadcast-on-change is what a singleton
                can’t do (below).
            </div>
            <SingletonCounterContrast />
        </ThemeProvider>
    )
}

// =====================================================================
// TAB 2 — Funnel (events → a decision)
// =====================================================================
const STEPS = ['import_started', 'import_parsed', 'recipe_published']
function FunnelSection() {
    const rows = analytics.computeFunnel(STEPS)
    const first = rows[0]?.count || 0
    const last = rows[rows.length - 1]?.count || 0
    const overall = first ? Math.round((last / first) * 100) : 0
    // biggest step-to-step drop
    let dropIdx = -1, dropPct = 0
    for (let k = 1; k < rows.length; k++) {
        const prev = rows[k - 1].count
        const d = prev ? (prev - rows[k].count) / prev : 0
        if (d > dropPct) { dropPct = d; dropIdx = k }
    }
    return (
        <div>
            <div style={h}>the import → publish funnel</div>
            <button style={btn} onClick={() => analytics.simulateFunnel(STEPS, [5, 4, 3])}>Run 5 users</button>
            <button style={btn} onClick={() => analytics.simulateFunnel(STEPS, [20, 11, 6])}>Run 20 users</button>
            <button style={btn} onClick={() => analytics.clearFunnel()}>Clear</button>
            <div style={{ marginTop: 8 }}>
                {rows.map((r, k) => {
                    const pct = first ? Math.round((r.count / first) * 100) : 0
                    const stepConv = k === 0 ? 100 : rows[k - 1].count ? Math.round((r.count / rows[k - 1].count) * 100) : 0
                    return (
                        <div key={r.step} style={{ margin: '4px 0' }}>
                            <div>{r.step} — <strong>{r.count}</strong> ({pct}% of top{k > 0 ? ` · ${stepConv}% step conv` : ''})</div>
                            <div style={{ height: 12, background: '#efe6da', borderRadius: 4, overflow: 'hidden' }}>
                                <div style={{ width: `${pct}%`, height: '100%', background: '#b08d57' }} />
                            </div>
                        </div>
                    )
                })}
            </div>
            {first > 0 && (
                <div style={note}>
                    Decision: <strong>{overall}%</strong> of people who start an import actually publish.
                    {dropIdx > 0 && <> Biggest fall-off is <strong>{STEPS[dropIdx - 1]} → {STEPS[dropIdx]}</strong>
                        {' '}(−{Math.round(dropPct * 100)}%) — that’s the step to fix, and you only know it because you instrumented all three.</>}
                </div>
            )}
            {first === 0 && <div style={note}>Run some users — you never read raw events to decide; you read the funnel.</div>}
        </div>
    )
}

// =====================================================================
// TAB 3 — Feature flags (per-user rollout + kill switch)
// =====================================================================
const FLAG = 'new-import-ui'
function FlagsSection() {
    const { distinctId } = analytics.getState()
    const r = analytics.getRollout(FLAG)
    const meEnabled = analytics.isEnabledForUser(FLAG, distinctId)
    // 100 synthetic visitors so the observed % lands near the target %. (Small
    // cohorts skew — a real lesson: a 50% flag over 40 users won't be exactly 20.)
    const sampleIds = useMemo(() => Array.from({ length: 100 }, (_, i) => 'visitor-' + i), [])
    const enabled = sampleIds.filter((id) => analytics.isEnabledForUser(FLAG, id))
    return (
        <div>
            <div style={h}>flag <code>{FLAG}</code> — rolled out per user</div>
            <label style={{ display: 'block', margin: '4px 0' }}>
                rollout: <strong>{r.percent}%</strong>{' '}
                <input type="range" min="0" max="100" value={r.percent}
                    onChange={(e) => analytics.setRolloutPercent(FLAG, Number(e.target.value))}
                    style={{ verticalAlign: 'middle', width: 160 }} />
            </label>
            <label style={{ display: 'block', margin: '4px 0', cursor: 'pointer' }}>
                <input type="checkbox" checked={r.killed} onChange={(e) => analytics.setKillSwitch(FLAG, e.target.checked)} />
                {' '}🔴 kill switch (forces OFF for everyone, instantly)
            </label>

            <div style={{ margin: '8px 0', padding: '5px 7px', borderRadius: 6, background: meEnabled ? '#e8f2e0' : '#efe6da' }}>
                YOU (<code>{distinctId}</code>) → <strong>{meEnabled ? 'IN the rollout ✨' : 'OUT 📄'}</strong>
            </div>
            <button style={btn} onClick={() => analytics.identify('user_42')}>Simulate login → identify()</button>
            <button style={btn} onClick={() => analytics.reset()}>logout → reset()</button>
            <div style={note}>↑ change who you are and watch your bucket flip — the flag is decided by your id, deterministically.</div>

            <div style={{ ...h, marginTop: 10 }}>sample of {sampleIds.length} users at {r.percent}%: {enabled.length} enabled ({Math.round(enabled.length / sampleIds.length * 100)}%)</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                {sampleIds.map((id) => (
                    <span key={id} title={id} style={{
                        width: 12, height: 12, borderRadius: 2,
                        background: analytics.isEnabledForUser(FLAG, id) ? '#5a8f3c' : '#d8c7ad',
                    }} />
                ))}
            </div>
            <div style={note}>
                The code shipped once, dark at 0%. You ramp 0→10→50→100 here with no redeploy, and the
                kill switch is your instant rollback. Same idea as <code>VITE_MAINTENANCE</code> in main.jsx,
                but per-user and runtime instead of build-time-global.
            </div>
        </div>
    )
}

// =====================================================================
// Shell
// =====================================================================
export default function AnalyticsLab() {
    const client = useAnalytics()               // proves DI style #2 still resolves
    const [, forceRender] = useReducer((n) => n + 1, 0)
    const [tab, setTab] = useState(1)
    const [open, setOpen] = useState(true)
    useEffect(() => analytics.subscribe(forceRender), []) // re-render Lab on any client change
    const sameClient = client === analytics

    return (
        <div style={shell}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderBottom: '1px solid #e0d2ba' }}>
                <strong>🧪 Analytics &amp; DI Lab — local only</strong>
                <button style={{ ...btn, margin: 0 }} onClick={() => setOpen((o) => !o)}>{open ? '▾ hide' : '▸ show'}</button>
            </div>
            {open && (
                <>
                    <div style={{ padding: '6px 10px 0' }}>
                        <button style={tabBtn(tab === 1)} onClick={() => setTab(1)}>1 · Context</button>
                        <button style={tabBtn(tab === 2)} onClick={() => setTab(2)}>2 · Funnel</button>
                        <button style={tabBtn(tab === 3)} onClick={() => setTab(3)}>3 · Flags</button>
                        <span style={{ float: 'right', fontSize: 10, opacity: 0.7 }}>DI#1≡DI#2: {sameClient ? '✓' : '✗'}</span>
                    </div>
                    <div style={{ padding: 10, overflow: 'auto' }}>
                        {tab === 1 && <ContextVsSingleton />}
                        {tab === 2 && <FunnelSection />}
                        {tab === 3 && <FlagsSection />}
                    </div>
                </>
            )}
        </div>
    )
}
