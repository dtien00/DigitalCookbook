# Shopping-list provenance — how it works

*Taught: 2026-08-28 · Source: Stage N+2c (PRs #64 + #66); `src/lib/shoppingListCore.js` first added in cdb0645 · Patterns: provenance / data lineage · derived state over a source of truth · idempotent keyed upsert*

## The problem

The shopping list is a *merge*: "2 cups flour" on the list might come from Pancakes **and** Waffles at once. A naive merge throws the origins away and just stores the total. But the UI needs to do three things a bare total can't support — pull one recipe back out (keeping flour the *other* recipe still needs), highlight "which rows did Waffles contribute?", and undo a deletion exactly. All three require knowing **where each part of the total came from**. That "where did this come from" metadata is *provenance*, and this feature is built around keeping it.

## How it works

The whole engine is a pure, React-free module — [`src/lib/shoppingListCore.js`](../../src/lib/shoppingListCore.js) — with **zero imports**. That's deliberate: it means the merge/removal arithmetic is exercised entirely with plain data in [`shoppingListCore.test.js`](../../src/lib/shoppingListCore.test.js), no renderer, no DOM. React and `localStorage` only enter one layer up, in the hook.

**The two shapes** ([shoppingListCore.js:8‑20](../../src/lib/shoppingListCore.js)) are the key to everything:

- A `Source = { recipeId, recipeTitle, quantity, notes, addedAt }` is *one recipe's contribution* to one ingredient. `recipeTitle` is **denormalised at add time** ([:84‑94](../../src/lib/shoppingListCore.js)) so a chip keeps its label even after the source recipe is later edited or deleted — the list is a snapshot, not a live join.
- A `ShoppingItem = { id, name, unit, quantity, notes, sources: Source[] }`. The comment on [:17‑20](../../src/lib/shoppingListCore.js) states the invariant plainly: **`sources` is the source of truth; `quantity` and `notes` are denormalised** (sum of the source quantities; first source's note). Every function that touches `sources` must re-derive those two fields.

**Adding a recipe** — `addRecipe(list, recipeId, recipeTitle, incomingItems)` ([:101‑130](../../src/lib/shoppingListCore.js)):
1. First line of the loop body strips any *existing* sources from this same `recipeId` by calling `removeRecipe` ([:106](../../src/lib/shoppingListCore.js)). This is the **replace-not-stack** rule: re-sending Pancakes overwrites its old contribution instead of double-counting it. That single line is what makes "Build shopping list from plan" idempotent.
2. Each incoming ingredient is cleaned ([:44‑57](../../src/lib/shoppingListCore.js)) and turned into a `Source`. It either folds into an existing row whose `keyOf` (name+unit, case-insensitive — [:31‑33](../../src/lib/shoppingListCore.js)) matches, appending a source, or starts a new row.
3. Either way the row is passed through `recompute` ([:80‑82](../../src/lib/shoppingListCore.js)), which recalculates `quantity` via `sumQuantity` ([:61‑67](../../src/lib/shoppingListCore.js)) and `notes` via `deriveNotes` ([:71‑76](../../src/lib/shoppingListCore.js)) from the new source list.

Units that don't match stay separate rows ([:27‑30](../../src/lib/shoppingListCore.js)) — "2 cups" + "200 g" can't be summed without a conversion table that doesn't exist, so the list never invents a wrong total.

**Removing a recipe** — `removeRecipe(list, recipeId)` ([:144‑173](../../src/lib/shoppingListCore.js)) is where provenance earns its keep. For each row it splits the sources into `mine` (this recipe's) and `remaining` (everyone else's). If nothing remains, the row is *dropped*; if others contributed, the row is *kept and reduced* — sources stripped, then `recompute`d so the displayed total shrinks to what's left. It returns `{ list, removed }` where `removed` is a full snapshot of the contribution — which is *exactly* the payload `addRecipe` needs to undo the deletion. Remove and add are inverses because both speak in `Source`s.

**Reading provenance back out** — `recipesInList(items)` ([:216‑249](../../src/lib/shoppingListCore.js)) walks every row's sources and rolls them up into one entry per distinct `recipeId`, counting how many rows each recipe appears in (a recipe contributing twice to one row counts that row once — [:219](../../src/lib/shoppingListCore.js)), sorted by earliest `addedAt` for stable chip order. This is the data behind the **"Recipes in this list" chip bar**.

**Migrating old data** — `normalizeStored` ([:179‑208](../../src/lib/shoppingListCore.js)) reads the persisted JSON. Rows written *before* provenance existed have no `sources` array; [:203‑205](../../src/lib/shoppingListCore.js) synthesises a single unattributed source (`recipeId: null`) so they still render and stay individually removable — they just don't group under a chip. This is how a data-model change ships without breaking every user's saved list.

**Where it hooks into React** — [`src/hooks/useShoppingList.js`](../../src/hooks/useShoppingList.js) is a thin `localStorage` + `setState` wrapper around those pure functions. Two details worth noticing: the refs-mirror-state trick ([:76‑79](../../src/hooks/useShoppingList.js)) lets the action callbacks stay stable (empty deps) yet read current values and *return* the new undo entry; and an effect auto-prunes a recipe's undo entry once that recipe is back on the list ([:91‑101](../../src/hooks/useShoppingList.js)) so undo can't double-apply.

**Where it hooks into the UI** — [`ShoppingList.jsx`](../../src/components/ShoppingList.jsx) calls `recipesInList` in a `useMemo` ([:158](../../src/components/ShoppingList.jsx)), renders the chip bar ([:383‑424](../../src/components/ShoppingList.jsx)), and highlights rows by testing each row's sources against the active chip — `isRowActive` ([:171‑172](../../src/components/ShoppingList.jsx)) is a one-liner *only because* the provenance is right there on the row. [`MealPlan.jsx`](../../src/components/MealPlan.jsx) is the other producer: "Build shopping list from plan" ([:120‑149](../../src/components/MealPlan.jsx)) calls `addRecipe` **once per distinct recipe**, so each planned recipe lands as its own provenance source.

## Dependencies, and what each is doing for you

- **(none — the core module)** — `shoppingListCore.js` imports nothing. The entire provenance engine is pure JavaScript: `Array.filter/map/reduce`, `Map`, `Set`. That's the point of splitting it out — no library is doing the lineage bookkeeping *for* you, so there's nothing to un-learn if you rebuild it elsewhere. The independence is already yours.
- **Web Crypto `crypto.randomUUID()`** (platform API) — stable per-row `id`s so React keys and undo references survive re-renders ([:35‑40](../../src/lib/shoppingListCore.js)). Without it: the included fallback `sl_${Date.now()}_${random}` — fine for a local list, but hand-rolled uniqueness is only "probably unique," which is why the real UUID is preferred when present.
- **Web Storage `localStorage`** (platform API, used in the hook) — persistence across reload and the anon→signed-in transition; the list belongs to the *device*, not the session ([useShoppingList.js:12‑16](../../src/hooks/useShoppingList.js)). Without it: IndexedDB (more code, async) or a server round-trip (needs auth + a table + RLS). The whole feature stays serverless because the data is small and device-scoped.
- **React hooks** (`useState`/`useEffect`/`useRef`/`useCallback`/`useMemo`) — turn the pure functions into live state with write-through persistence. Without them: manual subscribe/notify wiring and a hand-rolled render loop. Note they do *no* provenance work — they move data in and out of the pure core.
- **Vitest** (dev dependency) — pins the merge/removal/restore arithmetic as plain-data assertions ([shoppingListCore.test.js:15‑17](../../src/lib/shoppingListCore.test.js), [:53‑59](../../src/lib/shoppingListCore.test.js)). See [[testing-pure-functions]] — this module is the payoff of keeping the core React-free.

## Pattern: Provenance (data lineage)

**Also known as:** data lineage, source attribution, audit trail, "keep the parts, not just the sum." In databases, the association table / junction rows that let you decompose an aggregate.

**Problem it solves:** whenever you **combine** values from several origins into one aggregate, you face a fork: store only the result (cheap, but the origins are gone forever) or store per-origin records alongside it (costs space, but every "which source…", "remove one source", "undo", and "attribute" operation becomes a filter instead of an impossibility). Provenance is choosing the second fork *on purpose*, before you know you'll need it.

**The recipe:**
1. Identify the *unit of contribution* — the smallest "this came from X" record (here: a `Source`). Give it the origin's id **and** a denormalised copy of anything you'll want to display after the origin might be gone.
2. Make the aggregate hold a **list** of those contributions, not a scalar.
3. Derive the human-facing scalar (total, first note) *from* the list — never store it as the only copy (see the next pattern).
4. Every mutation is now "add/remove/filter contributions, then re-derive." Removal accounts for *overlap*: a slot with other contributors is reduced, not deleted.
5. Return the removed contributions as a snapshot so the operation is invertible.

**Here:** step 1 = the `Source` shape + `makeSource` denormalising the title ([:9‑15](../../src/lib/shoppingListCore.js), [:84‑94](../../src/lib/shoppingListCore.js)); step 2 = `sources: Source[]` on each item ([:17](../../src/lib/shoppingListCore.js)); step 4 overlap = `removeRecipe`'s keep-and-reduce vs. drop ([:159‑166](../../src/lib/shoppingListCore.js)); step 5 = the `removed` snapshot feeding undo ([:169‑172](../../src/lib/shoppingListCore.js), consumed in [useShoppingList.js:119‑135](../../src/hooks/useShoppingList.js)).

**Reach for it again when:** you merge/dedupe/aggregate from multiple inputs and any downstream feature might need to un-merge, attribute, or reverse — search results from several indexes, a cart assembled from multiple promotions, a report rolled up from line items, tags applied by different rules. **Not when:** the aggregate is genuinely terminal and origins are noise (a running FPS average, a checksum) — carrying provenance there is dead weight; store the scalar.

## Pattern: Derived state over a single source of truth

**Also known as:** computed/derived fields, materialized view, denormalisation-with-recompute, "single source of truth." The bug it prevents is a species of cache invalidation.

**Problem it solves:** you keep a value that's *computable* from other state (a sum, a first-match, a formatted string) but expensive or awkward to recompute on every read — so you cache it on the object. The risk: the cache and its source drift apart. The discipline: name one field the truth, treat the rest as a cache, and funnel *all* mutations through a single re-derive step so they can't drift.

**The recipe:**
1. Pick the field that is the truth (here: `sources`). Everything else on the object is a cache of a function of it.
2. Write one pure `recompute(obj)` that rebuilds every cached field from the truth.
3. Forbid mutating a cached field directly; mutate the truth, then pipe through `recompute`.
4. On load, run the same derivation so persisted caches can't be trusted stale.

**Here:** truth = `sources`; caches = `quantity`, `notes`; `recompute` at [:80‑82](../../src/lib/shoppingListCore.js) is called after *every* source mutation ([:115](../../src/lib/shoppingListCore.js), [:126](../../src/lib/shoppingListCore.js), [:166](../../src/lib/shoppingListCore.js), [:206](../../src/lib/shoppingListCore.js), [:271](../../src/lib/shoppingListCore.js)); `normalizeStored` re-derives on load ([:206](../../src/lib/shoppingListCore.js)) rather than trusting the saved `quantity`.

**Reach for it again when:** a displayed/queried value is a pure function of other state you already hold and recomputing per-read is wasteful. **Not when:** you can just compute it at read time cheaply — then *don't* cache it at all; an uncached derivation can never go stale. (Caching is a trade you make only once reads outnumber writes enough to matter.)

## Pattern: Idempotent keyed upsert (replace, don't stack)

**Also known as:** upsert (update-or-insert), idempotent write, set-based merge, "insert on conflict do update."

**Problem it solves:** the same logical write can arrive more than once — a retry, a re-click, a rebuild — and a naive append double-counts. You want re-applying a write to leave the same end state as applying it once.

**The recipe:**
1. Define a **key** that identifies "the same thing" (here: `recipeId` for a whole contribution; `name+unit` for a row).
2. On write, look up by key: replace/merge the existing entry rather than blindly appending.
3. For a compound write (a whole recipe), clear the prior version *first*, then apply — so partial overlaps don't linger.

**Here:** row key = `keyOf` name+unit ([:31‑33](../../src/lib/shoppingListCore.js)); recipe-level replace = `addRecipe` stripping the old contribution via `removeRecipe` before folding in the new ([:106](../../src/lib/shoppingListCore.js)); the doc comment spells out the guarantee — "the same recipe sent twice never double-counts" ([:96‑100](../../src/lib/shoppingListCore.js)). `MealPlan`'s build leans on exactly this to stay safe to press twice ([MealPlan.jsx:126‑129](../../src/components/MealPlan.jsx)).

**Reach for it again when:** a write is triggered by something you don't fully control the cardinality of — user re-clicks, network retries, sync loops, "rebuild from source." **Not when:** each write is a genuinely distinct event you *want* to accumulate (appending log lines, recording every "add to cart" as its own event) — there, stacking is correct and a key would wrongly collapse them.

## Do it yourself next time

1. **Ask the un-merge question first.** Before writing a merge, ask: "will anything ever need to reverse this, attribute it, or filter by origin?" If yes, you need provenance — decide *now*, because retrofitting lineage onto data you already flattened means reconstructing origins you threw away.
2. **Design the contribution record before the container.** Write the `Source` shape first: origin id + whatever you'll display later (denormalise it — assume the origin can vanish). The aggregate is just `contributions: Source[]` plus cached scalars.
3. **Write `recompute` second, and route every mutation through it.** One pure function, rebuild all cached fields from the list. If you ever set a cached field by hand, that's the bug.
4. **Make remove the inverse of add.** Remove returns the removed contributions as a snapshot; add accepts that snapshot. Test `add(remove(x)) === x` and `remove` with an *overlapping* second source (the case that separates real lineage from a toy).
5. **Handle the migration before you ship.** Old persisted data has no provenance — synthesise a null-origin contribution on load so it still renders. Re-derive caches on load; never trust a stored total.
6. **Open first:** [`src/lib/shoppingListCore.js`](../../src/lib/shoppingListCore.js). Verify with `npm run test -- shoppingListCore` — the pure core is the thing you can prove correct without a browser.

## Further reading

- MDN — [Array.prototype.reduce](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/reduce) and [Map](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map) (the roll-up primitives behind `sumQuantity` and `recipesInList`).
- PostgreSQL — [`INSERT … ON CONFLICT DO UPDATE`](https://www.postgresql.org/docs/current/sql-insert.html#SQL-ON-CONFLICT) (upsert as a first-class database operation — the same idea as `addRecipe`'s replace).
- Data-lineage / provenance as a discipline: [W3C PROV primer](https://www.w3.org/TR/prov-primer/) — the formal vocabulary for "entity was derived from entities," the industrial-strength version of what a `Source[]` does here.
- [[testing-pure-functions]] · [[testing-with-stubbed-globals]] — why the React-free core is testable, and the Vitest patterns that pin this arithmetic.
