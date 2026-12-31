# Testing

Operational reference for testing the app — seeded test accounts, how to refresh them, and a visual review checklist for changes that touch the recipe grid. Companion to [ROADMAP.md](./ROADMAP.md) (scope), [COSMETICS.md](./COSMETICS.md) (visuals), and [DATABASE_DECISIONS.md](./DATABASE_DECISIONS.md) (schema rationale).

---

## Environments

The project runs on a **single Supabase backend** shared by every deployment — there is no separate test database. The test/prod boundary is enforced by convention, not by infrastructure:

- **Production** is the `main` branch on Vercel — [digital-cookbook-ruddy.vercel.app](https://digital-cookbook-ruddy.vercel.app). Real users (if any) sign in here.
- **Preview** is every other branch / PR. Vercel auto-deploys these to `digital-cookbook-*-git-*.vercel.app` URLs. Treat these as the test environment.
- **Local dev** (`npm run dev`) hits the same Supabase project as both of the above.

### The convention

> Never sign in as a real user on a non-production URL. Use the seeded test accounts (below) instead.

A bad insert or a buggy migration *can* still touch real data on Preview / local — there is only one DB. The discipline above keeps the human-error surface small. When a change is risky enough to need a true firewall, the upgrade path is a second Supabase project scoped to Preview env vars; document the migration in [DATABASE_DECISIONS.md](./DATABASE_DECISIONS.md) when that happens.

### The visual cue

[EnvBanner](../src/components/EnvBanner.jsx) renders a fixed top strip on any deployment where `VITE_ENV_LABEL` is set. It sits above the Auth overlay (z-index 60 vs 50) so the warning is visible at the moment a sign-in mistake would happen.

To wire it up in Vercel:

1. Project → **Settings** → **Environment Variables** → **Add New**
2. Name: `VITE_ENV_LABEL`, Value: `test`
3. **Environments**: check **Preview** only (leave **Production** and **Development** unchecked).
4. Save, then redeploy any open Preview to pick up the var.

Local dev is unaffected unless you add `VITE_ENV_LABEL=local` to `.env.local`.

---

## Test accounts

Four seeded accounts each exercise one of the four library-size density tiers documented in [COSMETICS.md](./COSMETICS.md) → *Browse / Recipe Grid*. Logging in as each account shows a different grid density without any code change — useful for visual regression checking when touching the grid.

| Email                       | Password       | Recipes | Visibility | Username        | Tier when logged in (incl. public set) |
|-----------------------------|----------------|---------|------------|-----------------|---|
| `test-tiny@example.com`     | see `.env.local` `TEST_PASSWORD` | 2       | private    | `tiny_tim`      | 8 visible → tier 2 (4–8 cols) |
| `test-small@example.com`    | see `.env.local` `TEST_PASSWORD` | 6       | private    | `small_sam`     | 12 visible → tier 3 (9–20 cols) |
| `test-medium@example.com`   | see `.env.local` `TEST_PASSWORD` | 14      | private    | `medium_mia`    | 20 visible → tier 3 (9–20 cols) |
| `test-large@example.com`    | see `.env.local` `TEST_PASSWORD` | 28      | private    | `large_lou`     | 34 visible → tier 4 (21+ cols) |
| `test-public@example.com`   | see `.env.local` `TEST_PASSWORD` | 6       | **public** | `public_paula`  | 6 visible (own + own, no other public) → tier 2 |
| see `.env.local` `ADMIN_EMAIL` | see `.env.local` `ADMIN_PASSWORD` | 0       | n/a        | `admin_aria`    | sees public set + admin moderation controls    |

**Anonymous (not signed in):** sees only `test-public`'s 6 public recipes → tier 2 (4–8 cols).

All seed-account credentials live in `.env.local` (gitignored). The five non-admin accounts share a single `TEST_PASSWORD`; the admin uses a separate `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The literal values were rotated in Supabase and removed from source after the admin branch's public push exposed them. Accounts 1–4 are private (`is_public = false`) so each only sees its own recipes plus whatever is public. The 5th account's recipes are public, which means:
- Anonymous visitors see 6 recipes (test-public's set).
- Logged-in test accounts see `their own count + 6` because RLS returns `is_public OR auth.uid() = author_id`.

The density tier *shifts upward* for logged-in accounts vs the original "private-only" model: tier mappings are no longer 1:1 with the account name. The tier-2/3/4 differentiation still holds across accounts, but `test-tiny` no longer demos the ≤3-recipe hero tier when logged in (use the anonymous view for that — log out and refresh).

> ⚠️ **Credentials live in `.env.local` rather than this doc.** The literals previously embedded here (`TestPass123!` / `AdminPass123!`) were leaked once the repo went public on GitHub and have since been rotated in Supabase. Never restore them to source. The same password should never be reused for any project that touches real-user data.

---

## Seeding / re-seeding

```powershell
npm run seed:test
```

Runs [scripts/seed-test-accounts.js](../scripts/seed-test-accounts.js) against the Supabase project pointed at by `.env.local`. Re-running is safe — it wipes each test account's existing recipes (scoped by `author_id`) and reinserts a fresh set. Non-test accounts are never touched.

### Pre-flight requirement

Apply migrations 008, 009, and 010 (`supabase_migration_008_admin.sql`, `supabase_migration_009_admin_visibility.sql`, `supabase_migration_010_admin_trigger_fix.sql`) before seeding.
- Without 008: the admin account is created but the `bootstrap_admin()` RPC doesn't exist yet, so the admin won't be promoted (the seed log will note this and the recovery is to apply the migration and re-run).
- Without 009: the admin can log in and moderate but won't see other users' private recipes in the grid — they have DELETE rights without SELECT visibility on private content.
- Without 010: `bootstrap_admin()` silently no-ops because the migration-008 trigger reverts its UPDATE. The seed log will say "Promoted to admin" but `SELECT is_admin FROM profiles WHERE ...` still returns false. If you applied 008 alone before 010 existed, run 010 then either re-run `npm run seed:test` or `UPDATE public.profiles SET is_admin = TRUE WHERE id = (SELECT id FROM auth.users WHERE email = 'admin@example.com')` in the SQL editor.

The script uses the regular signup flow with the anon key (no `service_role` involvement). For signup to return a session immediately, **"Confirm email" must be disabled** in Supabase Auth:

> Supabase Dashboard → **Authentication** → **Sign In / Up** → **User Signups** → **Confirm email** → **OFF** → Save changes

Re-enable it after seeding if you want real signups to require email verification again. See [DATABASE_DECISIONS.md](./DATABASE_DECISIONS.md) → *Test-account seeding* for the rationale behind this approach.

### What gets seeded

The script's 15 recipe templates each carry full **ingredients** (8–14 each, with `quantity`, `unit`, and optional `notes`) and full **steps** (5–7 each, with `instruction` text). Templates cycle for accounts with more than 15 recipes — repeats are suffixed with `(v2)`, `(v3)`, etc. so the title list stays unique. A full re-seed inserts ~570 ingredient rows and ~360 step rows across the 5 content accounts.

This enrichment was added so the Stage 10 fridge-basket filter is exercisable end-to-end against seeded data — without ingredients, the basket would match nothing regardless of what you typed. The earlier seed only populated titles + descriptions + tags.

The profile update also sets `onboarding_dismissed_at` (migration 022) so the five seed accounts skip the first-run onboarding tour — they're not the "new user" the tour greets, and a pre-dismissed flag keeps test logins tour-free. Verify the tour itself with a genuine fresh signup (see the Onboarding tour checklist). *Note: re-seeding requires migration 022 applied, or the profile update errors on the unknown column.*

### When to re-seed

- After a schema change that adds new recipe columns — to populate them with sensible defaults
- After tweaking the image-URL strategy in the script (e.g. swapping picsum.photos for real food photos)
- If a test account's data gets corrupted by manual edits
- Whenever the density-tier thresholds in [src/App.jsx](../src/App.jsx) change — re-tune `recipeCount` in the script to land each account squarely in its tier
- After editing `RECIPE_TEMPLATES` (adding/removing recipes, editing ingredient lists) — the script is the only path that gets the new shape into the DB

---

## Visual review checklist

Run through this after any change to the recipe grid, card layout, or hover behavior. Open browser tabs for each scenario:

- [ ] **Anonymous (logged out)** — verify the home grid shows test-public's 6 recipes; header shows "Sign In" button (not Profile/Logout); "+ New Recipe" button is hidden; clicking a card opens the detail view without Edit/Delete buttons
- [ ] **Anonymous → Sign In flow** — click "Sign In", click "← Back to recipes" to dismiss; click Sign In again, log in successfully, header switches to Bookmarks/Profile/Logout, "+ New Recipe" appears
- [ ] **test-tiny** — 8 visible recipes (own 2 + public 6), tier 2 (3 cols)
- [ ] **test-small** — 12 visible, tier 3 (4 cols)
- [ ] **test-medium** — 20 visible, tier 3 (still 4 cols, at the upper bound)
- [ ] **test-large** — 34 visible, tier 4 (5-col floor)
- [ ] **test-public** — 6 visible (own only — test-public's public recipes overlap with its own count)
- [ ] **Hover behavior** — image scales, description fades in *above* the title, tag chips animate between, card shadow deepens, like pill fades in top-left and bookmark top-right (never stacked in one corner)
- [ ] **Keyboard reveal** — Tab onto a card → like pill + bookmark appear; Tab again lands on each with a visible button
- [ ] **Search stability** — filters the grid without changing card size
- [ ] **Mobile (≤ 640px viewport)** — every tier collapses to 1–2 columns; cards stay legible; titles don't overflow; like pill + bookmark visible at rest in opposite top corners (touch has no hover to reveal them)
- [ ] **Mobile swipe-back (Stage 9)** — on a real phone (touch events don't fire from desktop trackpads), thumb-swipe right from any recipe detail page returns to the home grid; vertical scroll within the recipe still works; pinch-zoom doesn't trigger a navigation
- [ ] **Mobile swipe-resume (Stage 9)** — after swiping back to the home grid, thumb-swipe left → re-opens the recipe you just left; in a fresh tab (no `lastViewedRecipeId`), the same left-swipe does nothing and the page doesn't visibly slide
- [ ] **Tag search is swipe-inert** — with a recipe to resume (open one, go back to the grid), on a phone: flick the tag chip strip left and right, then swipe sideways across the search box. The strip scrolls, but the page never slides and no recipe opens. Tap `+N more` and repeat on the expanded chips. Then swipe left starting on the page title → the recipe still reopens. Chrome on Android: overscrolling either end of the strip shows no back/forward arrow

## Bookmarks checklist

- [ ] **Bookmark icon on every card** (top-right corner of image, outline state initially) — on desktop it appears on card hover, and stays visible at rest once saved
- [ ] **Click bookmark, icon flips to filled (indigo) immediately** — no spinner, no delay (optimistic UI)
- [ ] **Bookmark click does NOT open the detail view** (e.stopPropagation working)
- [ ] **Reload page, bookmark state persists** (proves the Supabase write succeeded)
- [ ] **Click bookmark on RecipeDetail page** (larger variant top-right) — same behavior
- [ ] **"Bookmarks" header button → My Bookmarks view** lists saved recipes, sorted most-recent first
- [ ] **Unbookmark from My Bookmarks view → card disappears immediately** (filter against isFavorited)
- [ ] **Empty bookmarks state** — log in as a fresh account, navigate to Bookmarks → "No bookmarks yet" empty state
- [ ] **Anonymous bookmark click → Auth view opens** instead of toggling
- [ ] **Anonymous click "← Back to recipes" returns to grid** with anonymous header unchanged
- [ ] **Bookmark state syncs across views** — bookmark from home grid, navigate to Profile (My Recipes), the same recipe's icon there is filled too

## Likes checklist

- [ ] **Like pill top-left of every card** — heart icon, outline state initially (rose-filled if you've already liked it from a prior session); on desktop it appears on card hover, and stays visible at rest once you've liked it
- [ ] **Count rendered only when > 0** — a recipe with zero likes shows just the heart, no `0`
- [ ] **Click heart, fill flips to rose-500 immediately + count increments** — no spinner (optimistic UI)
- [ ] **Click again, fill reverts to outline + count decrements** — toggle off works the same way
- [ ] **Like click does NOT open the detail view** (e.stopPropagation working)
- [ ] **Reload page, like state persists** — proves the Supabase write succeeded
- [ ] **Like button on RecipeDetail page** (larger variant top-right, alongside bookmark) — same behavior, same persistence
- [ ] **Counts are public** — log in as account A, like a recipe; log out → the anonymous view of that recipe shows the incremented count
- [ ] **Anonymous like click → Auth view opens** (heart visible, but tap prompts sign-in)
- [ ] **Like state per-user** — A likes a recipe; B logs in, the heart shows outline for B (the count is shared but the fill state is per-user)
- [ ] **Counts and bookmarks are independent** — liking does NOT bookmark, and vice versa; both can be active simultaneously

### useLikes split (Stage 20 §1.2)

> The full-table likes fetch is gone; counts are now seeded from `recipes_with_counts` rows and own-likes come from a `user_id`-scoped query. These checks catch the ways that split could regress. No migration needed — the view has shipped since Stage 13.

- [ ] **Counts show on every surface, not just the home grid** — like counts are correct on RecipeDetail, Author profile (`/profile/:id`), Following directory, a Cookbook's recipes, My Bookmarks, and your own Profile "My Recipes". A recipe with likes must NOT show 0 on any of these.
- [ ] **Deep-linked recipe shows its count** — paste `/recipe/<uuid>` into a fresh tab (recipe not yet loaded in the grid); the count is correct (proves the deep-link fetch reads the view, not the base table).
- [ ] **Anonymous browse still shows counts** — incognito window: counts render on cards and RecipeDetail, hearts are outline. In the Network tab there should be **no** `likes` request at all on load (own-likes query is skipped when signed out; counts ride on the recipe/view rows).
- [ ] **Optimistic toggle survives reload** — like a recipe (count ticks up instantly), hard-reload; the filled heart + incremented count persist (own-likes query rehydrates the fill, the view rehydrates the count).
- [ ] **Admin "Reset likes" drops the count to 0 live** — as admin, reset a recipe's likes on RecipeDetail; the count clears without a manual reload (the hook's `refetch` re-syncs own-likes + re-seeds counts for loaded recipes).

## Sort metrics checklist

> Verifies the Stage 13 v2 custom sort picker. Requires migration 014 applied in Supabase (`supabase_migration_014_recipe_like_counts_view.sql` — run via Dashboard → SQL Editor). Use `test-large@example.com` (34 recipes, varied like counts) for the most meaningful ordering signal.

- [ ] **Sort trigger visible** in the action row between the search input and "+ New Recipe" button — pill labelled "Sort" at all times (label never changes to reflect active state)
- [ ] **Opens dropdown** on click — two rows: Date (clock icon) and Likes (heart icon); dropdown is 220px wide, rounded, paper background
- [ ] **Closes on outside click** — click anywhere outside the dropdown card → closes; trigger retains focus
- [ ] **Closes on Escape** — with dropdown open, press Escape → closes
- [ ] **Does NOT close on toggle click** — click the Date or Likes switch; dropdown stays open (this is intentional — user is expected to configure multiple metrics before dismissing)
- [ ] **Date toggle on/off** — switch flips to rust-filled on; grid re-fetches sorted by `created_at`; switch reverts to muted off; grid returns to default order
- [ ] **Likes toggle on/off** — switch on → grid re-fetches from `recipes_with_counts` ordered by `like_count DESC`; recipes with more likes appear first; switch off → returns to default
- [ ] **Direction chevron — Date** — click chevron next to Date row (while Date is on); chevron rotates 180°; grid re-fetches with `created_at ASC` (oldest first)
- [ ] **Direction chevron — Likes** — same: flips between most-liked and least-liked
- [ ] **Both on — compound sort** — enable both Date and Likes; grid sorts by `like_count` (primary) then `created_at` (tiebreaker); recipes with the same like count appear in date order within that group
- [ ] **Both off** — disable both switches; grid falls back to implicit `created_at DESC` (newest first) — grid is never nondeterministic
- [ ] **Pagination resets on sort change** — with infinity-scroll loaded to page 2, toggle a metric; page resets to 0 (no duplicate/missing cards from the mixed-sort window)
- [ ] **Anonymous sort** — log out; Sort trigger is visible and functional; grid re-fetches (only public recipes are returned — RLS still applies through the view)
- [ ] **`recipes_with_counts` — like counts accurate** — like a recipe as one account; sign out and back in as another; sort by Most liked; the liked recipe appears above recipes with 0 likes

## Toasts checklist

> Verifies the Stage 6 toast migration. Each item exercises a path that used to fire a native `alert(...)` browser modal and should now surface as a top-center toast.

**Auth flow ([Auth.jsx](../src/components/Auth.jsx)):**
- [ ] **Signup success** — sign up with a fresh email → green-checkmark toast: "Check your email for the confirmation link!" (requires "Confirm email" ON in Supabase Auth, otherwise the session is created immediately and the toast is skipped — that's expected)
- [ ] **Forgot password** — click "Forgot Password", enter an email, Send → green toast: "Password reset link sent to your email!" + view switches back to Login
- [ ] **Auth error** — try logging in with a wrong password → red toast with the Supabase error message (e.g. "Invalid login credentials"), 5-second duration

**Recipe CRUD ([CreateRecipe.jsx](../src/components/CreateRecipe.jsx), [RecipeDetail.jsx](../src/components/RecipeDetail.jsx)):**
- [ ] **Create recipe** — fill the form, Save → green toast: "Recipe created successfully!" + redirect back to grid
- [ ] **Edit recipe** — open an existing recipe, Edit, change something, Save → green toast: "Recipe updated successfully!"
- [ ] **Save error** — Supabase write failure (rare; can simulate by temporarily killing network) → red toast with the error
- [ ] **Delete recipe failure** — author tries to delete and hits an RLS or network error → red toast: "Error deleting recipe: ..." (the native `window.confirm` dialog beforehand still fires — that's intentional, blocking destructive actions belongs to a future modal-confirm component)

**Profile ([Profile.jsx](../src/components/Profile.jsx)):**
- [ ] **Profile load error** — rare; if Supabase is down on first profile fetch → red toast
- [ ] **Profile update success** — change Bio, Save → green toast: "Profile updated!"
- [ ] **Profile update error** — RLS violation or network failure → red toast with error
- [ ] **Password update success** — change password → green toast: "Password updated successfully!" + password input clears
- [ ] **Password update error** — invalid password (too short) → red toast

**General toast behavior:**
- [ ] **Position** — toasts appear top-center, above all content (including the recipe-detail page, the Auth overlay slide-in, and modal-ish forms)
- [ ] **Stacking** — fire multiple actions in quick succession; toasts stack vertically and dismiss in order
- [ ] **Duration** — success toasts auto-dismiss after ~3.5s; error toasts stay ~5s
- [ ] **Dismissible** — clicking anywhere on a toast dismisses it immediately (enabled via a custom-render wrapper in [main.jsx](../src/main.jsx) — `react-hot-toast` does NOT ship click-to-dismiss by default; the wrapper around `<ToastBar>` adds the affordance)
- [ ] **Hover-pause** — hover over a toast mid-display; its auto-dismiss timer freezes until you mouse off. This is `react-hot-toast`'s default behavior and explains why an error toast you're inspecting may appear to outlast its 5s duration (the timer is paused while your cursor is over it).
- [ ] **No `alert()` regressions** — perform every action above with the browser devtools console open; expect zero `alert is not defined`-style errors and zero native modal dialogs (apart from `window.confirm("Are you sure you want to delete this recipe?")` which is intentionally kept)
- [ ] **Screen reader hookup** — success toasts get `role="status"`, error toasts get `role="alert"` (react-hot-toast does this automatically); verify with browser devtools accessibility tree if curious
## Comments checklist

> Requires migration 005 applied in the Supabase project (`supabase_migration_005_comments.sql` — tightens the INSERT policy and adds the covering index). Run it via the Supabase Dashboard SQL editor before testing.

- [ ] **Comments section visible at the bottom of every RecipeDetail page** — below the steps, heading "Comments" with `(N)` count when comments exist
- [ ] **Empty state shows on a fresh recipe** — `"Be the first to comment."` italic gray
- [ ] **Signed-in: Add-comment form is visible** — textarea + "Post Comment" button; button disabled when draft is empty or whitespace-only
- [ ] **Anonymous: form is replaced by Sign-in CTA** — `"Sign in to join the conversation."` panel with a Sign In button → opens the Auth overlay
- [ ] **Post a comment** — appears immediately at the top of the list (optimistic UI), draft clears, no page reload
- [ ] **Comment shows author username + relative timestamp** — `"tiny_tim · just now"`, then `"5s ago"`, `"2m ago"`, etc. as time passes
- [ ] **Avatar fallback to initials** — seeded accounts have no `avatar_url`; show colored chip with first two letters of username uppercased (e.g. `TI` for `tiny_tim`)
- [ ] **Reload page, comments persist + order is newest-first** — proves the insert succeeded and the order-by is correct
- [ ] **Delete-own comment** — own comments show a small red "Delete" link below the content; click → confirm → removed immediately (optimistic); reload confirms persistence
- [ ] **Delete control hidden on other users' comments** — log in as account A, view a recipe with comments from account B; B's comments have no Delete control
- [ ] **Comments visible to anonymous viewers** — log out, open a recipe with comments; the list renders (counts and content are public), only the form is replaced by the CTA
- [ ] **Optimistic-add survives network success** — the temp-id row is replaced by the real server row carrying the joined `profiles` data (username + avatar render without a second fetch)
- [ ] **Multi-line content preserves newlines** — paste a comment with embedded `\n`; rendered with `whitespace-pre-wrap` so line breaks survive
- [ ] **Long words / URLs don't overflow the column** — `break-words` keeps a 200-character no-spaces string from blowing out the layout

## Comment likes checklist

> Verifies Stage 15 item 4 — small heart pill on each comment row. Requires migration 019 applied (`supabase_migration_019_comment_likes.sql` — creates the `comment_likes` join table + RLS). The seed script doesn't seed comments, so post a few from at least two test accounts before walking this checklist.

- [ ] **Heart pill renders on every comment row** — inline below the content next to Delete / Report; small outline heart, no count when 0 likes
- [ ] **Signed-in click toggles the heart filled rose + count appears** — first click goes to `1`; click again returns to outline with no count
- [ ] **Anonymous click opens the Auth overlay** — log out, click any heart; same `onRequireAuth` path the comment form uses, no row mutation
- [ ] **Optimistic-then-rollback on failure** — disable Wi-Fi briefly, click a heart; the fill + count flip immediately, then revert when the network insert errors out (check console for the logged error)
- [ ] **Sort floats liked comments to the top** — on a thread with mixed liked / unliked comments, all liked rows appear above all zero-tier rows; within each tier, newest-first holds
- [ ] **Ties break on `created_at DESC`** — two comments both at 1 like sort newest-first; flip the like on the older one to make it 2 and watch it move above
- [ ] **Counts persist across reload** — like a few comments, refresh the page; counts and filled state survive
- [ ] **Public counts visible to anonymous viewers** — log out, open the same recipe; counts and rose-filled hearts on others' likes remain visible (the rose fill is from `userLikedComment` which is false anonymously — so anon viewers see outline hearts with counts, not filled)
- [ ] **Admin-delete cascades** — admin deletes a comment that has likes; reload; the comment is gone and the FK cascade cleaned its `comment_likes` rows (verify by re-creating a comment and checking no stale rows pollute new counts)
- [ ] **Self-like rejected by RLS** — open browser devtools, attempt `supabase.from('comment_likes').insert({ comment_id: '<some-id>', user_id: '<other-user-uuid>' })`; insert returns 401/403 (the `WITH CHECK (auth.uid() = user_id)` policy denies)

## Comment result photos checklist

> Verifies Stage 15 item 3 — commenters can attach one "here's how mine turned out" photo to their comment. Requires migration 020 applied (`supabase_migration_020_comment_photos.sql` — adds nullable `photo_path TEXT` on `comments`) AND the `comment-photos` Storage bucket created in the dashboard (public, 5 MB cap, `image/jpeg|png|webp`, INSERT/UPDATE/DELETE gated on `bucket_id='comment-photos' AND auth.role()='authenticated'`).

**Compose:**
- [ ] **"Add photo" button visible** below the textarea, inline with "Post Comment"; clicking it opens the OS file picker (mobile sheet shows both Camera + Photo Library)
- [ ] **Pick a JPG/PNG/WebP** under 5 MB → preview thumb (w-32 h-32) appears below the textarea with an × remove button; button label flips from "Add photo" to "Replace photo"
- [ ] **× clears the preview** — back to "Add photo", thumbnail gone, blob URL revoked (check devtools Network → no leaked object URL)
- [ ] **Non-image rejection** — try to pick a `.pdf` via devtools (override `accept`); toast "Please pick an image file." appears, no preview
- [ ] **Over-5 MB rejection** — pick a large image; toast "Photo must be under 5 MB." appears, no preview
- [ ] **Submit with text + photo** — button label transitions `Post Comment → Uploading… → Posting…`; on success, textarea + photo state clear and the new comment appears at the top of the list with the photo

**Display:**
- [ ] **Thumbnail renders below the comment text** (w-40 h-40, rounded, paper-shade border) — above the Like / Delete / Report action row
- [ ] **Tap the thumbnail opens the lightbox** with `aria-label="Comment photo"`; ✕ button, backdrop click, and Escape all close
- [ ] **Reload page, photo persists** — proves the path is stored in `comments.photo_path` and the public URL is stable
- [ ] **Anonymous viewer sees the thumbnail + lightbox** — log out, open the recipe; the photo is visible (public-read bucket), tap-to-expand works, no Sign-in CTA on the thumbnail itself

**Cross-recipe + state:**
- [ ] **Two comments on the same recipe, one with photo one without** — text-only renders without the photo region (no empty box), photo comment renders with thumb; rhythm stays consistent
- [ ] **Delete own comment with photo** — comment vanishes immediately (optimistic), reload confirms the row is gone; the storage object is left behind (orphan-accepted posture per DATABASE_DECISIONS) — verify via Supabase Dashboard → Storage → comment-photos that the object still exists under `<recipe_id>/`
- [ ] **Admin delete-with-photo** — log in as admin, delete someone else's comment with a photo; row removed; storage object orphaned (same posture)

**Failure modes:**
- [ ] **Insert error after upload succeeds → storage cleanup** — open devtools, intercept the comment INSERT request and force a 500; the upload should have succeeded but the comment row should not exist on reload, AND the storage object should be auto-removed (`storage.remove([path])` ran). This proves the rollback path works.
- [ ] **Upload error → no row created** — break the bucket name temporarily (e.g. rename the bucket); submit a comment with photo; toast surfaces the error, no comment row appears, draft + photo preview preserved so the user can retry

**Mobile (phone width):**
- [ ] **Compose form fits at 375px** — "Add photo" and "Post Comment" wrap to a single row with comfortable spacing; tap targets ≥44px
- [ ] **Thumbnail renders below text without overflow** — w-40 h-40 fits within the comment's content column
- [ ] **Lightbox fills the viewport** with the photo `object-contain`'d, ✕ button stays reachable in the top-right

## Admin moderation checklist

> Requires migration 008 applied (`supabase_migration_008_admin.sql`) and the seed admin account promoted via `bootstrap_admin()` (handled by `npm run seed:test`).

**Setup:**
- [ ] **Log in as the admin account** (email + password from `.env.local`'s `ADMIN_EMAIL` / `ADMIN_PASSWORD`) — header shows the same Profile dropdown as any user (no admin badge in this iteration; the controls themselves are the signal)
- [ ] **Home grid shows every recipe across every account, including other users' private recipes** — proves migration 009 is applied. The private-recipe badge (lock icon) appears on each non-public card. If the grid only shows `test-public`'s 6 recipes, migration 009 hasn't been applied.
- [ ] **Open any other user's recipe (e.g. one of `test-medium`'s)** — RecipeDetail now shows a dashed-border "Admin moderation" panel below the (hidden, since you're not the author) Edit/Delete row

**Admin-only controls visible:**
- [ ] **Delete recipe** — moderation-orange button, only on recipes you don't own
- [ ] **Reset likes** — paper-shade button, always visible to admins (even on your own recipes — admins may want to reset their own counts)
- [ ] **Reset bookmarks** — same treatment, always visible
- [ ] **Delete author** — moderation-orange button, only on recipes you don't own

**Action: Delete any recipe**
- [ ] Confirm dialog quotes the recipe title; click OK → toast "Recipe deleted" + you're returned to the grid; the recipe is gone for everyone (verify by signing in as another account and confirming it no longer appears)
- [ ] Cancel the confirm → no change

**Action: Delete any comment**
- [ ] On a recipe with comments from other users, each non-own comment now shows a "Delete (admin)" link (own comments still say plain "Delete")
- [ ] Click an admin-delete link → confirm dialog → comment disappears immediately; reload to confirm persistence
- [ ] Log in as the original commenter → their comment is gone

**Action: Reset likes**
- [ ] Pick a recipe that has likes (give some via other test accounts first if needed)
- [ ] Click Reset likes → confirm → toast "Likes reset"; the heart pill on the detail page drops to 0 and goes outline
- [ ] Navigate back to the home grid → the same recipe's card pill also shows 0
- [ ] Log in as a previous liker → the heart is outline for them too (their like row was actually deleted)

**Action: Reset bookmarks**
- [ ] Pick a recipe that's bookmarked by other test accounts
- [ ] Click Reset bookmarks → confirm → toast "Bookmarks reset"
- [ ] Log in as a previous bookmarker → "My Bookmarks" no longer contains that recipe

**Action: Delete any user**
- [ ] On a non-admin author's recipe, click Delete author → confirm dialog
- [ ] Toast "User deleted"; you're returned to the grid; ALL of their recipes are gone (cascade) and any of their comments on other recipes are also gone
- [ ] Attempt to log in as the deleted user with their old password → "Invalid login credentials" (the `auth.users` row is gone)

**Self-protection guards:**
- [ ] **Admin cannot delete their own author row** via the Delete author button — the button is hidden on your own recipes, and the RPC raises an exception if called with `target_id = auth.uid()` anyway
- [ ] **Non-admin cannot self-promote** — log in as `test-tiny`, run `await supabase.from('profiles').update({ is_admin: true }).eq('id', userId)` in the devtools console → the UPDATE returns success but the value silently reverts (the BEFORE-UPDATE trigger). Reload and confirm `is_admin` is still false.
- [ ] **Non-admin cannot delete others' content** — log in as `test-tiny`, attempt `await supabase.from('recipes').delete().eq('id', '<other-author-recipe-id>')` → success-but-zero-rows-affected (RLS filters the WHERE clause; the row doesn't match for them).
- [ ] **Non-admin cannot call `admin_delete_user`** — `await supabase.rpc('admin_delete_user', { target_id: '...' })` → returns an error from the RAISE EXCEPTION

## Report handling checklist

> Verifies the Stage 16 item 1 reports surface. Requires migration 017 applied (`supabase_migration_017_reports.sql`) and the admin account already enrolled in MFA (from Stage 16 item 2). Seed script does not yet seed reports — exercise the flow live.

**Reporter side (any non-admin test account, e.g. `test-medium`):**
- [ ] **Recipe-level Report** — open any recipe the test user does NOT author; an icon-flag "Report" button appears in the action cluster alongside Share / Book / PDF. Hidden on your own recipes.
- [ ] **Comment-level Report** — on a recipe with at least one comment from another user, each non-own comment row shows a "Report" text link next to the username/timestamp area. Hidden on your own comments.
- [ ] **Author-level Report** — navigate to `/profile/<other-user-id>`; a paper-shade "Report" pill appears below the Follow / Unfollow / Notify cluster. Hidden when viewing your own profile (the route redirects to `/profile` first anyway).
- [ ] **Anonymous click → Auth overlay** — sign out, click any Report affordance; the Auth slide-in opens instead of the report dialog.
- [ ] **Dialog UX** — clicking Report opens a centred dialog with the reason textarea focused, a character counter (1000 ceiling), and a disabled Submit until non-whitespace text is entered. Escape, × close, backdrop click, and Cancel all dismiss without submitting and restore focus to the trigger.
- [ ] **Successful submission** — submit with a reason → toast "Reported — thanks for flagging this {comment/recipe/author}"; dialog closes.
- [ ] **Spam cap** — file 10 open reports back-to-back; the 11th attempt surfaces toast "You have 10 open reports. Wait for admin review before filing more." and the row is rejected by the BEFORE INSERT trigger. (Easier: have an admin Dismiss 5 of them first, then file 5 more — confirms the cap is on `status = 'open'` only, not lifetime.)
- [ ] **Reporter own-view** — `await supabase.from('reports').select('*')` in the devtools console returns only the rows the test user filed. Other users' reports are invisible.

**Admin side (`admin@example.com`):**
- [ ] **Profile dropdown** — header → Profile → dropdown now shows a rose-dark "Reports" entry between Bookmarks and Log out. Non-admin accounts do NOT see this entry.
- [ ] **Route access** — click "Reports" or visit `/admin/reports` directly. Anonymous → bounces to `/`. Non-admin signed-in → bounces to `/`. Admin without MFA enrolled → "Enable two-factor authentication…" message linking to Profile Security tab. Admin enrolled at AAL1 → inline MFA challenge form. Admin at AAL2 → full reports list.
- [ ] **Deep-link reload** — paste `/admin/reports` into a fresh tab, press Enter; "Checking access…" shows briefly while session + admin flag resolve, then the gate or the list renders. Does NOT bounce to `/` before the auth state restores.
- [ ] **Status filter chips** — Open / Reviewing / Resolved / Dismissed / All. Default is Open. Active chip is rust-filled.
- [ ] **Row content** — each report shows: target-type chip (Comment / Recipe / Author), status badge (color-coded), relative time, reason text, "Filed by {reporter}" with a profile link, and a target summary. Comment targets show a 240-char excerpt + link to the parent recipe. Recipe targets show title + "Private" badge if applicable. Author targets show display name + link.
- [ ] **Target-deleted state** — delete the target of an open report (e.g. as that recipe's author), reload `/admin/reports`; the row now reads "Target no longer exists (deleted)." in italic instead of a clickable link.
- [ ] **Optimistic status flip** — click Mark reviewing / Resolve / Dismiss; badge changes instantly + toast "Marked {status}". If the current filter no longer matches, the row drops out of the list. Switch filter chips to find it.
- [ ] **Reopen** — on a resolved or dismissed row, a "Reopen" button appears and flips status back to `open`. The auto-stamp trigger clears `resolved_at` / `resolved_by` in this transition.
- [ ] **Resolution audit trail** — after resolving a report, `await supabase.from('reports').select('id, status, resolved_at, resolved_by').eq('id', '<id>')` in the devtools console returns the admin's UUID in `resolved_by` and a non-null `resolved_at`. Without manual stamping; the BEFORE UPDATE trigger handled it.

**RLS axes (one-off SQL Editor checks if you want belt-and-suspenders):**
- [ ] **Anonymous SELECT** — sign out, `await supabase.from('reports').select('*')` returns `[]` (RLS denies, not an error).
- [ ] **Anonymous INSERT** — same session, `await supabase.from('reports').insert({...})` returns an RLS error.
- [ ] **Non-admin INSERT spoofing** — signed in as `test-tiny`, attempt `await supabase.from('reports').insert({ reporter_id: '<other-uuid>', ... })` → RLS error (the INSERT policy requires `auth.uid() = reporter_id`).
- [ ] **Non-admin UPDATE attempt** — `await supabase.from('reports').update({ status: 'resolved' }).eq('id', '<your-own-report-id>')` → zero rows affected (no UPDATE policy for reporters).

## Servings multiplier checklist

> Verifies the Stage 7 servings stepper on RecipeDetail. Local-state-only — no migration required.

- [ ] **Stepper visible** on every RecipeDetail page next to the "Servings:" label
- [ ] **Bounds: minimum** — click `−` until `targetServings = 1`; button becomes disabled (40% opacity, not-allowed cursor) and further clicks do nothing
- [ ] **Bounds: maximum** — click `+` until `targetServings = 99`; button disables the same way
- [ ] **Quantities scale live** — pick a recipe with `0.5 cup` or `0.25 tsp` ingredients and bump servings; quantities update on each click without page reload
- [ ] **Fractions render** — at multiplier values that produce `.25 / .5 / .75 / .33 / .67`, the ingredient line shows `¼ ½ ¾ ⅓ ⅔` (e.g. `0.5 cup` × 1.5 = `¾ cup`)
- [ ] **Whole + fraction** — `1 cup` × 1.5 renders as `1 ½ cup`, not `1.5 cup`
- [ ] **Reset link** — appears as soon as `targetServings ≠ baseServings`; disappears when you return to baseline; clicking it restores `baseServings`
- [ ] **No persistence** — navigate away and back; servings resets to the recipe's original value. Refresh the page; same result. (The author's recipe contract is preserved.)
- [ ] **Anonymous users** — stepper works for signed-out viewers too (no auth gate on a client-side cooking aid)

---

## Fridge basket checklist

> Verifies the Stage 10 fridge basket — modal shell, cumulative ingredient list, and the token-match filter against recipe ingredients. localStorage-backed (no schema needed; migration 011 is a forward-compat hook only).

- [ ] **Trigger button visible** at the right of the tag chip row on the home view (paper-shade pill with fridge icon + "Fridge" label); count badge appears in the top-right corner once the basket has items
- [ ] **Trigger button always present** even when no tag chips exist (e.g. fresh anonymous view of a tagless library)
- [ ] **Open modal** — click trigger → modal opens, focus lands in the ingredient input, body scroll locks
- [ ] **Add ingredient** — type `garlic` + Enter (or Add button) → chip appears, preview line updates to `N of M loaded recipes match.`, badge on the trigger increments
- [ ] **Normalize on add** — type `  TOMATO  ` → chip stored as `tomato`; verify via the chip text or `localStorage.getItem('cookbook.fridgeBasket')`
- [ ] **Dedupe** — add `eggs` twice → only one chip; basket size stays the same
- [ ] **Empty-after-trim rejected** — submit `   ` (whitespace only) → no chip added, input retains its value
- [ ] **Remove via ×** — click the × on a chip → chip disappears, preview + badge update
- [ ] **Clear all** — adds wipe all chips; button disabled when basket is empty
- [ ] **Egg ≠ eggplant** — add `egg` (singular) → does NOT match a recipe that only has `eggplant` (word-boundary tokenization, not substring). Easiest way to verify: edit a test recipe to have only "1 eggplant" as an ingredient, basket `egg` excludes it.
- [ ] **Multi-word ingredient** — `olive oil` matches `extra-virgin olive oil`; does NOT match a recipe with only `kalamata olives` (the token `oil` is missing)
- [ ] **AND with tag filter** — add a basket ingredient + click a tag chip → grid shows recipes that pass BOTH filters; empty state copy mentions the fridge
- [ ] **Empty-state copy** — non-matching basket on a non-empty library → "Nothing in your fridge matches." with an "Open fridge" button
- [ ] **CTA label** — empty basket: `Done`; basket with N matches: `Show N recipe(s)` (singular/plural); basket with zero matches: `Back to recipes`
- [ ] **CTA closes modal, no filter mutation** — pressing the CTA just closes; the filter applies regardless of how the modal exits (CTA, ×, Escape, backdrop click)
- [ ] **Escape closes** — pressing Escape closes the modal and restores focus to the trigger button
- [ ] **Backdrop closes** — clicking outside the dialog card closes the modal
- [ ] **Persistence across reload** — add ingredients, refresh the page → basket survives (localStorage)
- [ ] **Persistence across routes** — add ingredients, navigate into a recipe detail and back → basket still present, badge still showing
- [ ] **Anonymous works** — log out, basket interactions still function (no auth gate; client-side only)
- [ ] **Loading-more sentinel hidden when basket active** — with basket items, scroll to bottom → no "Loading more recipes…" appears even if `hasMore` is true (matches the search-filter behavior)
- [ ] **Mobile (≤ 640px)** — modal is full-screen height; tap targets ≥ 44px; chip removers are reachable with a thumb

---

## Shopping list checklist

> Verifies Stage N+2a — the cumulative `/shopping-list` page, the "Add to shopping list" button on RecipeDetail, and the localStorage store (`cookbook.shoppingList`). Client-only, no schema, no auth. Sits next to Stage 18's clipboard "Copy shopping list" button (different destination, same unchecked source).

- [ ] **"List" trigger visible** — home action row, right of the tag chips, next to "Fridge" (cart icon + "List"); rust count badge appears once the list has items, updates live as recipes are added
- [ ] **"Add to shopping list" present** — open any recipe with ingredients → button sits next to "Copy shopping list" in the Ingredients footer; both hidden while ingredients load and on a zero-ingredient recipe
- [ ] **Add all (fresh session)** — nothing checked → click Add → toast "Added N ingredients to your shopping list"; badge shows N
- [ ] **Unchecked filter** — tick an ingredient (e.g. "I already have salt") → Add → that item is excluded; toast count drops by one
- [ ] **Servings scaling carries** — bump servings (e.g. ×2) before Add → stored quantities are the scaled values (verify on the page or `localStorage.getItem('cookbook.shoppingList')`)
- [ ] **Notes carry** — an ingredient with a Stage 7 note shows the note as an italic sub-line on the list page and in parentheses in the clipboard copy
- [ ] **Dedupe by name + unit** — send a second recipe sharing an ingredient (same unit) → quantities sum (e.g. ¼ cup + ¼ cup → ½ cup), one row; different units stay as separate rows
- [ ] **Fraction display** — summed/scaled decimals render as ½ ¼ ¾ ⅓ ⅔ where applicable
- [ ] **Check off on the page** — tick a row → `line-through`, muted; session-scoped (not persisted — refresh clears the ticks but keeps the items)
- [ ] **Copy to clipboard** — produces a header line + `- qty unit name (notes)` rows; success toast with item count
- [ ] **Print** — Ctrl+P / Print button → chrome hidden, item checkboxes DO print as empty boxes (intentional, unlike the recipe kitchen-card)
- [ ] **Remove via ✕** — removes a single row; badge updates
- [ ] **Clear all** — confirm dialog → empties the list, shows the ✦ empty state, "Shopping list cleared" toast
- [ ] **Empty state** — no items → ✦ + "Your shopping list is empty." + italic-rose prompt to add from a recipe
- [ ] **Persistence across reload + routes** — add items, refresh / navigate away and back → list survives (localStorage)
- [ ] **Anonymous works** — logged out, the whole flow functions (no auth gate)
- [ ] **Deep link** — paste `/shopping-list` into a fresh tab → page resolves (SPA rewrite), shows persisted items
- [ ] **Mobile (≤ 640px)** — header + Share/Clear row fit; long item names wrap; full-row tap targets

**N+2c provenance — data model (PR #63) behaviors testable now (no new UI yet):**
- [ ] **Re-send replaces, not stacks** — send a recipe to the list, reopen the same recipe, send again → the shared quantities stay the same (no doubling). *(N+2a summed re-sends; N+2c replaces a recipe's prior contribution.)*
- [ ] **Provenance recorded** — after adding, `localStorage.getItem('cookbook.shoppingList')` shows each item carrying a `sources` array with the contributing `recipeId` / `recipeTitle`
- [ ] **Legacy list migrates** — put an old-shape value (item objects with no `sources`) into `cookbook.shoppingList`, reload → list still renders with quantities preserved, each row gains one synthesised source (`recipeId: null`), no console error

**N+2c provenance — chip bar (PR #64):**
- [ ] **Chip per recipe** — /shopping-list shows a "Recipes in this list" row with one chip per contributing recipe: title + a count badge of how many rows it feeds; chips ordered by when the recipe was first added
- [ ] **Hover / focus preview** — hovering (or keyboard-focusing) a chip tints its rows with a rust left-stripe + tan band; moving away clears it
- [ ] **Tap-to-pin** — clicking/tapping a chip pins the highlight (persists after the pointer leaves); clicking it again unpins; clicking a different chip switches the pin
- [ ] **Overlap** — an ingredient shared by two recipes (e.g. coconut milk) highlights under *either* recipe's chip; non-contributing rows stay plain
- [ ] **Mobile (≤ 640px)** — chips wrap to fit, highlight bands fit, tap pins (no hover needed)

**N+2c provenance — delete + undo (PR #66):**
- [ ] **Per-recipe delete** — a chip's `✕` removes that recipe optimistically (no dialog): rows it solely owns disappear, shared rows stay and drop by its share (e.g. coconut milk 3→2 cups), its chip vanishes
- [ ] **Overlap-aware undo toast** — the toast names the split, e.g. "Removed Coconut Rice — 1 item removed, 1 shared item reduced", with an **Undo** that fully restores (shared quantity back up, chip back)
- [ ] **Per-item delete toast** — a row's `✕` shows "Removed {item}" with an Undo action
- [ ] **Recently removed tray** — a collapsed "Recently removed (N)" appears; expanding shows each removal (item line, or "Recipe · N items") with a timestamp, a `↩` restore, and a `✕` dismiss
- [ ] **Restore is lossless** — `↩` on a recipe entry re-raises shared quantities and re-creates sole rows; on an item entry re-folds it source-aware
- [ ] **Persistence + cap** — the tray survives reload (`localStorage` key `cookbook.shoppingList.removed`), is capped at the last 10, and **Clear all** empties it
- [ ] **Re-send prunes** — delete a recipe, then re-send it from its page → the stale tray entry auto-drops (no double-restore)
- [ ] **Mobile (≤ 640px)** — chip `✕`, toast Undo, and tray restore/dismiss are all tappable

**Share + import (PR #94):**
- [ ] **Share menu** — the action row shows a single `Share ▾` pill (Copy / Print collapsed into it) + a standalone **Clear all**; opening it lists **Copy list text**, **Copy shareable link**, **Copy link as markdown**, **Print**, and (on devices with `navigator.share`, i.e. most phones) **Share via…**; outside-click and Escape close it
- [ ] **Copy list text** — copies the plaintext list **with** an `Open & check off: …/shopping-list#list=<encoded>` line appended; toast "Copied N items and a link". Paste into a plain-text target and confirm the header, one `- ` row per item, and the trailing link line all survive.
- [ ] **Copy shareable link** — copies the **bare URL and nothing else**; toast "Link copied". Paste directly into a browser address bar — it must work with no hand-editing. If the paste contains list rows, this row regressed.
- [ ] **Share via… (mobile)** — opens the OS share sheet with the list text + link; dismissing the sheet shows no error toast
- [ ] **Import banner (confirm gate)** — open a copied link in another browser/profile → a `role="status"` banner "A shared list has N items." with **Add to my list** / **Discard**; the list is *not* silently merged
- [ ] **Add merges** — Add folds the shared items in under one **"Shared list"** provenance chip; an ingredient that overlaps an existing row sums (e.g. rice 2 + 1 = 3 cups); toast "Added N shared items to your list"
- [ ] **Hash stripped** — after Add *or* Discard the `#list=…` is removed from the URL (a refresh won't re-import)
- [ ] **Idempotent re-open** — opening the *same* link twice and Add-ing both times does **not** double-count (the `shared:<hash>` source replaces, matching re-send semantics)
- [ ] **Malformed link** — a truncated/garbled `#list=…` shows a quiet "That shared link looks incomplete" toast, no banner, no bad import
- [ ] **Overflow behavior (differs per row, deliberately)** — build a list past ~2000 encoded chars, then: **Copy list text** copies the list **without** a link and toasts "… list too long to include a link"; **Copy shareable link** copies **nothing** and toasts the error "List too long to share as a link — use Copy list text". The link row must never silently hand back plaintext.
- [ ] **Copy link as markdown** — copies exactly `[Shopping list — N items](<url>)` on one line, nothing else. Paste into Slack, Discord or a GitHub comment box: it renders as a titled clickable link. Paste into Notepad: it shows literally with brackets — that is correct, not a bug.
- [ ] **Markdown row stays plain** — paste it into a rich target (Gmail/Docs). It must arrive as literal `[…](…)` text, NOT a rendered link. A rendered link here means a `text/html` flavour leaked onto this row and defeated the point of choosing markdown.
- [ ] **Rich hyperlink flavour** — paste either copy row into a **rich-text** target (Gmail compose, Google Docs, Slack, Notion): the URL renders as a clickable link titled **“Shopping list — N items”**, not a raw base64 string. N must match the visible item count.
- [ ] **Plain flavour unchanged** — paste the same copy into a **plain-text** target (Notepad, SMS, the browser address bar): *Copy shareable link* still yields the bare one-line URL, and *Copy list text* still yields the header + rows + `Open & check off: <url>`. The rich flavour must never leak into a plain paste.
- [ ] **HTML escaping** — add an ingredient whose name or note contains `&`, `<` or `"` (e.g. `salt & pepper`, note `<flaky>`), copy, and paste into a rich target: the characters render literally. Nothing should appear bold/italic/missing, which would mean markup executed.

---

## Recipe history checklist

> Verifies the Recipe History feature — the 4th left-edge FAB (`top-46`, rewind-clock icon) and its left slide-in drawer of recently-viewed recipes. **Client-only, no migration**; state is sessionStorage (`cookbook.recipeHistory`, cap 15). Anonymous works — no auth gate. History resets when the tab/browser closes (session scope, by design).

- [ ] **FAB visible on scroll** — on the home view, scroll past ~80px → the rewind-clock button fades in below the shopping-list button, aligned in the left-edge stack; hidden again at the very top
- [ ] **Record a view** — open a recipe, go back home → the history badge shows `1`; open the drawer → that recipe is the top (and only) row
- [ ] **Most-recent first** — view recipe A, then B, then C → drawer lists C, B, A top-to-bottom
- [ ] **Dedupe / move-to-top** — re-view an earlier recipe → it moves to the top, not duplicated; badge count unchanged
- [ ] **Row content** — each row shows thumbnail (or a `✦` placeholder when the recipe has no image), title, and up to two tags
- [ ] **Row navigates + closes** — tap a row → drawer closes and routes to that recipe
- [ ] **Cap at 15** — view 16+ distinct recipes → drawer holds only the 15 most recent (oldest drops off)
- [ ] **Deep-link snapshot** — paste a `/recipe/<id>` URL into a fresh tab (recipe not in the loaded grid), then open history → the row still renders title/image with no extra fetch
- [ ] **Empty state** — fresh tab, never opened a recipe → drawer shows "No recipes viewed yet" nudge; Clear history disabled
- [ ] **Clear history** — with entries present, tap Clear history → list empties, badge disappears
- [ ] **Slide-in from left** — drawer animates in from the left edge (mirror of the right-side Auth slide-in), over a dimmed backdrop
- [ ] **Escape closes** — Escape closes the drawer and restores focus to the FAB
- [ ] **Backdrop closes** — clicking the dimmed area outside the panel closes it
- [ ] **Session scope** — reload the page → history survives; close the tab and reopen the app → history is empty
- [ ] **Reduced motion** — with `prefers-reduced-motion` set, the drawer appears without the slide transition
- [ ] **Anonymous works** — logged out, view recipes → history records and the drawer functions
- [ ] **Mobile (≤ 640px)** — drawer is full-height on the left; rows and Clear history are ≥ 44px tap targets

---

## Meal plan checklist

> Verifies Stage M+1 item 1 — the `/plan` week grid. **Requires migration 021 applied** (`supabase_migration_021_meal_plans.sql` — run via Dashboard → SQL Editor); until then the grid renders but adds fail with an error toast. Signed-in only. Use any private account (e.g. `test-medium`) and **bookmark a couple of recipes first** — the cell picker reads from your bookmarks, and the seed script doesn't seed favorites.

- [ ] **Route gate** — signed out, visit `/plan` → bounces to `/`. Signed in → grid renders.
- [ ] **Discovery** — header → Profile dropdown → "Meal Plan" (between Bookmarks and Log out) navigates to `/plan`.
- [ ] **Grid shape** — seven day columns Mon–Sun with dates, three rows Breakfast / Lunch / Dinner; today's column header is highlighted.
- [ ] **Week nav** — ‹ / › walk ±7 days and the label updates (e.g. "Jun 22 – 28", cross-month "Jun 29 – Jul 5"); "This week" returns to the current week.
- [ ] **Add from picker** — tap an empty cell's `+` → modal lists your bookmarks → pick one → the cell fills instantly (optimistic) with the recipe title.
- [ ] **Add from a recipe card (signed in)** — on the home grid, each card's top-right cluster shows a calendar "+ Add to plan" button left of the bookmark. Sign out → the button is gone (anonymous cards unchanged).
- [ ] **Add-to-plan modal** — click that button → modal opens titled with the recipe; pick a day (navigable week, today highlighted) + a meal (defaults to Dinner) → "Add to plan" → success toast; open `/plan` and confirm the recipe landed in that cell.
- [ ] **Modal dismiss** — Escape, ×, backdrop click, and Cancel all close it without adding.
- [ ] **One per cell** — a filled cell shows the recipe chip (title + `✕`), not a `+`; the DB enforces one row per `(date, slot)` via the unique constraint, so there's never a duplicate.
- [ ] **Remove** — click a filled cell's `✕` → cell empties immediately; reload → stays empty (persisted server-side).
- [ ] **Open recipe** — click a filled cell's title → navigates to that recipe's detail page.
- [ ] **Persistence** — add a few cells, reload → they survive (DB-backed, not localStorage). Sign in in another browser → the same plan appears (own-only RLS, server-side).
- [ ] **Empty picker** — on an account with zero bookmarks, the picker shows the ✦ "No bookmarks yet" nudge.
- [ ] **No leakage** — `await supabase.from('meal_plans').select('*')` in devtools returns only your own rows; signed out returns `[]`.
- [ ] **Desktop drag — tray → cell (≥ 768px)** — a "Drag a bookmark into the week" tray of chips appears above the grid; drag a chip onto a cell → it fills (same result as the picker). The hovered cell shows a rust ring while dragging.
- [ ] **Desktop drag — move a planned recipe** — drag a filled cell onto another cell → the recipe moves (source clears, destination fills/replaces); dropping a cell back on itself is a no-op.
- [ ] **Tray hidden on mobile** — at ≤ 640px the tray is not rendered (HTML5 drag doesn't work on touch); the tap-+ picker is the only add path there.
- [ ] **Mobile (≤ 640px)** — the grid scrolls horizontally (640px inner track); `+`, chip remove `✕`, and picker rows are all tappable.

**Build shopping list from plan (item 2):**
- [ ] **Button state** — the rust "Build shopping list" button (top-right of the `/plan` header) is disabled on an empty week; plan at least one recipe → it enables.
- [ ] **Build** — with recipes planned, click it → toast "Added N items from M recipes…" and you land on `/shopping-list` with those ingredients, each attributed to its recipe (provenance chip).
- [ ] **Repeated planning sums** — plan the same recipe in two cells → Build → its quantities are doubled, under one provenance source (not two).
- [ ] **Idempotent rebuild** — click Build again → quantities don't double again (re-send replaces that recipe's contribution).
- [ ] **Fridge subtraction** — add an ingredient a planned recipe uses to the Fridge Basket, then Build → that ingredient is skipped; the toast notes "N skipped (in your fridge)".
- [ ] **All-in-fridge** — if every ingredient of the planned recipes is in the basket → toast "Everything those recipes need is already in your fridge"; nothing added.

---

## Per-step photos checklist

> Verifies Stage 15 item 1 — author can attach one photo per step in CreateRecipe; reader sees a thumbnail + lightbox on RecipeDetail; CookingMode shows the photo in the step canvas. Requires migration 018 applied and the `recipe-steps` Storage bucket created per DATABASE_DECISIONS.md → *Storage: `recipe-steps` bucket*.

**Author flow (CreateRecipe):**
- [ ] **Slot visible on every step row** — adding a step shows the dashed "Add photo" tile below its instruction textarea
- [ ] **File picker accepts JPG/PNG/WebP** — system picker shows images filtered to those types
- [ ] **Reject of disallowed MIME** — try to attach a HEIC or SVG (rename a file's extension if needed); Supabase rejects on upload, toast surfaces the error, recipe stays saved minus that step's photo
- [ ] **File > 5 MB rejected** — try uploading a >5 MB image; Supabase rejects on upload, surfaces toast, recipe still saves
- [ ] **Preview shows immediately** — picking a file replaces the dashed tile with the chosen image (blob URL, no upload yet)
- [ ] **Remove (✕) clears the slot** — click ✕ on a previewed photo; slot returns to the dashed "Add photo" state
- [ ] **Save uploads pending files** — Save Recipe with N pending step photos; Supabase Storage dashboard shows N new objects under `recipe-steps/<recipe_id>/`
- [ ] **Large uploads are downscaled (Stage 20 §1.3)** — Save a recipe with a multi-MB phone-camera cover image *and* a large step photo; the resulting objects (`recipe-images/<user_id>/` and `recipe-steps/<recipe_id>/`) are ≤1200px on the long edge, re-encoded to JPEG (name ends `.jpg`), and a fraction of the source bytes. An already-small image (≤1200px long edge) passes through untouched — original format/extension preserved.
- [ ] **photo_path patched per row** — after save, `SELECT id, step_number, photo_path FROM steps WHERE recipe_id = '<new-id>'` shows the path on each row that uploaded a photo, NULL on the rest
- [ ] **Partial failure tolerated** — temporarily revoke Storage write permission (or unplug network mid-upload) on one of multiple pending uploads; recipe saves successfully, toast surfaces "N photos failed to upload", DB has the rest patched correctly

**Step keyboard entry:**
- [ ] **Ctrl/Cmd+Enter adds a step** — in the last step's textarea press `Ctrl`+`Enter` (`⌘`+`Enter` on Mac) → a new empty step appears and focus lands in its textarea
- [ ] **Plain Enter still inserts a newline** — `Enter` alone in a step textarea adds a line break inside the instruction; it does NOT add a step or submit the form
- [ ] **Ctrl/Cmd+Enter on a middle step advances** — with 3 steps, `Ctrl`+`Enter` in step 1's textarea moves focus to step 2 without adding a new step

**Step row removal:**
- [ ] **Remove button hidden at one step** — a fresh recipe with a single Step row shows no `×` in the "Step N" header
- [ ] **Remove appears with ≥2 steps** — add a second step; each step header now shows a trailing `×` matching the ingredient-row delete
- [ ] **Remove middle step** — with 3 steps (instructions A/B/C), `×` on step 2 → A and C remain, their text intact, and the labels renumber to "Step 1"/"Step 2"
- [ ] **Can't remove the last step** — delete down to one step → the `×` disappears (always ≥1 step)
- [ ] **Removing a step frees its pending photo** — attach a photo to a step (blob preview shows), then remove that step; no console error and the object URL is revoked (no leak). Save still uploads only the surviving steps' photos
- [ ] **step_number stays gapless after removal** — remove a middle step, Save; `SELECT step_number FROM steps WHERE recipe_id='<new-id>' ORDER BY step_number` is a contiguous 1..N with no gap

**Edit-mode carry-forward:**
- [ ] **Existing photo renders in the slot** — edit a recipe with a step photo; the slot shows the existing image (not the dashed tile)
- [ ] **No changes → no re-upload** — Save without touching photos; Storage object count is unchanged; `photo_path` values match pre-edit
- [ ] **Replace photo on an existing step** — pick a new file on a slot with an existing photo; Save; the storage object at the old path remains (orphan) but `photo_path` now points at the new upload
- [ ] **Remove photo via ✕ on edit** — clear an existing photo's slot, Save; the row's `photo_path` is now NULL; old storage object still exists (orphan, same as the recipe-images precedent)

**Reader flow (RecipeDetail):**
- [ ] **Sheet layout shows thumbnail** — in default `sheet` layout, a step with `photo_path` shows a 128×128 thumbnail indented under the instruction
- [ ] **Spread layout shows thumbnail** — toggle to `spread`; same thumbnail renders inside the right page's step list
- [ ] **Steps without photos render unchanged** — mixed recipe (some steps with photos, some without) shows thumbnails only where data exists
- [ ] **Anonymous viewers see thumbnails on public recipes** — sign out; open a public recipe with step photos; thumbnails render (public-read bucket)
- [ ] **Lightbox opens on click** — tap a thumbnail; full-screen dark overlay appears with the image centered, ✕ at top-right
- [ ] **Lightbox closes via ✕** — click the ✕ button; lightbox closes, focus returns to the thumbnail button
- [ ] **Lightbox closes via backdrop** — click outside the image; lightbox closes
- [ ] **Lightbox closes via Escape** — keyboard Escape closes the lightbox; pressing Escape with no lightbox open does nothing harmful
- [ ] **Tap on the image doesn't close** — clicking directly on the photo (not the backdrop) keeps the lightbox open
- [ ] **Thumbnail keyboard-accessible** — Tab to a step thumbnail; focus ring renders; Enter / Space opens the lightbox
- [ ] **Print / PDF excludes the thumbnail** — Ctrl+P preview hides thumbnails; "Download PDF" output is text-only steps (`.no-print` filter)

**CookingMode placement:**
- [ ] **No photo → unchanged layout** — Start cooking on a step with no photo; instruction text + Mark step done pill remain centered as before
- [ ] **Photo → bottom-left quadrant** — Start cooking on a step with a photo; the photo renders in the bottom-left half of the canvas, contained (not cropped)
- [ ] **Mark step done → bottom-right, vertically centered** — pill sits in the right half, vertically centered relative to the photo
- [ ] **Photo NOT tappable** — clicking the photo inside cooking mode does NOT open a lightbox (different from RecipeDetail)
- [ ] **Photo doesn't break swipe** — swiping left/right starting inside the photo region still advances/retreats the step
- [ ] **Mixed steps reflow correctly** — a recipe with some photo'd and some text-only steps; advancing through them reflows each step's layout independently
- [ ] **Photo scales for landscape** — same recipe on a phone in landscape (or devtools landscape emulation); photo caps shorter (`max-h-48`) so the pill stays above the fold

**Storage privacy gap (documented, not blocked):**
- [ ] **Private-recipe URL still public-fetchable** — get the `photo_path` for a step on a private recipe (signed-in author); construct the public URL; fetch it while signed out — image returns 200. Same gap as `recipe-images`; accepted per DATABASE_DECISIONS.md.

---

## Cooking mode checklist

> Verifies Stage 15 item 5 — the full-screen step-focus view launched from "Start cooking" on RecipeDetail. Client-only; no migration. Wake Lock + Fullscreen behaviors are browser-dependent, so the checklist calls out where graceful fallback is expected.

- [ ] **CTA visible** — every RecipeDetail with at least one step shows a full-width rust "Start cooking" button above the recipe content; recipes with zero steps hide it
- [ ] **CTA hidden during initial fetch** — the button does not render until `loading === false` (so it can't be tapped before steps exist)
- [ ] **Enter cooking mode** — tap "Start cooking" → full-screen overlay appears, header shows recipe title + Cooking kicker, progress strip shows "Step 1 of N" / `1/N%`, first step text rendered in the canvas
- [ ] **Body scroll locked** — RecipeDetail behind the overlay does not scroll while cooking mode is open; restored on exit
- [ ] **Exit returns to RecipeDetail** — tap `×` in the header → cooking mode closes, scroll position on RecipeDetail is preserved
- [ ] **Wake Lock acquires** — devtools → Application → … → Sensors / `navigator.wakeLock` (Chromium): on entry, screen-lock should be active; release on exit
- [ ] **Wake Lock re-acquires on tab return** — switch tabs and back; lock should still report active after returning (re-acquired by the `visibilitychange` listener)
- [ ] **Wake Lock graceful fallback** — Safari < 16.4 / unsupported browsers should still open the view; the screen may dim, but nothing else regresses
- [ ] **Landscape fullscreen on entry** — on a phone (or devtools mobile emulator) in landscape, tapping Start cooking should also enter browser fullscreen; portrait entry should NOT request fullscreen
- [ ] **Fullscreen restored on exit** — exiting cooking mode releases the fullscreen the entry acquired; if you were already in fullscreen for some other reason, exit does NOT yank you out
- [ ] **Swipe-left advances** — on a touch device (or devtools touch emulation), thumb-swipe right-to-left ≥ 80px → next step
- [ ] **Swipe-right retreats** — thumb-swipe left-to-right ≥ 80px → previous step
- [ ] **Sub-threshold spring-back** — swipe < 80px → row springs back to the current step on release
- [ ] **Vertical scroll preserved** — long step text scrolls vertically inside its panel without triggering a horizontal step change (`touchAction: pan-y` + the dy > 40 abandon check)
- [ ] **Arrow keys** — `→` advances, `←` retreats, both clamped at the ends
- [ ] **Escape behavior** — Escape closes the ingredients sheet if open; otherwise exits cooking mode
- [ ] **Step dots** — bottom row shows up to 12 step dots; the current one is rust at 1.25× scale; completed ones are rust at 40% opacity. Recipes with > 12 steps show `+N` after the dots
- [ ] **Dot jump** — tapping any dot jumps to that step
- [ ] **Mark step done** — the "Mark step done" pill on the current step toggles its checked state AND advances to the next step (or exits cooking mode on the last step)
- [ ] **Finish on last step** — on the last step, the Next button is replaced by a rust Finish button that closes cooking mode
- [ ] **Checkbox state persists back to RecipeDetail** — mark ingredients and steps inside cooking mode, exit; the ingredient + step checkboxes on RecipeDetail reflect the same state
- [ ] **Checkbox state persists across re-entry** — exit and re-tap Start cooking; previously checked items are still checked
- [ ] **Checkbox state resets across recipes** — navigate to a different recipe and into its cooking mode; checkboxes start empty (kitchen-session scope, matches Stage 7)
- [ ] **Ingredients sheet** — tap the right-side header button → bottom sheet slides up showing ingredients; backdrop dims the cooking page; tap outside or the header `×` closes it
- [ ] **Ingredients scale with servings multiplier** — set servings to a non-default value on RecipeDetail, enter cooking mode, open the ingredients sheet; quantities should reflect the multiplier (fractions render as ½ ¼ ¾ ⅓ ⅔)
- [ ] **Toggling ingredients in the sheet updates RecipeDetail** — check off an ingredient in the sheet, exit cooking mode; the same ingredient is checked on RecipeDetail
- [ ] **Swipes don't bubble to RecipeDetail** — a thumb-swipe right inside cooking mode should advance/retreat steps, NOT trigger Stage 9's swipe-back-to-home. Exiting and then swiping right on RecipeDetail should still navigate home as usual
- [ ] **Anonymous works** — log out, open a public recipe, Start cooking; all of the above behaviors still work (no auth gate on a client-side cooking aid)
- [ ] **Empty steps fallback** — if a recipe has zero steps the CTA is hidden (already covered above); if somehow opened (manual state change), the canvas shows "No steps to cook through." rather than crashing

---

## Cooking-mode timer checklist

> Verifies Stage 19 — the cooking-mode kitchen timer. Phase 1 (ad-hoc timer) is client-only, no migration; state is localStorage (`cookbook.timers`). Phase 2 (per-step preset durations) needs **migration 023** (`steps.duration_seconds`) applied first — see the Phase 2 sub-list. Audio/vibration are device-dependent, so the checklist notes where graceful fallback is expected.

- [ ] **Entry points** — a "Timer" button shows next to "Start cooking" on RecipeDetail; a clock icon shows in the CookingMode header (beside the ingredients `≡`); both open the set sheet
- [ ] **Set sheet** — opens to the preset chips (1:00 / 3:00 / 5:00 / 10:00 / 15:00 / 30:00) plus an **"Add a custom time"** button; the custom input is NOT shown yet (ui-addons)
- [ ] **Reveal custom area** — tap "Add a custom time" → a **Dial / Type** toggle appears (Dial selected) with the clock dial below; re-opening the sheet (or closing and reopening) hides it again and resets to Dial

**Phase 3 — clock-dial time picker (client-only, no migration):**

- [ ] **Dial default** — the dial opens with the **Minutes** hand active, readout `0:00`, Start **disabled**; two hands draw (the `rust` second hand appears only once seconds > 0 or Seconds is active)
- [ ] **Set by drag / tap** — drag or tap the face → the active hand snaps (minutes → 1, hours → 1, seconds → 5) and the readout + Start update; Start enables once > `0:00`
- [ ] **± steppers** — the − / + buttons flanking the readout nudge the active hand (min ±1, hour ±1, sec ±5), clamped at 0 and the per-hand max (no wrap)
- [ ] **Hand selector** — Hours / Minutes / Seconds switch which hand drag and ± act on; the stepper aria-labels and the readout sublabel follow the choice
- [ ] **Under-12h note + ceiling** — the *"Covers up to 11:59:55 — switch to Type for longer"* note always shows; at 11 hours it emphasises to upright rose-dark *"Dial maxes out under 12 h…"*
- [ ] **Dial ↔ Type carry** — set a value on the dial, switch to Type → the field shows it (e.g. `1:00`); type `11:30:00`, switch to Dial → the dial seeds to `11:30:00` (hours pin at 11 for anything ≥ 12h)
- [ ] **Dial start** — with a non-zero dial value tap Start → sheet closes and a floating pill counts down from that duration
- [ ] **Reduced motion** — with `prefers-reduced-motion`, the active hand jumps to the snapped position instead of sweeping
- [ ] **Preset start** — tap a preset → sheet closes, a floating pill appears bottom-left counting down from that duration
- [ ] **Custom parse (Type tab)** — switch to the **Type** tab, type `10` → 10:00; `5:30` → 5:30; `0:05` → 5s; an invalid entry (e.g. `abc`) shows the inline "Enter a time like 10 or 5:30" error and does NOT start
- [ ] **Live countdown** — the pill ticks down smoothly (~4×/sec); only the widget repaints, not the whole page
- [ ] **Pause / Resume** — pause freezes the remaining time and shows a rust play disc; resume continues from the frozen value
- [ ] **Reset** — restores the full original duration (running stays running from full; paused stays paused at full)
- [ ] **+1:00** — adds a minute to the remaining time
- [ ] **Expiry** — at 0:00 the pill turns rose-dark, pulses, reads "TIME'S UP", and on a real device plays a chime (audio) + vibrates (Android only; iOS ignores vibration — audio is the signal)
- [ ] **Stop** — the Stop button on an expired pill dismisses it and silences the alarm; `+1:00` on an expired pill re-arms it running with one minute
- [ ] **Dismiss `✕`** — removes a running/paused timer
- [ ] **Multiple timers** — start two; both count independently and stack in the bottom-left
- [ ] **Persistence across reload** — start a timer, reload the page; it's still there and still counting from where it should be (epoch-based `endsAt`)
- [ ] **Expired-while-closed** — start a short timer, close the tab before it ends, reopen after it would have expired; it comes back in the "TIME'S UP" state
- [ ] **Survives surface changes** — start a timer in cooking mode, exit to RecipeDetail, navigate to the home grid; the pill floats on all of them
- [ ] **Footer dodge** — inside cooking mode the widget sits ABOVE the Previous/Next footer (doesn't cover the Previous button); on RecipeDetail / home it sits in the low bottom-left corner
- [ ] **Escape isolation** — open the set sheet from inside cooking mode, press Escape; the sheet closes but cooking mode stays open (does NOT exit)
- [ ] **No-audio fallback** — on a browser without WebAudio/vibration the timer still counts and shows the visual expiry state; no console error
- [ ] **Anonymous works** — logged out, the timer is fully usable (no auth gate on a client-side aid)

**Phase 2 — per-step preset durations (requires migration 023 applied):**

- [ ] **Pre-migration read safety** — BEFORE applying 023, existing recipes still open and cook normally with no preset chips and no console error (the missing column reads as `undefined`)
- [ ] **⚠ Pre-migration write hazard** — BEFORE applying 023, saving any recipe (new or edit) fails with a column error; this is expected — apply the migration first
- [ ] **Author a duration** — in CreateRecipe, each step row has an optional "Timer" field; enter `10` or `5:30`; save succeeds
- [ ] **Round-trips on edit** — re-open that recipe in edit mode; the Timer field shows the saved value as `mm:ss` (e.g. `10:00`)
- [ ] **Blank stays blank** — a step with no Timer value saves `null` and shows no chip when viewing
- [ ] **Chip on RecipeDetail** — a step with a duration shows a "Start N:00 timer" pill below the step text; tap → a floating timer starts labelled "Step N"
- [ ] **Chip in CookingMode** — same step shows the "Start N:00 timer" chip beside the *Mark step done* pill (both with and without a step photo); tap → labelled timer starts and floats over the cooking surface
- [ ] **Preset + ad-hoc coexist** — a step with a duration shows its chip; the header clock still opens the ad-hoc set sheet for any other duration
- [ ] **Sub-minute** — author `0:30`; the chip reads "Start 0:30 timer" and starts a 30-second timer

---

## RecipeDetail reorder checklist

> Verifies the `ui-addons` author-only drag-to-reorder on [RecipeDetail.jsx](../src/components/RecipeDetail.jsx). Reorder is **local until "Save order"**, which writes `order_index` (ingredients) / `step_number` (steps) via the existing *"Authors can manage …"* RLS — no migration. Reorder uses Pointer Events so it works with mouse, touch, and pen. **Must be tested signed in as the recipe's author** (drag handles are gated on `userId === recipe.author_id`); use a recipe owned by the logged-in test account.

- [ ] **Handles author-only** — viewing your OWN recipe, each ingredient and step row shows a six-dot grip on the left; viewing someone else's recipe (or logged out), no grips appear
- [ ] **Drag an ingredient** — press a grip and drag down/up; the list reflows live and the row drops where released
- [ ] **Drag a step** — same for the steps list; the visible step numbers (the `<ol>` markers) renumber to match the new order as you drag
- [ ] **Save bar appears** — after any reorder a banner reads "You've changed the order of this recipe." with **Discard** and **Save order**
- [ ] **Save persists** — tap "Save order" → success toast "Order saved"; reload the page → the new order is still there
- [ ] **Discard reverts** — reorder, then tap "Discard" → the list returns to the last-saved order and the banner disappears
- [ ] **Switching recipes resets** — reorder without saving, navigate to another recipe and back → the unsaved reorder is gone (no stale dirty banner)
- [ ] **Book + Sheet layouts** — reorder works in both the single-sheet and the book-spread layout toggle
- [ ] **No accidental check** — dragging a row does NOT toggle its ingredient/step checkbox when you release over it
- [ ] **Touch on phone** — on a real phone, dragging a grip reorders without the swipe-back gesture firing; the page doesn't scroll from the gesture itself except at the edges (next item)
- [ ] **Edge auto-scroll** — drag a grip to the top or bottom ~70px of the screen and hold; the page scrolls in that direction (slower near the band's edge, faster at the very edge) so you can drop onto a row that was off-screen, and the item keeps reordering as rows pass under your finger. Releasing or moving back out of the band stops the scroll
- [ ] **Checkboxes still work** — tapping a checkbox (not the grip) still strikes through the item as before

---

## CreateRecipe ingredient entry checklist

> Verifies the ingredient-editor ergonomics pass on [CreateRecipe.jsx](../src/components/CreateRecipe.jsx) — fractions, the unit autocomplete, keyboard row creation/removal/navigation, and the column-order toggle. Client-only; no migration. Reach it via "Create Recipe" (signed-in) and, for the edit-mode row, the "Edit" affordance on a recipe you authored.

- [ ] **Fraction accepted** — in Qty type `1 1/2`; Save; on RecipeDetail the line reads `1 ½ <unit> <name>` (not `1.5`)
- [ ] **Simple fraction** — `1/2` saves and renders as `½`; `3/4` → `¾`
- [ ] **Unicode glyph** — pasting `½` into Qty saves to `0.5`
- [ ] **Empty Qty** — leaving Qty blank still saves (stores `0`, same as before)
- [ ] **Unit sheet opens** — click the Unit trigger (or focus it and press `Enter` / `↓`) → the sheet opens centred, filter field already focused
- [ ] **Substring match** — type `spo` → `teaspoon` and `tablespoon` appear; type `tbsp` → `tablespoon` appears (alias match)
- [ ] **Select by mouse** — click a chip → it fills the Unit trigger and the sheet closes
- [ ] **Select by keyboard** — `↓`/`↑` move the highlight through the matches, `Enter` takes the highlighted one, and focus advances down the row (as confirming the old combobox did)
- [ ] **Free text allowed** — type a unit not in the list (e.g. `knob`) → "No unit matches" plus a **Use "knob" as a custom unit** button; `Enter` commits it and it saves as typed
- [ ] **Escape does not commit** — open the sheet, type something, press `Escape` → sheet closes, the row's unit is unchanged, focus is back on the trigger
- [ ] **Enter on last column adds a row** — with the default Name · Qty · Unit order, `Enter` in the Unit field of the last row creates a new empty row and focus lands in its first field
- [ ] **Enter advances within a row** — `Enter` in Name focuses Qty; `Enter` in Qty focuses Unit; no accidental form submit at any point
- [ ] **Remove a row** — add 3 rows; click the trailing `×` on the middle one → it disappears, the other two remain, and focus moves to the row that took its slot
- [ ] **Last row can't be emptied away** — delete down to one row → the `×` button disappears (you can't remove the final row)
- [ ] **Remove preserves data** — fill rows A/B/C, delete B → A and C keep their Name/Qty/Unit/Notes intact (no shift corruption)
- [ ] **Tab order** — `Tab` walks Name → Qty → Unit → (× remove, when >1 row) → Notes → next row's first field in the visible order
- [ ] **Column toggle cycles** — the pill by the "Ingredients" heading cycles Name · Qty · Unit → Qty · Unit · Name → Unit · Qty · Name; the inputs reorder and the label tracks the order
- [ ] **Last-column target follows layout** — switch to Qty · Unit · Name; now `Enter` in the Name field (last) adds the new row
- [ ] **Edit-mode prefill** — edit a recipe with a `0.5`-quantity ingredient; the Qty field shows `½`, and `1.5` shows `1 ½`

### Mobile IME / soft-keyboard sub-checklist

> **Must be run on a real phone** — a desktop browser at phone width does not exercise an IME, and that is the whole point of these. This is the regression net for the bug where advancing Qty → Unit with the keyboard's **Next** key made the Unit field fill up backwards (`TBsp` → stored as `psBT`); see [src/lib/imeComposition.js](../src/lib/imeComposition.js). Android/Gboard is the reproducing case; worth a pass on iOS too.

- [ ] **Next into Unit, then type** — in the last row's Qty field press the keyboard's **Next** key to reach Unit, then type `tablespoon` → characters appear left-to-right and the field reads `tablespoon` (NOT `noopselbat`, and the caret does not sit stuck at the start)
- [ ] **Next into Qty, then type** — same trip from Name → Qty, type `1 1/2` → reads `1 1/2`, not `2/1 1`. *(Qty shares the same handler; digits happen to commit rather than compose, so this is the case that used to hide the bug rather than one that was safe.)*
- [ ] **No auto-capitalisation in Qty/Unit** — the first letter typed into either field stays lowercase (the old `TAblespoon` / `CLoves` double-capital was the bug's fingerprint)
- [ ] **Next still advances** — the Next key continues to move Name → Qty → Unit, and on the last visible column adds a new row; nothing submits the form
- [ ] **Autocomplete still selectable by touch** — tap a suggestion in the dropdown → it fills the field with the canonical lowercase label and the list closes
- [ ] **Composing languages** — with a CJK or other composing keyboard installed, type into Name: candidate selection with the on-screen list works and the first Enter commits the candidate instead of jumping to the next field
- [ ] **Round-trip** — save the recipe, reopen it on RecipeDetail → units render as typed; re-open the editor → the same values prefill

### Tap-first unit sheet + Qty chips (phone ≤640px)

> Verifies the mobile rework of the ingredient row. **Resize a desktop browser below 640px to check layout**, but the IME items above still need a real phone. The row reflow, the sheet, and the chips all flip at the same 640px boundary (`useIsPhone` + the `@media (max-width: 640px)` block in [index.css](../src/index.css)).

- [ ] **Row is two lines** — at 375px: grip + Name + `×` on line 1, Qty + Unit on line 2; **nothing is cut off at the right edge** and the page does not scroll sideways
- [ ] **Column toggle is hidden** — the `⇄ Name · Qty · Unit` pill does not render below 640px; widen past 640px → it comes back
- [ ] **Unit is a button, not a text field** — tapping it opens the sheet; tapping does *not* raise the keyboard
- [ ] **Filter is NOT autofocused on a phone** — the keyboard stays down and the chips are immediately visible. *(This is the one deliberate difference from desktop, where the filter IS focused.)*
- [ ] **Sheet is a bottom sheet** — anchored to the bottom edge on a phone, centred card above 640px
- [ ] **Sheet contents** — Common (9 chips, 3×3), then Volume / Weight / Count; every unit appears, chips are comfortably tappable
- [ ] **Pick a chip** — sheet closes, the trigger shows the label, and the value saves as that canonical label
- [ ] **Reopen pre-selects** — open the sheet on a row that already has a unit → that chip is filled rust
- [ ] **Custom unit** — type `pouch` in the filter → **Use "pouch" as a custom unit** → trigger reads `pouch`; reopen → it appears under a **Yours** heading
- [ ] **Clear unit** — offered only when a unit is set; clearing leaves the trigger reading a rose italic `Unit`
- [ ] **Escape / backdrop / ✕ all close** without changing the value, and focus returns to the trigger
- [ ] **Qty raises a number pad** — not the full QWERTY keyboard; placeholder reads just `Qty`
- [ ] **Fraction chips appear on focus** — `½ ⅓ ¼ ⅔ ¾ ⅛` under the row; they disappear shortly after blur
- [ ] **Chip appends** — with `1` in Qty, tap `½` → field reads `1½`; save → RecipeDetail shows `1 ½`
- [ ] **Second chip corrects** — tap `¼` after `½` → `1¼`, not `1½¼`
- [ ] **Chip tap keeps focus** — the keyboard and the chips both stay up across a tap, so you can keep typing
- [ ] **Same control on desktop** — above 640px the Unit cell is the same trigger + sheet (centred, filter autofocused), the row is one line, the Qty fraction chips are absent, and Enter still advances Name → Qty → Unit
- [ ] **Crossing the breakpoint live** — with the editor open, drag the window across 640px → the row reflows, the Qty chips and column-order toggle appear/disappear, and the sheet's autofocus behaviour follows, all without a reload


---

## Step timer checklist (inline field + clock dial)

> Verifies the step-timer entry in [CreateRecipe.jsx](../src/components/CreateRecipe.jsx) and [StepDurationSheet.jsx](../src/components/StepDurationSheet.jsx). Client-only; no migration. Reach it via "Create Recipe" → the Timer row under any step.

- [ ] **Colon is typeable on a phone** — tap the Timer field and type `5:00:30` → it enters cleanly. *(This was impossible before: the field ran `inputMode="numeric"`, a digits-only pad with no `:` key, while the placeholder asked for exactly this format.)*
- [ ] **Advertised formats save** — `10`, `5:30`, `5:00:30`, `2:00:00` and `0:45` each save and reappear on re-edit
- [ ] **Bare number echo** — type `10` → the hint beside the field reads `= 10:00` (a bare number means minutes)
- [ ] **Nonsense is inert** — type `abc` → no echo, and saving stores no duration rather than erroring
- [ ] **Dial opens** — the **Dial** pill opens the sheet: centred above 640px, bottom-anchored on a phone
- [ ] **Seeds from the field** — a step reading `5:30` opens with the hour hand at 12, minute at 1, second at 6, readout `5:30`
- [ ] **Drag / tap / steppers** — dragging a hand, tapping the face, and the ± steppers all move the readout; the hand selector switches Hours / Minutes / Seconds
- [ ] **Set timer writes back** — the readout lands in the Timer field as a clock string
- [ ] **Clear** — offered only when the step already has a timer; clearing empties the field
- [ ] **Dial ↔ Type carries the value** — switch modes both ways, nothing is lost
- [ ] **Escape / backdrop / ✕ do not commit** — the field keeps whatever it had
- [ ] **Over-ceiling values are protected** — a step holding `20:00:00` opens on **Type** (not Dial) with the value intact and a warning that the dial pins to 11:59:55. **Switching to Type must never silently rewrite it to `11:59:55`** — that was a real regression
- [ ] **Unparseable values are protected** — a step holding `abc` also opens on Type rather than seeding the dial at zero
- [ ] **Cooking mode still works** — `TimerSetSheet`'s own Dial/Type toggle is unchanged after the shared `ModeTab` extraction; start a timer from a recipe's step and confirm presets, dial, and custom entry all behave

---

## Step dictation checklist (per-step mic)

> Verifies the mic in each step head of [CreateRecipe.jsx](../src/components/CreateRecipe.jsx) — [useSpeechDictation.js](../src/hooks/useSpeechDictation.js), rules in [dictation.js](../src/lib/dictation.js) (unit-tested). Client-only; no migration. **Needs HTTPS:** test phones on the Vercel preview or the tunnel — over the LAN-IP dev server (`http://192.168…`) the mic is correctly absent. Only real speech exercises the engines: the flow and error paths below were first verified in the in-app browser against a scripted recognizer, not a microphone, so the browser matrix is the part still to walk.

**Browsers**
- [ ] **Chrome desktop** — a mic on every step; the first tap asks for microphone permission; say a sentence and pause → the words land in that step
- [ ] **Android Chrome** — the same (the recognizer may beep at start and stop — that's the OS)
- [ ] **iOS Safari** (Siri/Dictation on) — the same. Also watch whether it stops by itself after a pause; if it keeps listening, tapping the mic must still end it within ~2 s and keep the words
- [ ] **iOS Safari, Siri & Dictation off** — first tap → "…needs Siri or Dictation turned on." and every mic disappears until reload
- [ ] **Firefox** — no mic anywhere; step heads look exactly as before
- [ ] **Brave** — a mic shows; the first tap → "Voice input isn't available in this browser." and every mic disappears until reload
- [ ] **Opera** — a mic shows, but Opera's recognizer never answers (no words, no error). Talk, then tap to stop → "Didn't catch anything…"; once more → "Voice input isn't returning any words in this browser…" and every mic disappears until reload
- [ ] **Chrome / Firefox on iOS** — whatever WebKit exposes decides: a working mic or none, never one that fails on every tap

**Flow**
- [ ] **Empty step** — dictate "preheat the oven" → `Preheat the oven` (capitalised, no period added)
- [ ] **Appends, never replaces** — on `Preheat the oven`, dictate "to 350 degrees" → `Preheat the oven to 350 degrees` (one space, no new capital)
- [ ] **New sentence** — end the step with `.`, dictate again → the new words start with a capital
- [ ] **Preview** — while listening, `Listening… “…”` shows under the step head in rose italic; the textarea doesn't change until the words are final
- [ ] **Tap to stop** — tap the listening mic mid-sentence → what was heard so far lands; the mic returns to rest
- [ ] **Quick stop** — tap the mic and tap it again within 3 s without speaking → no message, nothing changes (a change of mind isn't a failed try, so it never counts toward hiding the mic)
- [ ] **Typing while listening** — type into the same step while it listens → the typing survives, and the dictated words land after it
- [ ] **Caret (desktop)** — after words land, the caret sits at the end of the step — unless you'd already clicked into another field, which keeps focus
- [ ] **No keyboard (phone)** — after words land on a phone, the keyboard does *not* pop up
- [ ] **One at a time** — while step 1 listens, tap step 2's mic → step 1's unfinished words are dropped and step 2 listens
- [ ] **Single step** — a one-step recipe shows the mic alone at the right (no `×`), and dictation works

**Interruptions**
- [ ] **Remove a step above the listening one** (or the listening one itself) — the session stops and nothing lands anywhere
- [ ] **Remove a step below it** — listening carries on and the words land in the right step
- [ ] **Save while listening** — the save uses what's in the fields; the in-flight words are dropped, not added afterwards
- [ ] **Import / batch advance while listening** — the incoming recipe loads clean, with nothing dictated into it
- [ ] **Cancel or navigate away while listening** — the browser's recording indicator goes away

**Errors**
- [ ] **Permission denied** — block the microphone in site settings, tap → "Microphone access is blocked…"; the mic stays, and a second tap replaces the toast rather than stacking another
- [ ] **Silence** — tap and say nothing → "Didn't catch anything…"; the mic stays
- [ ] **Offline (Chrome)** — go offline, tap → "Voice input needs an internet connection."; the mic stays and works again once back online

**Layout & access**
- [ ] **Desktop** — the mic (38×30) sits 8px left of the `×`, both right-aligned on the "Step N" row; hover warms the mic to rust and the `×` to pink
- [ ] **Phone (375px)** — both buttons 44×44, 8px apart, no sideways scroll
- [ ] **Reduced motion** — with the OS setting on, the listening mic is filled rust but doesn't pulse
- [ ] **Screen reader** — starting announces "Listening for step N."; finishing announces "Added to step N." — not every interim word

---

## Ingredient sections checklist (Stage 21)

> Verifies "For the sauce" / "For the dough" grouping across the editor, RecipeDetail, CookingMode, and print/PDF. **Requires migration 024 applied** (`supabase_migration_024_ingredient_sections.sql` — Dashboard → SQL Editor); until then saves fail with a missing-column error. Use any test account; author a recipe with an unsectioned lead ingredient, then two sections of 2–3 ingredients each.

**Editor ([CreateRecipe.jsx](../src/components/CreateRecipe.jsx))**
- [ ] **New recipe seeds a leading section** — opening `/new` shows a blank section row above the first ingredient row (the grouping nudge); edit mode (`/recipe/:id/edit`) does NOT show a seeded blank section — it loads the recipe's real rows
- [ ] **Unnamed leading section is dropped on save** — create a recipe leaving that seeded section blank; save, then re-open → no phantom section, ingredients render unsectioned (only the *leading* blank one auto-removes; a blank section you add further down still behaves per "Blank section dropped" below)
- [ ] **Named leading section is kept** — name the seeded section "For the …", add ingredients, save → it persists and renders grouped
- [ ] **Add Section appends a section row** — distinct look (bold text, paper tint, rust left bar), focus lands in it; `Enter` adds + focuses a fresh ingredient row beneath it
- [ ] **Enter stays in the section** — with a later section existing, `Enter` on the last field of a section's last ingredient inserts a new ingredient row *in that section* and focuses it — it never moves focus into the next section's name input
- [ ] **Drag any row** — every row (ingredient and section) has a ⠿ grip; dragging reorders live, including moving a section row above/below ingredient rows
- [ ] **Remove a section row** — its `×` is always visible; removing it leaves the ingredients in place (they inherit the section above on save)
- [ ] **Blank section dropped** — an empty-named section row silently disappears on save; ingredients under it inherit the previous named section (or none)
- [ ] **Edit round-trip** — save a sectioned recipe, re-edit it → section rows reappear at the same positions with their names
- [ ] **Unsectioned recipe unchanged** — a recipe authored with no section rows saves and edits exactly as before

**Viewer ([RecipeDetail.jsx](../src/components/RecipeDetail.jsx))**
- [ ] **Grouped rendering** — section names render as rust small-caps sub-headings over a tan rule; the unsectioned lead ingredients render heading-less above the first section
- [ ] **Collapse toggle** — clicking a heading hides its rows and shows an italic `(n)` count; clicking again restores; state resets when navigating to another recipe
- [ ] **Drag is contained to its section** — (as author) dragging an ingredient pins at its group's edges; it cannot cross a heading into another section, and a one-ingredient section cannot be dissolved by dragging its only row (move ingredients between sections in the editor instead)
- [ ] **Drag expands collapsed groups** — collapse a section, then start any ingredient drag → all sections expand first
- [ ] **Servings scaling + checklist unaffected** — quantities scale and checkboxes strike through within groups as before

**Everything else**
- [ ] **CookingMode drawer grouped** — the ingredients drawer shows the same sub-headings (no collapse)
- [ ] **PDF includes collapsed rows** — collapse a section, tap PDF → the export shows every ingredient, grouped
- [ ] **Browser print includes collapsed rows** — collapse a section, Ctrl+P → print preview shows every ingredient
- [ ] **Exports ignore sections** — "Copy shopping list" and "Add to shopping list" output the same flat lines as an unsectioned recipe (no headings, no per-section anything)

---

## Open Graph unfurl checklist

> Verifies the Stage M item-1 Vercel Edge Middleware ([`middleware.js`](../middleware.js)) that injects per-recipe Open Graph / Twitter-card meta tags for link unfurls. **Cannot be tested under `vite dev`** — the Edge runtime only runs on Vercel, so verify against a deployed **Preview** URL (push the branch; Vercel auto-builds a Preview). Use `curl -A <crawler-ua>` to impersonate a scraper without a real social client. Needs a **public** recipe id (any `test-public@example.com` recipe) and a **private** id (any private recipe from accounts 1–4) to exercise the RLS-safe fallback.

- [ ] **Crawler gets a recipe card** — `curl -A facebookexternalhit '<preview>/recipe/<public-id>'` returns HTML whose `<title>` and `og:title` are the recipe title, `og:description` the (truncated) description, `og:image` the cover URL, and `twitter:card` is `summary_large_image`
- [ ] **Image-less recipe → summary card** — a public recipe with no `image_url` omits `og:image` and sets `twitter:card` to `summary`
- [ ] **Private recipe → generic card (RLS-safe)** — `curl -A facebookexternalhit '<preview>/recipe/<private-id>'` returns the generic "Digital Cookbook" card with NO recipe title/description/image leaked, `og:url` pointing at `/`
- [ ] **Non-existent id → generic card** — a random UUID that isn't a recipe returns the same generic card
- [ ] **Malformed id → generic, no crash** — `/recipe/not-a-uuid` returns the generic card
- [ ] **Edit sub-route → generic** — `curl -A facebookexternalhit '<preview>/recipe/<public-id>/edit'` returns the generic card (edit pages aren't shareable)
- [ ] **Human gets the SPA** — `curl '<preview>/recipe/<public-id>'` with a normal browser UA (or no `-A`) returns the SPA `index.html` (has `<div id="root">`), NOT the crawler card
- [ ] **Search engines get the SPA** — `curl -A Googlebot '<preview>/recipe/<public-id>'` returns the SPA, not a stub (Googlebot is intentionally excluded from crawler detection)
- [ ] **XSS-safe** — a recipe whose title contains `<`, `>`, `"`, `&` renders them escaped in the meta tags (no raw markup injected)
- [ ] **Real unfurl sanity** — paste a public `/recipe/:id` Preview URL into Slack/Discord (or the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) / [Twitter Card Validator]) and confirm the card shows title + image

---

## Onboarding tour checklist

> Verifies Stage M item 2 — the 6-step first-run overlay ([`OnboardingTour.jsx`](../src/components/OnboardingTour.jsx)) shown once to brand-new signed-in users on the home grid. Steps: tap a recipe → save favorites → plan your week → track your fridge → build a shopping list → add your own. **Requires migration 022 applied** (`supabase_migration_022_onboarding.sql` — adds `profiles.onboarding_dismissed_at`); until it's applied the hook fails its fetch gracefully and the tour simply never shows.
>
> **The five seed accounts are pre-dismissed** (the seed script sets `onboarding_dismissed_at`), so they will NOT show the tour — that's intentional, it keeps test logins tour-free. Exercise the tour one of two ways: **(a)** sign up a brand-new account (its column starts `NULL`), or **(b)** on any existing account, run `UPDATE profiles SET onboarding_dismissed_at = NULL WHERE id = '<user-id>';` in the SQL editor and reload.

- [ ] **Shows for a fresh account** — sign up a new account; on first landing on the home grid (`/`) the centered 6-step overlay appears (step 1 "Tap any recipe")
- [ ] **Steps advance** — *Next* walks all six steps (recipe → favorites → meal plan → fridge → shopping list → add your own); the dot row, glyph, and heading update each step; *Back* appears from step 2 and walks backward
- [ ] **Glyphs match the real controls** — the fridge step's icon matches the home-grid Fridge button and the shopping-list step's icon matches the List button
- [ ] **Final step finishes** — on the last step the primary button reads *Got it*; clicking it closes the tour
- [ ] **Dismiss paths** — Skip (any step), backdrop click, and Escape each close the tour
- [ ] **Stays dismissed** — after any dismissal, reload the page and re-visit `/`: the tour does NOT reappear (the dismissal persisted to `onboarding_dismissed_at`)
- [ ] **Survives re-login** — log out and back in: still no tour (dismissal is server-side, not per-session)
- [ ] **Home route only** — the tour only mounts on `/`; deep-linking straight to `/recipe/:id` or `/profile` on a fresh account does not pop it mid-page
- [ ] **Anonymous never sees it** — browsing signed-out shows no tour on the home grid
- [ ] **Mobile width** — at phone width (375px) the card is centered, readable, and Skip / Back / Next stay tappable

---

## Recipe import checklist (Stage 22)

> Verifies paste-to-prefill import on [CreateRecipe.jsx](../src/components/CreateRecipe.jsx) via [ImportRecipeModal.jsx](../src/components/ImportRecipeModal.jsx) + [recipeImport.js](../src/lib/recipeImport.js). **No migration required** — import is a pure form-filler; saving runs the normal Stage 21 pipeline. Use any test account on `/new`. For a text fixture, paste a recipe shaped like: title line, `Serves 4`, two `For the …:` section lines with `- 2 tbsp olive oil`-style rows under each, an `Instructions` line, then `1.`-numbered steps.

**Entry point**
- [ ] **Create mode only** — `/new` shows **Import…** beside the heading; editing an existing recipe (`/recipe/:id/edit`) shows no import affordance
- [ ] **Open/close paths** — Escape, backdrop click, header `×`, and Cancel all close the modal without touching the form

**Parsing (Preview)**
- [ ] **Sectioned text** — the fixture above previews as `Detected from pasted text: "<title>" — N ingredients in 2 sections, K steps, serves 4`; Fill form is enabled
- [ ] **JSON-LD** — paste a recipe site's `<script type="application/ld+json">` block (view-source, copy the block — or the whole page source; both work) → `Detected from structured recipe data`, with tags picked up from keywords/category/cuisine
- [ ] **Own export** — paste one recipe object (or the whole blob) from Profile → Download my data → `Detected from a Digital Cookbook export`; a multi-recipe blob imports the first with a warning
- [ ] **Failure modes stay in the modal** — empty paste keeps Preview disabled; truncated JSON → "couldn't be read"; a web page with no recipe data → "copy the recipe text itself"; Fill form stays disabled after any error
- [ ] **Warnings surface** — a paste with a `Notes` block reports `Skipped N lines…`; a paste with no steps warns instead of failing

**Filling the form**
- [ ] **Everything lands** — title, description, servings, tags input, section rows with their ingredients (qty strings like `½` intact, units canonicalized, trailing parentheticals in the notes line), steps in order
- [ ] **Private by default** — Make Public is unchecked after fill, and the toast explains it; flipping it back on before Save works
- [ ] **Dirty-form confirm** — type anything first, then import → native confirm appears; declining keeps both the form and the open modal untouched
- [ ] **Save round-trip** — Save the filled form → RecipeDetail renders the sections grouped exactly like a hand-authored Stage 21 recipe
- [ ] **Mobile width** — at phone width (375px) the modal fits, the textarea is usable, and Cancel / Preview / Fill form stay tappable

**File drop + picker (Stage 22 v1.1)** — save the fixtures above as real files first (a sectioned `.txt`, a recipe-site JSON-LD `.json`, an own-export `.json`)
- [ ] **Drag-active state** — dragging a file over the textarea tints it indigo and the helper line reads "Release to import…"; dragging away without dropping clears it
- [ ] **Drop auto-previews** — dropping the `.txt` fixture fills the textarea *and* shows the detected-summary card in one action (no separate Preview click); Fill form is enabled
- [ ] **Picker path (single)** — "choose files" opens the OS dialog filtered to `.txt`/`.md`/`.json`; selecting one fixture behaves identically to the drop (auto-preview); re-choosing the same file re-fires
- [ ] **Picker multi-select** — Ctrl/Cmd- or Shift-clicking 2+ files in the "choose files" dialog routes to batch triage, identical to dropping 2+ (shared `importFiles` dispatch — see *Batch import* below)
- [ ] **Wrong type** — dropping an image/PDF shows the red "Drop a .txt, .md, or .json file." line and leaves the textarea untouched
- [ ] **Multiple files → batch** — selecting/dropping 2+ files opens batch triage (see *Batch import* below), *not* the old take-first-with-warning behavior (removed in v1.2)
- [ ] **Edit-after-drop invariant** — after a drop, editing the textarea clears the summary so Fill form can't apply a stale parse (same as after a manual Preview)
- [ ] **Dictation hint (copy)** — the intro copy names the phone-keyboard mic and the Digital Cookbook export; no behavior to test beyond the words being present

**Batch import (Stage 22 v1.2)** — prepare 3+ recipe files (mix a good sectioned `.txt`, a good export `.json`, and one garbage `.txt`)
- [ ] **Triage list** — dropping/picking 3 files shows the modal triage: two green `✓` rows with summaries, one red `✗` with a skip reason; header reads "3 files — 2 ready to import, 1 skipped"; footer shows Cancel · Back · **Import 2 recipes**
- [ ] **Back** — returns to the paste/textarea view without losing the modal
- [ ] **Start** — Import 2 recipes closes the modal, loads the first, and shows the banner "Batch import — reviewing 1 of 2 · <filename>"; Save button reads **Save & next**
- [ ] **Save & advance** — saving the first recipe loads the second into a clean form (no dirty-form confirm fires), banner advances to "2 of 2", Save button now reads **Save Recipe**; no navigation home between items
- [ ] **Completion** — saving the last recipe navigates home and toasts "Batch import complete — 2 recipes saved."; both appear in the grid, both **private**
- [ ] **Skip** — Skip on an item advances without saving it (not counted); skipping the last finishes the batch with the saved count
- [ ] **Exit batch** — drops the queue but leaves the current recipe on the form (savable by hand as a normal single create)
- [ ] **Failed save mid-batch** — a save error (e.g. offline) keeps the current item loaded and the batch intact for a retry, rather than advancing
- [ ] **Image isolation** — a cover image picked before a batch item does not carry into the next item (applyRecipe clears it)
- [ ] **All-failed guard** — dropping only garbage files disables the **Import** button (nothing to start)

**Import warnings UX (Stage 22 v1.3)** — paste a recipe that triggers warnings (e.g. a title line, `Ingredients`, one ingredient, `Steps`, one `1.` step, then a `Notes` block with 2+ lines; and separately a paste with no steps)
- [ ] **Banner appears** — after Fill form, an amber **"Import notes"** banner shows at the top of the form listing the warnings (⚠ per row); a clean import shows no banner
- [ ] **Hybrid staleness** — with a "No steps detected" note showing, add a step → the note disappears; same for no-title (type a title) and no-ingredients (add an ingredient); placement/skipped notes do **not** vanish on unrelated edits
- [ ] **Recover skipped text** — the "Skipped N lines under a notes/nutrition heading" row has **View** (expands the exact skipped text) and **Add to description** (appends it after existing description text, then the row disappears with a toast)
- [ ] **Add-to-description append** — if the description already had content, recovery appends after a blank line rather than overwriting
- [ ] **Dismiss all** — the banner's "Dismiss all ✕" clears it; re-importing brings a fresh banner (no stale dismissal)
- [ ] **Batch stacking** — in a batch with a warned item, the indigo batch banner and amber notes banner both show, stacked and distinct; advancing swaps the notes to the next item's
- [ ] **Batch triage expand** — in the modal triage, clicking a file's `⚠ N warnings` expands the messages inline (`▾`/`▴`)
- [ ] **multi-recipe suppressed** — importing one recipe from a multi-recipe export shows the "N recipes — imported the first" note in the modal preview but **not** in the form banner

---

## Allergen / dietary authoring checklist (Stage N)

> Verifies Stage N item 1 — author-declared allergen/dietary chips on [CreateRecipe.jsx](../src/components/CreateRecipe.jsx), backed by [src/lib/dietaryTags.js](../src/lib/dietaryTags.js). **Requires migration 025 applied** (`supabase_migration_025_allergen_dietary.sql` — Dashboard → SQL Editor); `allergens`/`dietary` are in the write path, so until it's applied saving a recipe fails with a missing-column error (read path is safe — existing recipes just show no chips selected). Signed-in only; use any test account on `/new`. The filter/consumer side (modal, indicator, safety banner) is separate later items and not covered here yet.

**Authoring (create mode)**
- [ ] **Groups render** — below Tags, an **Allergens** group shows all 12 canonical chips (Dairy … Alcohol) with the "never guessed from your ingredients" hint, and a **Dietary** group shows Vegetarian / Vegan
- [ ] **Toggle on/off** — clicking an allergen chip turns it **danger-red** (white text); clicking a dietary chip turns it **green**; clicking again deselects back to the paper outline; multiple selections coexist
- [ ] **Save persists** — select a few allergens + one dietary, fill the rest of the form, Save → no error (confirms migration 025 applied); the values write to `recipes.allergens` / `recipes.dietary`
- [ ] **Keyboard / a11y** — chips are reachable by Tab and toggle on Enter/Space; each carries `aria-pressed` reflecting its state

**Edit mode**
- [ ] **Hydration** — open an existing recipe's `/recipe/:id/edit` → the previously-saved allergen/dietary chips come back pre-selected (from the `recipeToEdit` prop)
- [ ] **Round-trip** — change a selection, Save, re-open the editor → the change stuck

**Import interaction**
- [ ] **Imports declare nothing** — Import a recipe (paste or file); the allergen/dietary groups stay empty (imports never carry allergens — the author must declare), even if the imported prose mentions nuts/dairy
- [ ] **Batch reset** — in a batch import, advancing from an item where you selected chips to the next item clears them (no bleed-through from `applyRecipe`)

**Mobile**
- [ ] **Phone width (375px)** — the chip rows wrap cleanly, each chip is a comfortable tap target, and the selected-state colors are unmistakable

---

## Dietary filter modal checklist (Stage N)

> Verifies Stage N item 2 — the home-grid allergen/dietary filter modal ([DietaryFilterModal.jsx](../src/components/DietaryFilterModal.jsx)) over [useDietaryFilter.js](../src/hooks/useDietaryFilter.js). **No migration or auth required** — selection is localStorage-only (`cookbook.dietaryFilter`) in this item; the grid isn't filtered yet and signed-in profile sync is deferred to the Filter-behavior item. Works anonymously on `/`.

**Trigger + modal**
- [ ] **Trigger placement** — a **Filters** button (funnel icon) sits in the action row between Fridge and List
- [ ] **Opens** — clicking it opens a modal with a `✦ Dietary filters` heading and two groups: **Exclude allergens** (12 chips) and **Require dietary** (Vegetarian / Vegan)
- [ ] **Toggle** — clicking an allergen chip turns it **rose-dark**; a dietary chip turns it **rust**; clicking again deselects to the paper-shade outline; `aria-pressed` reflects each
- [ ] **Footer CTA** — reads **Done** with nothing selected, **Apply N filters** once any chip is on; **Clear all** is disabled at zero and deselects everything when clicked
- [ ] **Trigger badge** — a rust count badge appears on the Filters button showing the number of active exclusions + requirements; gone when zero

**Persistence + a11y**
- [ ] **Persists** — select a couple chips, reload the page → the selections and the badge count survive (localStorage)
- [ ] **Close paths** — Escape, backdrop click, and the header `×` all close the modal; focus returns to the Filters trigger on close
- [ ] **Mobile width (375px)** — the modal fits, chip rows wrap, chips and footer controls stay tappable

> Note: with chips selected, the home grid does **not** filter yet — that's the next item. This checklist only covers selection + persistence + the modal shell.

---

## Dietary filter behavior checklist (Stage N)

> Verifies Stage N item 3 — the filter actually narrowing the grid, profile sync, and the view refresh. **Requires migrations 025 AND 026 applied** (`_025_allergen_dietary` + `_026_recipes_with_counts_allergens`). 026 matters only for the likes-sort path — without it, sorting by likes with an allergen exclusion active can under-filter. The default (date) sort reads the base table and is safe either way. Seed recipes have empty `allergens`/`dietary` until you author some, which is what makes the require-Vegan check below empty the grid.

**Grid filtering (anon, `/`)**
- [ ] **Require empties correctly** — open Filters → **Require dietary: Vegan** → close: the grid empties to a **"No recipes match your dietary filters"** state with an **Open filters** button (assuming no seed recipe declares `vegan` dietary)
- [ ] **Exclude doesn't over-filter** — clear Vegan, **Exclude allergens: Dairy** → close: all recipes remain (no seed recipe declares the dairy *allergen*, so none are excluded) — confirms exclusion keys on declared allergens, not tags/ingredients
- [ ] **Real data** — author (or edit) a recipe as **Vegan** + **contains Peanuts** (item-1 chips), then: requiring Vegan shows it; excluding Peanuts hides it
- [ ] **AND-composition** — with a tag search or fridge basket active, adding a dietary filter narrows further (a recipe must pass all active filters); clearing one widens back
- [ ] **Pagination pauses** — with a dietary filter active the infinity-scroll sentinel doesn't fire (same as an active basket/search); clearing it resumes loading

**Profile sync (signed-in)**
- [ ] **Write-through** — signed in, select a couple of chips → they persist to `profiles.allergen_exclusions` / `dietary_requirements` (survives a hard reload without relying on localStorage)
- [ ] **Pre-population** — sign in on a second browser / cleared-localStorage session → the modal opens with your saved prefs already selected (profile is the cross-device source of truth)
- [ ] **No clobber on load** — a fresh signed-in load does NOT reset saved prefs to empty (the hydration gate holds the write-through until the profile read resolves)
- [ ] **Anon stays local** — signed out, selections persist via localStorage only; no profile write is attempted

**Likes-sort safety (needs migration 026)**
- [ ] **View exposes the columns** — switch Sort to **Most liked** with an allergen exclusion active on a recipe that declares that allergen → it stays hidden (before 026 it would leak through because the view returned no `allergens`)

---

## Active-filter indicator checklist (Stage N item 4)

> Verifies the persistent, non-silent active-filter banner ([DietaryFilterIndicator.jsx](../src/components/DietaryFilterIndicator.jsx)). No migration/auth needed — reads the same `useDietaryFilter` state as the modal. Works anonymously on `/`.

- [ ] **Appears on activation** — with no filter, no banner shows; select any allergen/dietary chip → a rose-tinted banner appears in the grid header below the action row
- [ ] **Named chips** — the banner reads **⚠ Excluding** + your allergen chips (rose-dark) and/or **Requiring** + your dietary chips (rust); it names them, not just a count
- [ ] **Shows even when the grid is empty** — require Vegan (empties the grid): the banner AND the empty state are both visible (a filter that hides everything still explains itself)
- [ ] **Per-chip dismiss** — clicking a chip's `×` removes just that filter (banner updates, grid re-filters, localStorage syncs); the others stay
- [ ] **Clear all** — the banner's Clear all removes every filter, hides the banner, restores the grid, and clears the trigger badge
- [ ] **Screen reader** — the banner is `role="status"` `aria-live="polite"`; changing the filter announces the new exclusion/requirement set (silent filtering is the antipattern)
- [ ] **Mobile width (375px)** — the chip runs wrap cleanly and each `×` stays a comfortable tap target

---

## Recipe-detail safety banner checklist (Stage N item 5)

> Verifies the direct-link allergen warning ([RecipeAllergenWarning.jsx](../src/components/RecipeAllergenWarning.jsx)) on RecipeDetail. **Needs a recipe that declares an allergen** (author one via item-1 chips), and that same allergen excluded in your filter. No migration beyond 025.

- [ ] **Warns on conflict** — exclude Peanuts in the filter, then open (by direct URL or card) a recipe the author flagged as containing peanuts → a rose-dark banner shows *above the title*: "⚠ This recipe contains Peanuts. You've excluded peanuts in your filters."
- [ ] **No false positive** — with Peanuts excluded, open a recipe that does NOT declare peanuts → no banner (the exclusion being active isn't enough; the recipe must actually declare it)
- [ ] **Dismiss persists per recipe** — dismiss the banner (`×`) → it's gone; reload that recipe → still gone (sessionStorage). Open a *different* conflicting recipe → it warns again (dismissal is per-recipe, not global)
- [ ] **Fresh session re-warns** — close the tab / clear sessionStorage, reopen the dismissed recipe → the banner returns
- [ ] **Screen reader** — the banner is `role="alert"` and is announced on load without focusing it
- [ ] **Not in print/PDF** — Print or Download PDF from a warned recipe → the banner does not appear in the output (`.no-print`)

---

## Notification refresh checklist (Stage 20 §1.5)

> Verifies [useNotifications](../src/hooks/useNotifications.js) refetches on tab-return so a long-open session doesn't show a stale bell. Needs migration 012 applied and two accounts: a **follower** (with `notify_on_new_recipe = TRUE`) signed in in this tab, and an **author** the follower follows. Realtime is deferred by design — the bell does *not* update while the tab stays focused; the refresh is the tab-return moment.

- [ ] **Stale-while-focused (baseline)** — as the follower, note the bell's unread count. In a *separate* browser/profile, publish a new public recipe as the author. Back in the follower tab *without leaving it*, the bell does **not** change — confirms there's no live channel (expected).
- [ ] **Refresh on tab-return** — switch to another browser tab (or another app so the tab is hidden), then switch back. The bell now reflects the new notification — `visibilitychange → visible` fired the refetch, no full reload needed.
- [ ] **No refetch on leave** — switching *away* from the tab does not fire a query (only `visible` transitions do); harmless either way, but confirms the guard.
- [ ] **Anonymous no-op** — signed out, switching tabs does nothing (the effect early-returns when `userId` is null) and logs no errors.
- [ ] **Listener cleanup** — sign out (or navigate such that the App unmounts the hook's owner); no "setState on unmounted" warnings, and toggling tab visibility afterward triggers no stray notification queries (listener removed on cleanup).

---

## Admin AAL2 enforcement checklist (migration 027, `aal-hardening`)

**Gated on migration 027 being applied.** Before it lands, every box below behaves as it did prior to this change (admin actions succeed at AAL1).

Requires an admin account with a verified TOTP factor. "AAL1 session" = sign in with email + password and do **not** complete the MFA challenge. "AAL2 session" = complete the challenge from RecipeDetail's Admin moderation block or the Profile Security tab.

**Destructive paths must refuse at AAL1**
- [ ] AAL1 admin, someone else's recipe → the Admin moderation block shows the MFA challenge, not the Delete button (unchanged from Stage 16)
- [ ] AAL1 admin, someone else's comment → **"Delete (admin)" is not offered**. Only the author's own comments show a Delete control.
- [ ] AAL1 admin, own comment → Delete still works. Owner paths are unaffected by migration 027.
- [ ] AAL2 admin, someone else's comment → "Delete (admin)" appears and removes the comment; refresh confirms it stayed deleted.

**The silent-failure guard** (the reason `deleteComment` gained `.select('id')`)
- [ ] Elevate to AAL2, open a recipe with another user's comment, then let the session drop back to AAL1 (sign out and back in without challenging, in a second tab) and click "Delete (admin)" from the stale render → the comment reappears and a toast reads "…your session may need re-verifying." It must **not** silently vanish and then return on refresh.

**RPC-layer enforcement — bypass the UI entirely.** This is the check that proves the gate is server-side. From the browser console on an AAL1 admin session:
- [ ] `await supabase.rpc('admin_delete_user', { target_id: '<some other user id>' })` → returns an error containing `requires a verified MFA session (aal2)`. Before migration 027 this succeeded.
- [ ] `await supabase.from('comments').delete().eq('id','<another user's comment id>').select('id')` → returns `data: []` (policy denied, zero rows), not a deleted row.
- [ ] Repeat both on an AAL2 session → both succeed.

**Non-destructive paths must stay usable at AAL1**
- [ ] AAL1 admin can still open `/admin/reports` and read the queue (the page's own Stage 16 MFA gate still applies to the UI; the underlying SELECT policy is unchanged)
- [ ] AAL1 admin can still change a report's status — `"Admins can update any report"` was deliberately left at `is_admin()` only
- [ ] AAL1 admin can still view private recipes (migration 009 visibility policies unchanged)

**`bootstrap_admin()` is gone**
- [ ] `await supabase.rpc('bootstrap_admin')` → errors with "Could not find the function" / 404. It must not exist for any caller.
- [ ] Confirm in SQL Editor: `select proname from pg_proc where proname = 'bootstrap_admin';` returns zero rows.

---

## Crash backup checklist (Stage 23a)

> Verifies CreateRecipe's on-device backup ([recipeFormSnapshot.js](../src/lib/recipeFormSnapshot.js) + the wiring in [CreateRecipe.jsx](../src/components/CreateRecipe.jsx)). Client-only, with no migration. Use any test account. The key is `cookbook.recipeEdit:<userId>:new` on `/new` and `…:<recipeId>` in edit mode (DevTools → Application → Local Storage). "Wait a second" means the ~1s debounce.

**Create (`/new`)**
- [ ] **Refresh** — type a title, two ingredients and a step, wait a second, then refresh. The banner reads *"Unsaved changes from less than a minute ago on this device"* and the form is still **blank** (no auto-restore). **Restore** brings back every field, including sections, notes, timers, tags, allergen/dietary chips, servings, the visibility toggle and the column layout.
- [ ] **Discard** — refresh again and tap **Discard**. The banner goes, the form stays blank, and the key is gone.
- [ ] **Back-swipe / logo tap inside the debounce** — type a word and *immediately* tap the logo (or swipe back). Return to `/new`: the banner offers that word (the unmount flush, not the timer, saved it).
- [ ] **Phone: photo-picker tab discard** (Android Chrome is the likeliest to discard) — on a long form, tap the cover or a step photo picker, open the camera and take a while, or open several heavy apps until the tab reloads on return. The banner offers the form, and its second line names the photos to re-attach (*"Re-attach the cover photo and the photo for step 2 …"*). Photos aren't restored, so re-pick them.
- [ ] **Error-boundary reload** — force a render crash (e.g. throw from a component in dev) after typing, then tap **Reload the page** on the error card. The banner offers the form.
- [ ] **Cancel** — on a changed form, **Cancel** asks *"Discard this recipe? …"*. Dismiss: you stay, and nothing changes. Accept: you leave, and the key is gone. On a pristine form, Cancel leaves without asking.
- [ ] **Save clears it** — Save a recipe. The key is gone, and opening `/new` shows no banner.
- [ ] **Typing with the banner open** — with a backup waiting, ignore the banner and type a different title. After a second the key holds the *new* title, and the banner is still there. **Restore** now asks *"Replace what you've entered with the backup from …?"* first.
- [ ] **Batch import** — mid-batch, refresh. The banner offers the item you were reviewing (the queue itself isn't backed up, by design). Finishing a batch, by saving or skipping the last item, leaves no key behind.

**Edit (`/recipe/:id/edit`)**
- [ ] **Open is not an edit** — open your recipe's edit screen and wait. No key is written, and there's no banner.
- [ ] **Refresh mid-edit** — change the title and a step, wait a second, then refresh. The banner appears **after** the recipe finishes loading, and Restore applies your edits on top of the loaded ingredients and steps (stored step photos still show).
- [ ] **Undo back to the original** — change the title, wait, then type it back exactly. The key disappears.
- [ ] **Recipe-scoped** — with a pending edit backup on recipe A, open recipe B's edit screen: no banner. `/new` doesn't offer A's edits either.
- [ ] **Delete clears it** — leave an edit backup on a recipe, then delete the recipe from its detail page. Its key is gone.

**Isolation & resilience**
- [ ] **User-scoped** — leave a backup on `/new` as account A, sign out, and sign in as account B on the same browser. `/new` shows no banner for B. Sign back in as A and the banner is there.
- [ ] **Private mode / no storage** — Safari private window (or block site data): the editor works normally, with no errors, no banner and nothing saved.
- [ ] **Corrupt entry** — set the key's value to `{not json` in DevTools and reload. No banner, the key is dropped, and the editor works.

---

## Drafts checklist (Stage 23b)

> Verifies recipe drafts: migration 029 plus the editor, Profile and RecipeDetail wiring. **Apply migration 029 first**: the 23b client filters on `published_at`, and preview shares the production database. Use two accounts, **A** (the author) and **B**, where B follows A with new-recipe notifications on. The smoke suite's `drafts` spec covers the single-account flows against the stub; this list is for what the stub can't check (row-level security, notifications, real storage) and for the phone.

**Saving a draft**
- [ ] **Pristine form** — on `/new`, **Save draft** is disabled until something is typed.
- [ ] **Title only** — type just a title and tap **Save draft**. The toast reads *"Draft saved. It's under Drafts on your profile."*, you land on the Drafts tab, and the draft is listed as *Started today*. The home grid doesn't show it.
- [ ] **Nothing required** — clear the title, add one ingredient, and Save draft. It saves (Save draft skips the required fields) and is listed as *Untitled draft*.
- [ ] **With photos** — a draft with a cover photo and a step photo keeps both when you reopen it.
- [ ] **Cancel copy** — on a changed `/new`, Cancel asks *"… will be lost. (Save draft keeps it for later.)"*. On a changed draft it asks *"Discard your unsaved changes to this draft? (Save draft keeps them.)"* and, accepted, goes back to the Drafts tab.
- [ ] **The nudge** — with a draft saved, `/new` shows *"You have 1 draft in progress. See your drafts"*, and the link opens the Drafts tab.
- [ ] **Not on a published recipe** — editing a published recipe shows no Save draft button.

**Who can see a draft** (the stub has no RLS, so these are manual)
- [ ] **Another account** — as B, open A's draft by its `/recipe/<id>` link: *Recipe not found*. It isn't on the grid, in search, on A's author page, in B's Following phonebook or in any rail, even if the draft's toggle is Public.
- [ ] **Signed out** — the same link signed out: *Recipe not found*.
- [ ] **Admin** — an admin account can't open A's draft either (moderation is about what others can see).
- [ ] **No notification yet** — B has no notification for the draft.

**Finishing it**
- [ ] **Continue** — the Drafts tab's Continue opens the editor with the heading **Edit Draft** and the dashed Draft chip. Save draft stays disabled until you change something.
- [ ] **Keep editing** — change a step and tap Save draft: it stays a draft, with the change saved.
- [ ] **Publish** — tap **Save Recipe**. The toast reads *"Recipe published!"*, the recipe is **first** on the grid under Newest (even though it was started days ago), and it's in A's My Recipes.
- [ ] **Notification** — B gets one new-recipe notification for it. Edit and save the recipe again: no second notification.
- [ ] **Private draft** — publish a draft whose toggle is Private: it's in A's My Recipes, not on B's grid, and B gets no notification.
- [ ] **No way back** — the published recipe's editor shows no Save draft button.

**Test-cooking a draft**
- [ ] **The page** — open a draft from the Drafts tab. It shows the Draft chip and *"Only you can see this recipe until you publish it."*; **Edit Draft** / **Delete Draft**; and **← Back to Drafts**, which goes back to the tab.
- [ ] **Kitchen tools work** — Start cooking, Timer, a step's timer, Book layout, PDF (the PDF shows the Draft chip), Add to meal plan and Add to shopping list all work.
- [ ] **Social tools are gone** — no like, bookmark, share, Add to cookbook, report, rails or comments.
- [ ] **History** — the Recipe History drawer doesn't list the draft after you've opened it.

**Deleting**
- [ ] **From the Drafts tab** — Delete asks *"Delete the draft "…"? This can't be undone."*. Accepted, the row goes and the toast reads *"Draft deleted."*.
- [ ] **From its page** — Delete Draft asks *"Delete this draft? This can't be undone."* and returns to the Drafts tab.
- [ ] **Backup goes too** — leave an unsaved edit on a draft (the 23a backup), then delete the draft from the Drafts tab. Its `cookbook.recipeEdit:<userId>:<draftId>` key is gone.

**Batch import**
- [ ] **Draft & next** — import 3 files. On the first, the dashed button reads **Draft & next**: tap it and the second loads. Save & next the second, then Save Recipe the third. The toast reads *"Batch import complete — 2 recipes saved, 1 draft kept for later."* and you land on the Drafts tab with the first recipe there.
- [ ] **Skip the last** — in a batch where you drafted one item, Skip the last item: the toast counts the draft and you land on the Drafts tab.

**Phone (≤640px)**
- [ ] **Editor buttons** — on `/new` the action row is Cancel and Save draft side by side, with Save Recipe full width below; no label breaks onto two lines.
- [ ] **Drafts tab** — each row's Continue and Delete are full-height tap targets and stay inside the row, even on a 360px-wide phone, and a long title wraps instead of overflowing.

---

## Automated tests (Vitest)

Logic in `src/lib/` is unit-tested with Vitest — no browser, no Supabase, no mocks (the one impure module, `authRedirect`, gets stubbed globals instead). Run the suite with:

```bash
npm test
```

**385 specs across 20 files**, all colocated as `src/lib/<name>.test.js` (the dragSortCore/shoppingListCore convention). Covered: `dragSortCore`, `shoppingListCore`, `ingredientSections`, `dialGeometry`, `recipeImport`, `dietaryTags`, and — added in the Stage 20 §3.1 sweep — `scaleQuantity`, `parseQuantity`, `parseDuration`, `week`, `measurementUnits`. The mobile-IME fix added `imeComposition` plus `repairReversedUnit` specs in `measurementUnits.test.js`; the mobile ingredient rework added `appendFraction` specs to `parseQuantity.test.js` and unit-group / `COMMON_UNITS` / `isCanonicalUnit` specs to `measurementUnits.test.js`; the step-timer work added `previewDuration` specs to `parseDuration.test.js` and `dialCanRepresent` specs to `dialGeometry.test.js`; the first-load tap fix added `pendingToggles` (the overlay that keeps a bookmark, like or follow tapped during the first load); the App.jsx split (Stage 20 §2.1) moved the home grid's search and fridge-basket matching into `recipeSearch` and pinned them; Stage 23a added `recipeFormSnapshot` (30 specs for the crash backup's serialize / validate / restore path); step dictation added `dictation` (37 specs for the availability, error-code and empty-session rules); the stubbed-globals exercise added `authRedirect` (9 specs), the suite's first impure module: it stubs `import.meta.env` and `window.location` with `vi.stubEnv` / `vi.stubGlobal` and undoes both in `afterEach` (see [teachings/testing-with-stubbed-globals.md](./teachings/testing-with-stubbed-globals.md)); Stage 23b added `recipeDrafts` (18 specs for the draft test, the untitled-draft fallback, the *Started …* line across calendar days and time zones, and the batch summary). CI runs `npm test` and fails the build on red. The approach, and how to add specs for a new pure function, is written up in [teachings/testing-pure-functions.md](./teachings/testing-pure-functions.md).

These are *unit* tests of pure functions only. The core journeys get a browser-level pass from the smoke suite below; everything else about component and hook behavior is still exercised by the manual checklists above.

---

## End-to-end smoke suite (Playwright)

*Stage 20 §3.2.* A small Playwright suite in [e2e/](../e2e/) drives the **production build** through the app's core journeys, once on a desktop viewport and once on a phone (Pixel 7). It's a safety net for refactors like the App.jsx split, not a replacement for the checklists above. Run it with:

```bash
npx playwright install chromium   # once per machine
npm run test:e2e
```

**Hermetic by design.** [playwright.config.js](../playwright.config.js) builds the app into `dist-e2e/` with `VITE_SUPABASE_URL=https://stub.supabase.co`, serves it with `vite preview` on port 4180, and every test installs [e2e/support/supabaseStub.js](../e2e/support/supabaseStub.js) before the page loads. The stub answers PostgREST, Auth and Storage from in-memory tables seeded by [e2e/support/fixtures.js](../e2e/support/fixtures.js) (three accounts, one of them an admin with an authenticator app set up, and three recipes; a fresh copy per test), and aborts any other off-origin request. So there are no secrets in CI, no network, and nothing can touch the shared Supabase project, which matters because there is only one database (see "Environments" above). The suite never reuses a running server: a `npm run preview` left open serves a build pointed at the real project.

**What it covers** (36 specs, run on both projects: 72 runs in about a minute, build included):

| Spec | Journey |
|---|---|
| `browse` | An anonymous visitor sees the grid and opens a recipe; a recipe deep link renders and survives a reload |
| `recipe-tools` | On a recipe page: "Set a timer" opens the sheet and a preset starts a timer; a step's timer button starts one named after the step; signed in, a new cookbook is created with the recipe in it; an admin with two-factor set up is asked for a code, and the code unlocks the moderation tools |
| `auth` | Sign in through the form; a wrong password shows the error and stays signed out; signed-out visitors are sent home from every protected page; signed in, each of the six (`/new`, `/bookmarks`, `/profile`, `/profile/following`, `/plan`, `/recipe/:id/edit`) shows its own heading on a deep link and after a reload, and the edit page loads the right recipe |
| `feed` | With 60 recipes (three pages), scrolling keeps loading pages after a trip to a recipe and back, and after a search is cleared |
| `session` | Signed in, with 60 recipes: a visit loads the grid's first page once, and the grid keeps the pages it has loaded after a trip to a recipe and back and after a tab switch; an unsaved profile edit survives a tab switch |
| `create` | New Recipe, fill title, one ingredient and one step, Save: it's on the grid, and the stub holds the recipe, ingredient and step rows |
| `sort` | With the grid sorted by Most liked, saving a new recipe and deleting one each bring you back to the grid in that order |
| `shopping` | Add a recipe's ingredients to the shopping list, remove the recipe, then Undo |
| `bookmarks` | Bookmark a recipe from its page, and it's on My Bookmarks |
| `toggles` | A bookmark, a like and a follow, each tapped while the stub holds the first load of your own bookmarks, likes or follows open, stay tapped once that load answers |
| `drafts` | Save draft is off on an empty form, keeps a title-only recipe off the grid and lands on the Drafts tab; `/new` points to drafts in progress; a draft's page keeps cooking mode, the timers, PDF and the meal plan but has no like, bookmark, share, cookbook, comments or rails, and Back returns to the tab; Continue opens **Edit Draft** and Save Recipe publishes it to the top of the grid; on a 360px phone a draft's buttons stay inside its row; Delete removes it from the tab |

**It has caught real bugs**, each fixed with the spec that pins it (all under ROADMAP, "Ad-hoc polish"):

- Reloading or pasting a link to any protected page (`/new`, `/bookmarks`, `/profile`, `/profile/following`, `/plan`, `/recipe/:id/edit`) while signed in bounced to the home page, because those routes decided before `getSession()` had restored the session. They now wait for the `sessionLoaded` sentinel first, and the edit page also waits for its own recipe fetch. The `auth` spec pins both. It checks each page's heading rather than only its URL, because a URL check can pass in the instant before a redirect fires.
- A bookmarks spec that failed now and then was a real race: a tap during the first load of your bookmarks, likes or follows was undone on screen when that load answered. The hooks now lay such taps over the answer, and the `toggles` spec reproduces the race every time by holding the load open.
- Infinite scroll stopped after a trip to a recipe and back, or after clearing a search (`feed`).
- Every navigation and every return to the tab reloaded the home grid: skeletons, then page one again, so you lost your place. A signed-in visit loaded page one four times, and a tab switch wiped an unsaved profile edit (`session`).
- Saving or deleting a recipe brought the grid back newest-first while the sort menu still showed your choice (`sort`). The reloads in the previous item hid this one: they happened to run in the right sort.

**What the stub doesn't do.** RLS (it returns whatever the filters select, so RLS stays a SQL check, and who can see a draft is in the Drafts checklist above), `or=` filters (search), realtime, RPCs (they return `null`), MFA enrollment (it can challenge and verify a factor already on a fixture account, with `TOTP_CODE`), and real Storage (every object is a 1×1 PNG). A spec that needs one of these should extend the stub, never reach the network. One database rule it does copy: `recipes.published_at` is stamped as migration 029 stamps it (now on insert unless the row is sent as a draft, now when a draft is published, never changed once set).

**Adding a spec.** Import `test` and `expect` from [e2e/support/test.js](../e2e/support/test.js), not from `@playwright/test`, so the stub is always installed. `test.use({ signedInAs: USERS.ada })` starts a test signed in (the session is put in localStorage before the app boots, and again on every load, so don't reload a test that signs out); the `stub` fixture exposes `stub.tables` for asserting writes, `stub.requests` for debugging, `stub.gridPageOffsets()` for the home grid's page loads, and `stub.delay(table, ms)` to hold a table's GET answers. A held answer is computed when the request arrives, so like a real read it misses writes made while it's held. `fillerRecipes(n)` from fixtures.js adds recipes for specs that page through the grid, `draftTables()` adds one of Ada's drafts with an ingredient and a timed step, and `session.spec.js` shows how to fake a tab switch. Prefer role and label locators, and seed what a spec needs in fixtures.js.

**In CI**, the `e2e` job in [ci.yml](../.github/workflows/ci.yml) runs it on every pull request and push to `main`. When it fails, the job uploads the HTML report, with a trace for each failed test, as the `playwright-report` artifact: unzip it and run `npx playwright show-report <folder>`.

---

## Future testing notes

Areas to flesh out as the app matures:

- **Wider E2E coverage** — the smoke suite above covers sign-in, the protected pages, create and delete, the grid's paging and sort, the shopping list, bookmark, like and follow taps, timers, adding a recipe to a new cookbook, unlocking the admin tools, and saving, finishing and deleting a draft. Still manual: signup and password reset, MFA enrollment, editing a recipe's contents, comments, the cookbook pages, the meal plan, cooking mode, import, and the admin actions themselves. Add specs as those areas change, extending the stub as needed.
- **RLS verification** — a small script that hits the Supabase REST API as an anonymous client and confirms private recipes are not leaked.
- **Storage privacy** — once the `recipe-images` bucket privacy gap from [DATABASE_DECISIONS.md](./DATABASE_DECISIONS.md) is addressed, add a check that confirms private recipes' covers aren't fetchable without auth.
- **Mobile snapshot tests** — once enough UI is settled, screenshot the grid at common breakpoints to catch unintended layout regressions.
