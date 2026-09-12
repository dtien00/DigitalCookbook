// src/components/AnalyticsDemoContext.jsx
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
//
// ---- DI STYLE #2: PROVIDER INJECTION (React context) -----------------------
// The pattern refs/teachings/posthog-product-analytics.md calls
// "provider injection (context DI)". Notably, this project uses NONE of its own
// React context — grep src/ for `createContext` and you get zero hits; it
// injects shared services as module singletons (see supabaseClient.js). This
// file demonstrates the alternative it doesn't otherwise use.
//
// THE KEY POINT: this provider injects the SAME singleton from analyticsDemo.js.
// Context here is not a second client — it's just a second DOORWAY to the one
// client. DI is about how a component RECEIVES a dependency, not about how many
// copies exist. The panel proves it: `useAnalytics() === analytics` is true.
//
// This is the exact mechanism <BrowserRouter> uses in main.jsx to make
// useNavigate / useLocation resolve anywhere inside <App/>.
// ============================================================================

import { createContext, useContext } from 'react'
import { analytics } from '../lib/analyticsDemo'

// The context channel. `null` default lets useAnalytics() detect "used outside
// a provider" and throw a clear error instead of silently returning undefined.
const AnalyticsContext = createContext(null)

// Wrap a subtree; every descendant can now read the client from context.
export function AnalyticsProvider({ children, client = analytics }) {
    return (
        <AnalyticsContext.Provider value={client}>
            {children}
        </AnalyticsContext.Provider>
    )
}

// The consumer hook — the provider-DI equivalent of `import { analytics }`.
// Components call `const a = useAnalytics()` and never receive it as a prop.
//
// Co-locating the provider + its hook is idiomatic; the react-refresh lint rule
// prefers one component per file, so production code often splits the hook into
// its own module. Fine to co-locate for a demo — silence the rule right here:
// eslint-disable-next-line react-refresh/only-export-components
export function useAnalytics() {
    const client = useContext(AnalyticsContext)
    if (!client) {
        throw new Error('useAnalytics() must be used inside <AnalyticsProvider>')
    }
    return client
}
