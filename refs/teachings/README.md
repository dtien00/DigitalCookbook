# `refs/teachings/` — Lessons from shipped solutions

Durable teaching documents distilled from features after they ship (or from design sketches
before they're built). Each lesson walks the real implementation with `file:line` citations,
names the dependencies and what each one is doing for you, and lifts the underlying ideas into
**general patterns** — stated so they transfer to codebases that look nothing like this one.

Written by the `/teach` skill; one file per topic, extended in place ("Second encounter"
sections) when a pattern shows up again rather than duplicated.

| Lesson | Patterns | Source | Date |
|---|---|---|---|
| [Recipe import (paste-to-prefill)](./recipe-import.md) | content sniffing · normalize at the boundary · line-oriented zone state machine | Stage 22, PR #80 | 2026-07-17 |
| [Import transports (file drop · batch queue · bookmarklet · hints)](./import-transports.md) | transport/parse separation · in-page extraction · batch with per-item review | [INPUT.md](../INPUT.md) §2.0–§2.3; file drop + batch shipped `import-file-drop` | 2026-07-19 (2nd: 07-22) |
| [DOM event flow for interactivity](./dom-event-flow-interactivity.md) | capture→target→bubble propagation · pointer capture · lift-handler-to-the-owning-layer | `ui-timer` — TimerDial.jsx | 2026-07-23 |
| [Tailwind utilities & flexbox (icon + label row)](./tailwind-utilities-and-flexbox.md) | utility-first CSS · flex formatting context · design tokens → utilities | New Recipe button — App.jsx:1367 | 2026-07-24 |
| [Favicon & Vite static assets (tab logo)](./favicon-and-vite-static-assets.md) | build-tool static assets (`public/`) · declarative document-head resources | `src/img/Kitchi Logo v1.svg` + index.html:5 | 2026-07-24 |
| [SVG paths & fill-rule (reading the logo)](./svg-paths-fill-rule-evenodd.md) | subpaths + even-odd holes · cubic-Bézier-as-line · painter's model | `public/img/kitchi-logo-v4.svg` | 2026-07-25 |
| [Testing pure functions with Vitest](./testing-pure-functions.md) | characterization testing · equivalence partitioning + boundary values · round-trip (inverse) testing | Stage 20 §3.1 sweep; `src/lib/scaleQuantity.test.js` | 2026-07-28 |
| [Testing impure functions — stubbing ambient globals](./testing-with-stubbed-globals.md) | test doubles (stub vs. mock) · setup/teardown symmetry | coverage-gap survey; exercise `src/lib/authRedirect.test.js` | 2026-08-05 |
| [PostHog product analytics](./posthog-product-analytics.md) | event-instrumentation model · provider injection (context DI) · feature flags (decouple deploy from release) | prospective; `refs/MONETIZATION.md` analytics gap | 2026-08-16 |
| [Shopping-list provenance & data lineage](./provenance-and-data-lineage.md) | provenance / data lineage · derived state over a source of truth · idempotent keyed upsert | Stage N+2c, PRs #64 + #66; `src/lib/shoppingListCore.js` | 2026-08-28 |
