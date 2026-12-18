# Technical Concepts & Architecture

This document explains the technical choices behind the Digital Cookbook today, and what's intentionally deferred. For the delivery sequence of upcoming features, see [ROADMAP.md](./ROADMAP.md).

## 1. Frontend: React 18 + Vite

### What it is
A single-page React app bundled and dev-served by Vite. JSX (not TypeScript) for now. All routing is currently state-driven in [src/App.jsx](./src/App.jsx) — clicking a card swaps `selectedRecipe`, clicking "Profile" swaps `showProfile`, etc.

### Why
- **Fast iteration.** Vite's dev server starts instantly and hot-reloads sub-second. Good fit for a solo build at this stage.
- **Low ceremony.** No `getServerSideProps`, no app-router conventions, no TypeScript scaffolding to maintain while the product shape is still moving.
- **Easy to migrate later.** If image-heavy browsing or SEO becomes a priority, a Next.js migration is reasonable — see "Deferred" below.

### Trade-offs
- No SSR, no built-in image optimization, no shareable URLs (yet). Acceptable for a personal/small-social cookbook; would be limiting if the app went truly public.

> Update (Stage 20 toolchain refresh): Vite 8, which bundles with Rolldown for both the dev server and the build (it replaced Rollup and esbuild), with `@vitejs/plugin-react` 6, and Vitest 5 for the unit tests. Two things changed with it. The vendor chunks are now `build.rolldownOptions.output.codeSplitting` groups in [vite.config.js](../vite.config.js), because Rolldown dropped Rollup's object-form `manualChunks`. And the default build target is Vite's "baseline widely available" set: Chrome and Edge 111, Firefox 114, Safari 16.4 (iOS 16.4, March 2023). Older browsers may not run the bundle. Both tools need Node.js 22.12+ (or 24+).
>
> Linting moved to ESLint 10 at the same time. ESLint 10 dropped `.eslintrc`, so the rules live in a flat [eslint.config.js](../eslint.config.js), unchanged: `eslint:recommended` everywhere, and React's recommended rules, the two classic hooks rules and the react-refresh check on `src/`. Two notes. `eslint-plugin-react` 7.37.5 declares support only up to ESLint 9.7, so package.json `overrides` lets it install against ESLint 10. It runs cleanly, and its rules still fire, but replace it if a crash shows up. And `eslint-plugin-react-hooks` 7 adds the React Compiler rules (`set-state-in-effect`, `refs`, `immutability`, `purity`, …) to its preset as errors. They're off for now: they'd flag 38 places in 29 files today, and they belong with the React 19 upgrade.

## 2. Styling: Custom CSS today, Tailwind CSS in Stage 1

### Today
Hand-written CSS in [src/index.css](./src/index.css) (and an empty `App.css`). Class names like `recipe-card`, `card-overlay`, `btn-primary` are applied directly. Works fine but is slow to evolve for a layout-driven Pinterest aesthetic.

### Why Tailwind (planned)
- **Speed for layout-heavy UIs.** Masonry grids, hover overlays, responsive breakpoints, and consistent spacing are all utility one-liners.
- **Built-in design system.** Color/spacing scales remove a class of cohesion bugs.
- **No CSS file proliferation.** Tailwind is appended at build time; the source stays in JSX.

## 3. Backend / DB / Auth / Storage: Supabase

### What it is
Supabase is the entire backend: a managed PostgreSQL database, an auth service, an S3-compatible storage bucket, and a generated JS client. The app talks to it directly from the browser via [src/lib/supabaseClient.js](./src/lib/supabaseClient.js); there is no custom server.

### Why
- **No server to run.** Cuts an entire ops surface for a personal project.
- **Row-Level Security (RLS).** Supabase encourages writing security policies in SQL on the table itself. Our `supabase_migration.sql` includes RLS for every table — clients cannot read or write anything the policies don't permit, even though they're talking to the DB directly.
- **Auth + a profiles trigger.** The `on_auth_user_created` Postgres trigger auto-inserts a `profiles` row whenever someone signs up — no custom backend code required.
- **Storage for images.** Recipe cover images live in the `recipe-images` bucket with public read.

### Trade-offs
- All business logic lives in either the client or SQL functions/policies. For complex logic, this can get awkward; we'd reach for Supabase Edge Functions if needed.
- Direct DB access from the browser puts more pressure on getting RLS right. Worth periodic audits.

## 4. Data Model

See [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) and [supabase_migration.sql](./supabase_migration.sql). Key relationships:

- `auth.users` ←→ `profiles` (1:1, auto-created)
- `profiles` → `recipes` (1:many, `author_id`)
- `recipes` → `ingredients`, `steps` (1:many, ON DELETE CASCADE)
- `recipes` ↔ `profiles` via `likes` and `favorites` (many:many)
- `profiles` ↔ `profiles` via `follows` (many:many, self-relation; deferred from product scope for now)
- `recipes` ↔ `profiles` via `comments` (many:many with content)

Tables for `likes`, `favorites`, and `comments` exist in the schema but have no UI yet — those land in Stages 3–5 of the roadmap.

## 5. State & Hooks

React's built-in `useState` and `useEffect` are doing all the work today. There's no Redux, Zustand, or React Query.

