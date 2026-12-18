import { useState, useEffect, useRef, useCallback } from 'react'
import { supabase } from '../lib/supabaseClient'

// Number of recipes to fetch per infinity-scroll page. 20 balances request
// overhead against initial-paint speed on phone. Lower it for visible
// testing when seed data has < 20 recipes.
export const PAGE_SIZE = 20

// Default sort for the home grid (the shape is described with SORT_METRICS in
// routes/HomeView.jsx): newest first, likes off.
export const DEFAULT_SORT_CONFIG = {
    date: { on: true, dir: 'desc' },
    likes: { on: false, dir: 'desc' },
}

// The home grid's recipe feed: paged, sorted rows from `recipes_with_counts`,
// plus the infinity-scroll bookkeeping. Moved out of App.jsx unchanged (Stage
// 20 §2.1). It's instantiated once in App, not in HomeView, because the rows
// outlive the home route: RecipeDetailRoute and EditRecipeRoute look recipes
// up in them before fetching, and the fridge modal counts matches against
// them. `seedCounts` (from useLikes) receives each page's like counts.
// `userId` is the signed-in user's id (null when anonymous) and
// `sessionLoaded` is App's flag for "getSession() has answered".
export function useRecipeFeed({ userId, sessionLoaded, seedCounts }) {
    const [recipes, setRecipes] = useState([])
    const [loading, setLoading] = useState(true)

    // Sort config for the home grid. Per-metric on/off + direction so the
    // user can combine metrics (e.g. likes-desc primary + date-desc
    // tiebreaker) or disable all (fetchRecipes falls back to date-desc).
    // Drives fetchRecipes' ordering composition; changing it must reset
    // pagination to page 0, since appending a page from a different sort
    // onto cached rows would mix two orderings into one visually
    // indistinguishable list. v1: date-only. v2: adds likes via the
    // `recipes_with_counts` view (migration 014). Bookmarks-sort deferred
    // — `favorites` is private (own-only RLS), so a public bookmark-count
    // aggregate is its own privacy decision.
    const [sortConfig, setSortConfig] = useState(DEFAULT_SORT_CONFIG)

    // Infinity-scroll pagination state.
    // - totalCount: full row count from Supabase (respects RLS). Drives the
    //   density tier so the column layout doesn't reflow as more pages load.
    // - hasMore: true while the last fetch returned a full page (PAGE_SIZE
    //   rows). The sentinel near the bottom of the grid stops triggering
    //   once we know we've reached the end.
    // - loadingMore: gates HomeView's IntersectionObserver from double-firing
    //   while a fetch is already in flight.
    const [hasMore, setHasMore] = useState(true)
    const [loadingMore, setLoadingMore] = useState(false)
    const [totalCount, setTotalCount] = useState(0)
    const pageRef = useRef(0)

    // Stable (it touches only state setters, refs, supabase and useLikes'
    // stable seedCounts), so the effect below and loadMore can depend on it.
    const fetchRecipes = useCallback(async ({ page = 0, append = false, config = DEFAULT_SORT_CONFIG } = {}) => {
        try {
            if (append) setLoadingMore(true)
            else setLoading(true)

            const from = page * PAGE_SIZE
            const to = from + PAGE_SIZE - 1

            // Sort config → composed `.order()` clauses.
            //
            // Source: always the `recipes_with_counts` view (migration 014).
            // It exposes `like_count` on every row, which serves both the
            // popularity sort (when `likes.on`) AND the per-card like counts
            // — the latter used to come from useLikes' now-removed full-table
            // scan (Stage 20 §1.2). `seedCounts(newRows)` below feeds those
            // counts into the hook's Map. The view uses security_invoker so
            // the recipes RLS still filters; embedded relations resolve
            // through the view because PostgREST detects the inherited FKs
            // (recipes.id → ingredients.recipe_id, recipes.author_id →
            // profiles.id).
            //
            // Ordering composition (priority order):
            //   1. likes  (if on) — primary when both are on, since
            //      popularity is the dominant signal once the user has
            //      asked for it.
            //   2. date   (if on)
            //   3. published_at DESC as an implicit fallback if neither is on
            //   4. id DESC as the final tiebreaker, always applied — keeps
            //      pagination deterministic when many rows share the same
            //      key (common at like_count = 0). Without it, Postgres is
            //      free to reorder ties between pages, leading to repeats
            //      or skips.
            //
            // `count: 'exact'` returns the full visible row count alongside
            // the page (respected by RLS so anon users get only the public
            // count). Used to size the column tier so layout doesn't reflow
            // as more pages load. Embed `ingredients(name)` so the
            // fridge-basket filter (Stage 10) can token-match without N+1.
            //
            // Drafts (Stage 23b, published_at IS NULL) never reach the grid.
            // RLS shows a draft to its author, so the filter is what keeps an
            // author's own drafts off their home page. "Date" means the date
            // a recipe was published, so a draft finished today lands on top.
            let query = supabase
                .from('recipes_with_counts')
                .select('*, ingredients(name), author:profiles!author_id(id, username, full_name, avatar_url)', { count: 'exact' })
                .not('published_at', 'is', null)

            if (config.likes.on) {
                query = query.order('like_count', { ascending: config.likes.dir === 'asc' })
            }
            if (config.date.on) {
                query = query.order('published_at', { ascending: config.date.dir === 'asc' })
            } else if (!config.likes.on) {
                // No metric on — fall back to date-desc so the grid is never
                // nondeterministic.
                query = query.order('published_at', { ascending: false })
            }
            query = query.order('id', { ascending: false })

            const { data, error, count } = await query.range(from, to)

            if (error) throw error
            const newRows = data || []
            setRecipes(prev => append ? [...prev, ...newRows] : newRows)
            seedCounts(newRows)
            setHasMore(newRows.length === PAGE_SIZE)
            if (typeof count === 'number') setTotalCount(count)
            pageRef.current = page
        } catch (error) {
            console.error('Error fetching recipes:', error.message)
        } finally {
            setLoading(false)
            setLoadingMore(false)
        }
    }, [seedCounts])

    // Fetch recipes for everyone, including anonymous visitors.
    // RLS filters: `(is_public AND published) OR auth.uid() = author_id`
    // (migration 029), so anon users see only published public recipes;
    // logged-in users also see their own private ones (and their drafts,
    // which the query above leaves out).
    // Refetch when the signed-in user OR the sort changes so:
    //   - private recipes appear/disappear with sign-in and sign-out
    //   - the order flips correctly when the user switches sort
    // Both cases reset pagination back to page 0 — appending a page from
    // the new sort onto cached rows from the old sort would mix two
    // orderings into one visually indistinguishable list.
    //
    // Keyed on the user id, not the session object: supabase-js hands out a
    // new session object on every token refresh and every time the tab comes
    // back into view, and none of those change what RLS returns. Keyed on the
    // object, each one blanked the grid to skeletons and cut it back to page
    // one. And not before getSession() has answered, so a signed-in visit
    // loads once instead of loading the public-only grid first.
    useEffect(() => {
        if (!sessionLoaded) return
        pageRef.current = 0
        setHasMore(true)
        fetchRecipes({ page: 0, append: false, config: sortConfig })
    }, [userId, sessionLoaded, sortConfig, fetchRecipes])

    // The next page, in the current sort. HomeView calls this when its
    // sentinel scrolls near the viewport; the observer lives there, next to
    // the sentinel, because HomeView remounts on every return from a recipe
    // and an observer created here kept watching the unmounted sentinel —
    // infinite scroll silently stopped after the first round trip.
    const loadMore = useCallback(() => {
        if (!hasMore || loading || loadingMore) return
        fetchRecipes({ page: pageRef.current + 1, append: true, config: sortConfig })
    }, [hasMore, loading, loadingMore, sortConfig, fetchRecipes])

    // Page one again, in the current sort: after a recipe is saved or
    // deleted. App used to call fetchRecipes() with no config here, which
    // reloaded the grid newest-first while the sort menu still showed the
    // user's choice.
    const refresh = useCallback(() => {
        fetchRecipes({ page: 0, append: false, config: sortConfig })
    }, [sortConfig, fetchRecipes])

    return {
        recipes, loading, totalCount, hasMore, loadingMore,
        sortConfig, setSortConfig,
        loadMore,
        refresh,
    }
}
