# PostHog product analytics — how it works

*Taught: 2026-08-16 · Source: prospective (not yet installed); `refs/MONETIZATION.md` flags analytics as the blocking gap · Patterns: event-instrumentation model · provider injection (context DI) · feature flags (decouple deploy from release)*

## The problem

DigitalCookbook is live but flying blind. [MONETIZATION.md:56](../MONETIZATION.md) states it plainly — *"No analytics of any kind (verified: zero instrumentation in `src/` or docs) ... Blocking."* — and lists analytics as the first "Now, $0–9" investment ([MONETIZATION.md:359](../MONETIZATION.md)). You can't answer "how many people used the app this week," "does anyone finish the import flow," or "which feature is dead weight." PostHog is one candidate answer: a single hosted service that captures behavioral events, replays sessions, runs feature flags, and shows funnels — the whole product-analytics stack behind one SDK.

This lesson teaches what PostHog *is*, exactly where it would bolt into this codebase, what it would cost you (in bundle, privacy, and consent obligations), and — most importantly — the three transferable patterns underneath it, so you can evaluate *any* analytics tool, not just this one.

## How it works

### The mental model: PostHog is an event pipe with dashboards on the end

Every analytics tool, PostHog included, is the same shape:

```
your app  ──capture(event, props)──▶  ingestion API  ──▶  event store  ──▶  queries/dashboards
   │                                                                              ▲
   └── each browser gets a stable anonymous ID; identify() later binds it to a real user
```

You emit **events** (`"recipe_imported"`, `"$pageview"`) with **properties** (`{ source: "url", ingredient_count: 12 }`). PostHog stamps each with a **distinct ID** (who), a timestamp (when), and auto-collected context (browser, URL, referrer). On the server side those events pile up in a columnar store you query as **funnels** (how many make it from step A to B), **trends** (counts over time), **retention** (do they come back), and **session replays** (a DOM re-recording of the actual visit). Feature flags and surveys ride the *same* SDK connection back the other direction — the client asks "is flag X on for this user?" on load.

The critical distinction PostHog leans on is **autocapture vs. manual events**:
- **Autocapture** — the SDK attaches global listeners and records every click, input change, and pageview automatically, tagged by CSS selector. Zero instrumentation code; you get data on day one but it's noisy and selector-fragile.
- **Manual `capture()`** — you call it deliberately at meaningful moments (`recipe_published`, `shopping_list_shared`). Precise, stable, self-documenting — but only exists where you wrote it.

Real setups use both: autocapture for the long tail, hand-placed events for the funnels you actually care about.

### The four integration points in *this* codebase

PostHog isn't installed, so the walkthrough is "where each piece lands," grounded in the files it would touch:

