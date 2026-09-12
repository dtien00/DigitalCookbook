// src/components/ThemeDemoContext.jsx
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
//
// This is context doing the job a singleton CANNOT: holding shared REACTIVE
// state. The value here isn't a fixed service handle (like `supabase` or the
// analytics client) — it's `useState` that CHANGES, and every consumer must
// re-render when it does. That "notify all consumers to re-render on change"
// is exactly what React context + state gives you and a bare module singleton
// does not (mutating a singleton field tells React nothing — see
// counterSingletonDemo.js for the broken counter-example).
//
// RULE OF THUMB you can carry out of this repo:
//   • value never changes at runtime (a client, a config)      → module singleton
//   • value changes and many components must react to it        → context + state
// ============================================================================

import { createContext, useContext, useState, useMemo } from 'react'

const ThemeContext = createContext(null)

const THEMES = {
    rustic: { name: 'rustic', bg: '#f3e7d3', fg: '#5a3e1b', accent: '#b08d57' },
    dark: { name: 'dark', bg: '#2b2b2b', fg: '#f0e6d6', accent: '#c8a15a' },
}

export function ThemeProvider({ children }) {
    const [themeName, setThemeName] = useState('rustic')
    // useMemo so the context value object is stable unless themeName changes —
    // otherwise every provider render makes a new object and needlessly
    // re-renders consumers.
    const value = useMemo(
        () => ({
            theme: THEMES[themeName],
            toggle: () => setThemeName((t) => (t === 'rustic' ? 'dark' : 'rustic')),
        }),
        [themeName],
    )
    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme() {
    const ctx = useContext(ThemeContext)
    if (!ctx) throw new Error('useTheme() must be used inside <ThemeProvider>')
    return ctx
}