- Session lives in `App.jsx` and is propagated to child components.
- Each component fetches its own data on mount.
- Forms (`CreateRecipe`, `Profile`) manage local state arrays for ingredients and steps.

As features land, we'll likely extract small custom hooks (`useFavorite`, `useLike`, `useComments`) that each wrap a single table's read/write. If data fetching becomes repetitive or stale-state bugs appear, we'll reconsider adding TanStack Query.

> Update: those hooks now exist (`useFavorites`, `useLikes`, `useComments`, `useAdmin`, `useMfa`, `useCookbooks`, …), and routing moved from state-driven dispatch to `react-router-dom` in Stage 8. The two paragraphs above describe the original scaffold; the patterns held up as the app grew.

**App-wide services through context (Stage 20 §2.1).** App still owns the session and the App-level hooks, and most pages still get what they need as props, straight from App's JSX. The recipe page is the exception. Its services (the session, admin and MFA state, likes and bookmarks, cookbooks, the shopping list, timers, reports, history) used to pass through RecipeDetailRoute, which had to name every one, and a name missing from that list arrived as `undefined` with no error: two shipped bugs. They now come from one `AppServicesProvider` around `<Routes>`, and RecipeDetail, RecipeDetailRoute and EditRecipeRoute read them with `useAppServices()` ([src/context/AppServices.js](../src/context/AppServices.js)), which throws outside the provider. App rebuilds the value on every render, deliberately unmemoized: consumers re-render when App does, as they did with props, and memoizing would first need every function in it to be stable. Move another page onto it when it's next touched. No state library is needed for this.

**Key effects on the user id, not the session object.** supabase-js hands out a new `session` object at sign-in, on every token refresh and each time the tab comes back into view (it emits `SIGNED_IN` there). An effect that depends on `session` itself re-runs on all of those, which reloaded the home grid and wiped an unsaved profile edit. Effects that care who is signed in depend on `session?.user?.id`, and App's auth listener subscribes once (it reads the latest `navigate` from a ref, since react-router hands out a new one on every pathname change). `e2e/session.spec.js` pins this.

### Client-side persistent stores (no DB)

Two features keep their state entirely in the browser via `localStorage`, never touching Postgres: the **Fridge Basket** (`useFridgeBasket`, key `cookbook.fridgeBasket`) and the **Shopping List** (`useShoppingList`, key `cookbook.shoppingList`). Both are deliberately *not* server-backed — they model device-local, out-of-app activity (what's in your kitchen; what you're about to buy at the store), require no account, and work for anonymous visitors.

They share one hook shape, worth knowing because future client-only stores should copy it:

- **Read-initial + write-through.** `useState(readInitial)` hydrates from `localStorage` on mount; a `useEffect([state])` writes the whole value back on every change. Both wrap `localStorage` access in `try/catch` so private-mode Safari (which throws on write) degrades to in-memory-only instead of crashing.
- **Functional `setState` everywhere.** Mutators use `setState(prev => …)` rather than closing over the current value — this project has been bitten by stale-closure bugs, so updates that depend on prior state never read it directly.
- **Lifted to App level.** Each hook is instantiated once in `App.jsx` and its values/mutators are passed down. That gives a single in-memory source of truth so a header count badge and the dedicated page stay in sync, and the state survives route changes.

The Shopping List adds a **merge-on-add** rule on top of that shape: `addItems()` dedupes incoming ingredients against the existing list by a normalized `name + unit` key, summing quantities when both are numeric and leaving mismatched units as separate rows (no unit-conversion table exists). Quantities are stored as raw numbers so they can be summed; fraction display (`½`, `¼`) is re-derived at render time. See [ROADMAP.md → Stage N+2a](./ROADMAP.md) for the full "Add to shopping list" data flow and the clipboard helper (`src/lib/copyText.js`) shared with Stage 18's export button.

## 6. Security Posture

- **Secrets**: `.env.local` holds the Supabase URL and anon key, and is gitignored. `credentials.env` is also gitignored. Anyone cloning the repo must supply their own.
- **RLS-first**: every table has Row Level Security enabled. Public recipes are world-readable; everything else requires `auth.uid()` to match the owner.
- **Anon key is public-by-design**: Supabase's anon key is meant to be shipped to the browser. RLS, not key secrecy, is what protects data.
- **What's not done yet**: rate limiting on writes, abuse moderation on comments, content reporting. These belong to a later stage if/when the social surface gets real traffic.

## 7. Intentionally Deferred

- **Next.js migration**: would unlock `<Image>` optimization, SSR, and SEO-friendly recipe pages. Worth doing if/when the cookbook is opened up beyond a small circle.
- **TypeScript**: not adopted yet. The cost of porting + the slowing of feature iteration outweighs the benefit at this size. Revisit once the app stabilizes.
- **Real-time updates**: Supabase channels can push likes/comments live. Out of scope until the basic flows feel solid.
- **Follows / Discovery feed**: schema is ready (`follows` table), UI is not. Roadmap Stage 7.
- **Tags / ingredient search**: planned for Stage 1 (`tags` column on `recipes`) and Stage 7 (richer search).
- **Server-side validation**: anything beyond what RLS enforces (e.g., string length limits, profanity filtering) would require Postgres CHECK constraints or Edge Functions.