**1. The client singleton — mirror `supabaseClient.js` exactly.** [src/lib/supabaseClient.js:3-10](../../src/lib/supabaseClient.js) is the template: read config from `import.meta.env.VITE_*`, warn (don't throw) if missing, export one initialized client for the whole app.

```js
// src/lib/posthogClient.js  (proposed — mirrors supabaseClient.js)
import posthog from 'posthog-js'
const key  = import.meta.env.VITE_POSTHOG_KEY
const host = import.meta.env.VITE_POSTHOG_HOST
if (key) posthog.init(key, { api_host: host, capture_pageview: false })
export default posthog
```

`capture_pageview: false` is deliberate — this app is a client-side SPA on `BrowserRouter` ([main.jsx:36](../../src/main.jsx)), so the browser only ever "loads a page" once. Autocaptured pageviews would undercount every in-app navigation to zero. You capture pageviews yourself on route change instead (point 3).

**2. Provider at the root — one line into the existing render tree.** [main.jsx:27-39](../../src/main.jsx) already nests `<React.StrictMode><BrowserRouter><App/></BrowserRouter></React.StrictMode>`. A `<PostHogProvider client={posthog}>` wraps `<App/>` in the same stack, so any component can reach the SDK through a hook without prop-drilling. This is the identical mechanism `BrowserRouter` uses to make `useNavigate`/`useLocation` work everywhere — see the comment at [main.jsx:32-35](../../src/main.jsx).

**3. Identity + pageviews — hook into the auth effect that already exists.** [App.jsx:308-339](../../src/App.jsx) is the one place session state is established: `supabase.auth.getSession()` on mount, then `onAuthStateChange` for every login/logout. That's exactly where identity binding belongs:
- When a `session` appears ([App.jsx:322](../../src/App.jsx)) → `posthog.identify(session.user.id)` — merges this browser's anonymous history onto the real user.
- On `event === 'SIGNED_OUT'` ([App.jsx:332](../../src/App.jsx)) → `posthog.reset()` — starts a fresh anonymous ID so the next person on a shared computer isn't attributed to the last.
- A separate small effect keyed on `useLocation().pathname` fires `posthog.capture('$pageview')` on every route change — the manual replacement for the autocapture you disabled in point 1.

**4. Funnel events — hand-placed at the moments that matter.** The events worth a `capture()` call are the ones [MONETIZATION.md](../MONETIZATION.md) would want denominated: `recipe_imported` inside the import modal's success path ([src/lib/recipeImport.js](../../src/lib/recipeImport.js) consumers), `recipe_published` in [CreateRecipe.jsx](../../src/components/CreateRecipe.jsx), `shopping_list_shared` in the share flow ([src/lib/shareList.js](../../src/lib/shareList.js)). Each is one line at the point of success; together they define the funnels you'll actually read.

That's the whole footprint: one new lib file, one provider line, ~4 lines in an existing effect, and a scattering of one-line `capture()` calls. Everything else (dashboards, funnels, replays) lives on PostHog's servers, configured in their UI, not in your repo.

### The ad-blocker tax (an implementation detail that bites everyone)

PostHog's ingestion domain is on every blocklist. A meaningful slice of events never arrive because uBlock/Brave/Safari drop the request. The standard fix is a **reverse proxy**: serve PostHog through a path on your *own* domain (a Vercel rewrite from `/ingest/*` → PostHog), so requests look first-party. Worth knowing before you trust the numbers — it's the difference between measuring 60% and 95% of your traffic.

## Dependencies, and what each is doing for you

- **`posthog-js`** (npm, browser SDK) — the client: generates and persists the anonymous ID, batches events, retries failed sends, handles autocapture listeners, and fetches feature-flag values. *Without it:* you'd hand-roll a UUID in `localStorage`, a `navigator.sendBeacon` batcher with retry/backoff, an event queue that survives page unload, and a schema for the JSON you POST — before you've collected a single number.
- **`posthog-js/react`** (npm, React bindings) — `<PostHogProvider>` + `usePostHog()`/`useFeatureFlagEnabled()` hooks. Thin wrapper over the same React Context DI that `BrowserRouter` uses. *Without it:* your own `createContext` + `useContext` around the singleton — genuinely a few lines, which is why some teams skip this package and import the singleton directly (as this app does with `supabase`).
- **PostHog Cloud** (hosted service) — ingestion endpoint, columnar event store (ClickHouse under the hood), and the dashboard/funnel/replay UI. This is the part you're really "buying" (free tier: ~1M events + 5k replays/mo). *Without it:* you'd stand up ClickHouse or Postgres, write ingestion + aggregation, and build charting — i.e. rebuild the product. Self-hosting PostHog is possible but is a Docker/infra commitment, not a config line.
- **Browser platform APIs it leans on** — `localStorage`/cookies (the persistent anonymous ID), `fetch` + `navigator.sendBeacon` (event transport that survives tab close), the History API (SPA route detection). PostHog abstracts the cross-browser sharp edges of all three.

## Pattern: event-instrumentation model (identify · capture · reset)

**Also known as:** product analytics / behavioral event tracking; the "distinct-ID + event stream" model shared by Mixpanel, Amplitude, Segment, GA4.
**Problem it solves:** you need to answer *behavioral* questions ("how many, in what order, do they return?") that server logs and a database can't — logs don't know a returning user, and your DB stores end-state, not the path to it.
**The recipe:**
1. On first visit, mint a stable **anonymous ID** and persist it client-side.
2. Emit **events** — a verb-noun name plus a flat bag of **properties** — at moments you care about.
3. When the person authenticates, **`identify(realId)`** to merge the anonymous trail onto the known user.
4. On logout, **`reset()`** so the next person starts clean.
5. Query the accumulated stream as funnels / trends / retention, denominated in unique IDs.
**Here:** step 1 is `posthog.init()` in the proposed [posthogClient.js](../../src/lib/supabaseClient.js) (mint-on-init); steps 3–4 map onto the existing auth branches at [App.jsx:322](../../src/App.jsx) (`identify`) and [App.jsx:332](../../src/App.jsx) (`reset`); step 2 is the hand-placed `capture()` calls in the import/publish/share paths; step 5 lives in PostHog's UI.
**Reach for it again when:** you need to understand *user behavior over time* — funnels, activation, retention. **Not when:** you need exact financial/transactional counts (query your DB — analytics is sampled and blockable) or server-side aggregates (use logs/metrics).

## Pattern: provider injection (React Context as dependency injection)

**Also known as:** the Provider pattern; dependency injection; inversion of control. The module-singleton variant (import a ready-made instance) is the same idea without the tree.
**Problem it solves:** a shared service (analytics client, auth client, theme, router) is needed by components scattered all over the tree, and threading it through every intermediate component as props (prop-drilling) is miserable and couples unrelated components.
**The recipe:**
1. Create the service instance once, at a single well-known place.
2. Make it ambiently available to a subtree — either wrap that subtree in a **Provider** that puts the instance on context, or export it as a **module singleton** everyone imports.
3. Consumers pull it via a hook (`usePostHog()`) or a direct import — never via props.
**Here:** this repo already runs *both* styles. `supabase` is a **module singleton** — [supabaseClient.js:10](../../src/lib/supabaseClient.js) exports one `createClient()` and every file imports it directly. `BrowserRouter` at [main.jsx:36](../../src/main.jsx) is the **Provider** style — it injects router context so `useLocation`/`useNavigate` resolve anywhere in `App`. A PostHog provider would sit right beside it; whether you use the provider or just import the singleton (like `supabase`) is a genuine judgment call, not a rule.
**Reach for it again when:** many components need one shared, long-lived instance. **Not when:** only one or two adjacent components need it — pass a prop; a context is overkill and obscures the data flow.

## Pattern: feature flags (decouple deploy from release)

**Also known as:** feature toggles, kill switches, gates; the umbrella practice is *progressive delivery* (canary / percentage rollouts / A-B tests).
**Problem it solves:** shipping code and releasing a feature to users are forced to be the same event by a plain deploy. You want to merge/deploy code *dark*, then turn it on for 5% of users, or one beta cohort, or instantly *off* when it breaks — all without a redeploy.
**The recipe:**
1. Wrap the new behavior in a runtime check: `if (flagEnabled('x')) { new } else { old }`.
2. Store the flag's on/off (and targeting rules: which users, what %) *outside* the code — a config service you can change live.
3. Evaluate the flag per-user at runtime; ship both branches.
4. Roll forward (widen the %) or roll back (flip off) by editing config, never by deploying.
**Here:** the app already has the *primitive*, deploy-time version — [main.jsx:25](../../src/main.jsx) reads `VITE_MAINTENANCE` and swaps the whole tree for `<MaintenancePage/>`. But that's baked in at build time: flipping it means a rebuild + redeploy, and it's all-or-nothing for every user. PostHog flags are the **runtime, per-user** upgrade: `useFeatureFlagEnabled('new-import-ui')` reads a value fetched on load, targetable to 10% of users or a specific cohort, flippable from a dashboard with no deploy. Same concept, moved from build-time-global to runtime-per-user.
**Reach for it again when:** you want to release incrementally, run an experiment, or keep a kill switch on risky code. **Not when:** the toggle is truly static and global (a build-time env var like `VITE_MAINTENANCE` is simpler and has zero runtime cost).

## Is PostHog the right fit here? (honest weighing)

The teach isn't a sales pitch, so: [MONETIZATION.md:326](../MONETIZATION.md) states a hard principle — *"Data is not the product ... privacy-respecting analytics (e.g. Plausible/Umami-class) over invasive tracking."*

- **PostHog's strength** is breadth: analytics **+** session replay **+** flags **+** surveys **+** experiments in one free-tier SDK. If you'll eventually want funnels *and* to watch real sessions *and* to A/B test the import flow, PostHog is one integration instead of four.
- **PostHog's cost** is that it's the heavier, more invasive end of the spectrum: default autocapture + session replay + cookies means you owe a **consent banner / CMP** and a privacy policy *before* it's lawful next to user content — which [MONETIZATION.md](../MONETIZATION.md) lists as its own blocking gap. It can run cookieless/replay-off to soften this, but then you're using a fraction of what makes it PostHog.
- **The lighter alternative** the doc leans toward — **Plausible / Umami** — is cookieless, no-consent-needed, and answers the *one question that's actually blocking* ("how many sessions?") with a script tag and near-zero privacy surface. It does *not* give you replays, flags, or funnels.

**Honest read for a pre-traffic portfolio project:** if the immediate need is just the session baseline every monetization decision depends on, a Plausible-class tool clears the block with less privacy debt. PostHog earns its weight the moment you want to *act* on behavior — debug a drop-off with replays, gate a feature, run an experiment. Both are defensible; the choice is "one blocking number now, cheaply" vs. "a platform I'll grow into." Know which problem you're solving before you `npm install`.

## Do it yourself next time

Evaluating (any) analytics tool, in order:
1. **Name the question first.** "How many sessions?" and "why do people abandon import?" are *different tools*. Write the question before shopping.
2. **Check the consent cost.** Cookies / fingerprinting / session replay → you need a CMP + privacy policy first. Cookieless → you often don't. This gates legality, not just ethics.
3. **Find the singleton home.** Copy the shape of [supabaseClient.js](../../src/lib/supabaseClient.js): `VITE_*` env in, warn-don't-throw on missing, export one instance.
4. **Wrap once at the root.** Beside `BrowserRouter` in [main.jsx](../../src/main.jsx) — or skip the provider and import the singleton directly, like `supabase`.
5. **Bind identity where auth already lives.** [App.jsx:308-339](../../src/App.jsx): `identify` on session, `reset` on `SIGNED_OUT`. Don't invent a second auth listener.
6. **Turn off SPA-hostile defaults.** `capture_pageview: false`, then fire pageviews on `useLocation` change — otherwise every in-app nav is invisible.
7. **Instrument the funnel, not everything.** 3–5 hand-placed `capture()` calls at real success moments beat 500 autocaptured clicks you'll never read.
8. **Verify against the ad-blocker tax.** Open the app in a browser with uBlock on; if events vanish, you need the first-party reverse proxy before the numbers mean anything.

## Further reading

- [PostHog JS SDK docs](https://posthog.com/docs/libraries/js) — `init`, `capture`, `identify`, autocapture config.
- [PostHog: identifying users](https://posthog.com/docs/product-analytics/identify) — the anonymous-ID → `identify` → `reset` lifecycle (the pattern-1 recipe, canonical).
- [Martin Fowler, "Feature Toggles (aka Feature Flags)"](https://martinfowler.com/articles/feature-toggles.html) — the definitive taxonomy behind pattern 3.
- [React docs: Passing Data Deeply with Context](https://react.dev/learn/passing-data-deeply-with-context) — the DI mechanism behind pattern 2.
- [Plausible vs. the alternatives](https://plausible.io/vs-google-analytics) — for the privacy-first comparison [MONETIZATION.md](../MONETIZATION.md) points at.
