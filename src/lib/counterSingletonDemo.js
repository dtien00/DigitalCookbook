// src/lib/counterSingletonDemo.js
//
// ============================================================================
// DEMO ONLY (local branch demo/posthog-analytics-local — never committed).
//
// The counter-example that shows WHY reactive shared state needs context (or a
// store), not a bare module singleton. This is a singleton with a mutable field.
// A component reads `counter.count` during render. Clicking "increment" mutates
// the field — but React has no idea a plain object changed, so it does NOT
// re-render, and the number on screen goes STALE. Only when something else
// triggers a render does the true (higher) value finally appear.
//
// That staleness is the entire reason `supabase` (a singleton) is fine — you
// never render its internals reactively — but a THEME or an AUTH SESSION is not
// a singleton's job: those change and the UI must follow. See ThemeDemoContext.jsx.
// ============================================================================

export const counter = {
    count: 0,
    increment() {
        this.count += 1 // mutates memory; fires no React update
    },
}
