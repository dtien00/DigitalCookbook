import { useState, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import RecipeCard from '../components/RecipeCard'
import { SkeletonCard } from '../components/Skeleton'
import NotificationsBell from '../components/NotificationsBell'
import DietaryFilterIndicator from '../components/DietaryFilterIndicator'
import { PAGE_SIZE } from '../hooks/useRecipeFeed'
import { recipeMatchesDietaryFilter } from '../lib/dietaryTags'
import { parseSearch, recipeMatchesSearch, recipeMatchesBasket } from '../lib/recipeSearch'

// Sort picker model. Each metric (date, likes) has independent on/off
// AND independent direction, so all four (A,B) × (~A,~B) × (A,~B) ×
// (~A,B) combinations are reachable. When both are on, ordering is
// composed: likes is primary (popularity is the dominant signal when
// the user has asked for it), date is the tiebreaker. When neither is
// on, fetchRecipes falls back to date-desc so the grid is never
// nondeterministic. The shape: { date: { on, dir }, likes: { on, dir } }
// — see fetchRecipes in hooks/useRecipeFeed for the ordering composition
// logic, and DEFAULT_SORT_CONFIG there for the starting state.
const ClockIcon = (props) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
        <circle cx="12" cy="12" r="9" />
        <polyline points="12 7 12 12 15 14" />
    </svg>
)
const HeartIcon = (props) => (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
        <path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z" />
    </svg>
)
const SORT_METRICS = [
    {
        key: 'date',
        label: 'Date',
        Icon: ClockIcon,
        column: 'published_at',
        labels: { desc: 'Newest first', asc: 'Oldest first' },
    },
    {
        key: 'likes',
        label: 'Likes',
        Icon: HeartIcon,
        column: 'like_count',
        labels: { desc: 'Most liked', asc: 'Least liked' },
    },
]

// Home grid view. Extracted from App's previous renderMainView() and kept
// OUTSIDE App (in its own module since Stage 20 §2.1) so the component
// identity is stable across App re-renders — React diffs <Route element> by
// component type; an inline-defined function would be a new type each
// render, causing unmount/remount churn that would wipe local state. The
// state that must survive leaving the route (search term, sort, density,
// tag-row expansion, the feed itself) lives in App and arrives as props.
export default function HomeView({
    session, recipes, loading, totalCount, hasMore, loadingMore,
    searchTerm, setSearchTerm,
    sortConfig, setSortConfig,
    sortOpen, setSortOpen, sortMenuRef,
    doubled, setDoubled, scrolled,
    tagsExpanded, setTagsExpanded,
    menuOpen, setMenuOpen, menuRef,
    onLoadMore,
    isFavorited, likeCount, userLiked,
    basket, basketTriggerRef, onOpenBasket,
    excludedAllergens, requiredDietary, dietaryFilterActive,
    dietaryFilterCount, filterTriggerRef, onOpenFilter,
    onToggleAllergen, onToggleDietary, onClearDietaryFilter,
    shoppingCount,
    historyCount, historyTriggerRef, onOpenHistory,
    notifications, unreadCount, markRead, markAllRead,
    onRecipeClick, onBookmarkClick, onLikeClick,
    onLogout, onSignIn,
    isAdmin,
}) {
    const navigate = useNavigate()

    // Infinity scroll: an IntersectionObserver watches a sentinel placed
    // below the grid. When the sentinel comes within 200px of the viewport,
    // ask the feed for the next page; onLoadMore no-ops while a fetch is in
    // flight or once the last page is in.
    //
    // A callback ref, so the observer follows the sentinel element itself.
    // The sentinel comes and goes (this view remounts on every return from a
    // recipe, and the sentinel hides while a search or filter is active), and
    // an effect keyed on feed state kept watching an element that was gone:
    // scrolling stopped loading after the first round trip, or after clearing
    // a search. onLoadMore changes identity whenever the feed's loading state
    // does, which re-creates the observer, and a new observer reports at once
    // if the sentinel is still in view, so a short page keeps filling.
    const observerRef = useRef(null)
    const sentinelRef = useCallback((el) => {
        observerRef.current?.disconnect()
        observerRef.current = null
        if (!el) return
        const obs = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting) onLoadMore()
        }, { rootMargin: '200px' })
        obs.observe(el)
        observerRef.current = obs
    }, [onLoadMore])

    // Swipe-left-to-resume-last-recipe (Stage 9). Mirrors the swipe-right
    // gesture on RecipeDetail (same 80px / <40px thresholds, same
    // touchAction: 'pan-y' contract). Reads `lastViewedRecipeId` from
    // sessionStorage on touchstart so a recipe viewed seconds ago is
    // resumable even if HomeView mounted earlier. No-ops when the key is
    // absent (fresh tab or never opened a recipe) — the visual peek is
    // suppressed in that case so the user doesn't see an unexplained
    // translateX with no follow-through.
    const [swipeX, setSwipeX] = useState(0)
    const homeTouchRef = useRef({ startX: 0, startY: 0, lastX: 0, lastY: 0, tracking: false, resumeId: null })

    const handleHomeTouchStart = (e) => {
        if (e.touches.length !== 1) return
        const t = e.touches[0]
        homeTouchRef.current = {
            startX: t.clientX, startY: t.clientY, lastX: t.clientX, lastY: t.clientY,
            tracking: true,
            resumeId: sessionStorage.getItem('lastViewedRecipeId'),
        }
    }

    const handleHomeTouchMove = (e) => {
        if (!homeTouchRef.current.tracking || e.touches.length !== 1) return
        const t = e.touches[0]
        homeTouchRef.current.lastX = t.clientX
        homeTouchRef.current.lastY = t.clientY
        const dx = t.clientX - homeTouchRef.current.startX
        const dy = Math.abs(t.clientY - homeTouchRef.current.startY)
        if (dy > 40 && dy > Math.abs(dx)) {
            homeTouchRef.current.tracking = false
            setSwipeX(0)
            return
        }
        // Only follow leftward motion, and only if there's a recipe to resume.
        if (dx < -10 && homeTouchRef.current.resumeId) {
            setSwipeX(Math.max(dx, -200))
        }
    }

    const handleHomeTouchEnd = () => {
        if (!homeTouchRef.current.tracking) {
            setSwipeX(0)
            return
        }
        const dx = homeTouchRef.current.lastX - homeTouchRef.current.startX
        const dy = Math.abs(homeTouchRef.current.lastY - homeTouchRef.current.startY)
        const { resumeId } = homeTouchRef.current
        homeTouchRef.current.tracking = false
        if (dx <= -80 && dy < 40 && resumeId) {
            navigate(`/recipe/${resumeId}`)
        } else {
            setSwipeX(0)
        }
    }

    // The tag search regions — the search box and the tag chips — opt out
    // of the swipe above. A sideways drag there already means something:
    // the collapsed chip strip scrolls, and the search box scrolls a long
    // "tag1, tag2" list or drags a text selection. Without this, flicking
    // through the chips slid the page and reopened the last recipe. Same
    // fix as RecipeRail on RecipeDetail: stop the region's touches from
    // bubbling to the root handlers. A swipe that starts elsewhere still
    // counts even if the finger crosses these regions, because touch
    // events always target the element the touch started on.
    const stopTouch = (e) => e.stopPropagation()
    const swipeExempt = {
        onTouchStart: stopTouch,
        onTouchMove: stopTouch,
        onTouchEnd: stopTouch,
        onTouchCancel: stopTouch,
    }

    // Search supports two modes:
    //   - tag mode: any comma in the input → split, trim, lowercase the
    //     tokens; recipes must include EVERY token in their tags array
    //     (AND match). Empty tokens (e.g. trailing comma) are dropped, so
    //     "italian," with one token still works as a single-tag filter.
    //   - text mode: no comma → existing substring match on title /
    //     description, case-insensitive.
    // Whitespace is trimmed around every token so "  italian , pasta  "
    // behaves identically to "italian,pasta".
    const search = parseSearch(searchTerm)
    const { mode: searchMode, tokens: searchTokens } = search

    // Three filters compose with AND semantics (recipe must pass ALL):
    //   - search filter (parseSearch result over tags/title/description;
    //     the rules live in lib/recipeSearch.js)
    //   - fridge-basket filter (token-match basket against ingredients)
    //   - dietary filter (exclude allergens / require dietary, Stage N)
    // Each is a no-op when its input is empty. Putting them in one .filter()
    // pass means a single iteration over the recipe array regardless of how
    // many filters are active.
    const basketActive = basket.length > 0
    const filteredRecipes = recipes.filter(recipe => {
        // Search side.
        if (!recipeMatchesSearch(recipe, search)) return false
        // Basket side.
        if (basketActive && !recipeMatchesBasket(recipe, basket)) return false
        // Dietary side (Stage N). No-op when both selections are empty.
        if (!recipeMatchesDietaryFilter(recipe, excludedAllergens, requiredDietary)) return false
        return true
    })

    // Tags from currently loaded recipes, sorted by frequency desc with
    // alphabetical tiebreak. Frequency-sort surfaces the most actionable
    // chips first; alphabetical tiebreak keeps the order stable across
    // re-renders (objects with identical counts would otherwise jitter).
    // Limitation: tags that only exist on unloaded pages won't appear
    // until the user scrolls — acceptable for the current corpus size.
    const tagCounts = new Map()
    recipes.forEach(r => (r.tags || []).forEach(t => {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1)
    }))
    const availableTags = Array.from(tagCounts.keys()).sort((a, b) => {
        const diff = tagCounts.get(b) - tagCounts.get(a)
        return diff !== 0 ? diff : a.localeCompare(b)
    })

    // Hybrid mode is also "tag-active" for chip display purposes: the
    // single token IS being matched against tags (alongside title/desc),
    // so the corresponding chip should render in its active state and
    // clicking it should deactivate the filter.
    const activeTags = (searchMode === 'tag' || searchMode === 'hybrid')
        ? new Set(searchTokens)
        : new Set()

    // Collapsed chip row shows the top N by frequency. Any currently
    // active tags (from a typed comma-list or prior chip clicks) are
    // pinned into view even if they'd otherwise be hidden, so a filter
    // never appears to "vanish" from the row.
    const TAG_CHIP_LIMIT = 12
    const overLimit = availableTags.length > TAG_CHIP_LIMIT
    const visibleTags = (tagsExpanded || !overLimit)
        ? availableTags
        : (() => {
            const top = availableTags.slice(0, TAG_CHIP_LIMIT)
            const topSet = new Set(top.map(t => t.toLowerCase()))
            const pinned = availableTags.filter(t =>
                activeTags.has(t.toLowerCase()) && !topSet.has(t.toLowerCase())
            )
            return [...top, ...pinned]
        })()

    const toggleTagFilter = (tag) => {
        const tagLower = tag.toLowerCase()
        const current = new Set(activeTags)
        if (current.has(tagLower)) current.delete(tagLower)
        else current.add(tagLower)
        const arr = Array.from(current)
        if (arr.length === 0) setSearchTerm('')
        // Trailing comma on a single tag forces tag-mode parsing rather
        // than falling back to text mode (since text mode would substring-
        // match titles/descriptions, not the tags array).
        else if (arr.length === 1) setSearchTerm(arr[0] + ',')
        else setSearchTerm(arr.join(', '))
    }

    // Density scales with the user's full library size (totalCount from
    // Supabase), not the loaded subset, so the column count stays stable
    // as infinity scroll appends more pages. Two parallel ladders: the
    // default tiering (xl:columns-5 floor) and a 2x-denser variant
    // exposed via the floating toggle. Doubled values are literal class
    // names so Tailwind's content scanner picks them up at build time.
    const gridColumnsClass = doubled ? (
        totalCount <= 3  ? 'columns-2 md:columns-4 xl:columns-4' :
        totalCount <= 8  ? 'columns-2 sm:columns-4 lg:columns-6 xl:columns-6' :
        totalCount <= 20 ? 'columns-2 sm:columns-4 md:columns-6 xl:columns-8' :
                           'columns-4 md:columns-6 lg:columns-8 xl:columns-10'
    ) : (
        totalCount <= 3  ? 'columns-1 md:columns-2 xl:columns-2' :
        totalCount <= 8  ? 'columns-1 sm:columns-2 lg:columns-3 xl:columns-3' :
        totalCount <= 20 ? 'columns-1 sm:columns-2 md:columns-3 xl:columns-4' :
                           'columns-2 sm:columns-2 md:columns-3 lg:columns-4 xl:columns-5'
    )

    // Icon for the density toggle — reused by both the inline and floating
    // copies of the button. Previews the destination state: 2×2 grid means
    // "tap to densify", two wide bars means "tap to return to default".
    const densityIcon = !doubled ? (
        <svg className="w-5 h-5 stroke-ink fill-none" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4"  y="4"  width="7" height="7" rx="1" />
            <rect x="13" y="4"  width="7" height="7" rx="1" />
            <rect x="4"  y="13" width="7" height="7" rx="1" />
            <rect x="13" y="13" width="7" height="7" rx="1" />
        </svg>
    ) : (
        <svg className="w-5 h-5 stroke-ink fill-none" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4"  y="4" width="7" height="16" rx="1" />
            <rect x="13" y="4" width="7" height="16" rx="1" />
        </svg>
    )
    const densityAriaLabel = doubled ? 'Show fewer columns' : 'Show more columns'

    return (
        <div
            className="paper-grain min-h-screen"
            onTouchStart={handleHomeTouchStart}
            onTouchMove={handleHomeTouchMove}
            onTouchEnd={handleHomeTouchEnd}
            onTouchCancel={handleHomeTouchEnd}
            style={{
                transform: swipeX < 0 ? `translateX(${swipeX}px)` : undefined,
                transition: swipeX < 0 ? 'none' : 'transform 200ms ease-out',
                touchAction: 'pan-y',
            }}
        >
        {/* Density toggle. Rendered in two places that share state and
            visual treatment: an inline copy in the action row below
            (always visible at the top of the page, sits in normal flow),
            and a floating copy that fades in once the user has scrolled
            past the inline one. Both flip between the default library-size
            tiering and a 2x-denser variant of the same tier. The icon
            previews the destination state. */}
        <button
            type="button"
            onClick={() => setDoubled(d => !d)}
            aria-label={densityAriaLabel}
            aria-pressed={doubled}
            aria-hidden={!scrolled}
            tabIndex={scrolled ? 0 : -1}
            className={`fixed top-4 left-4 z-40 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
            {densityIcon}
        </button>

        {/* Fridge button. Mirrors density toggle on the left edge.
            Same scroll-trigger so all appear and disappear together.
            */}
        <button
            ref={basketTriggerRef}
            type="button"
            onClick={onOpenBasket}
            aria-label={basket.length === 0
                ? 'Open fridge basket'
                : `Open fridge basket (${basket.length} ingredient${basket.length === 1 ? '' : 's'})`}
            aria-haspopup="dialog"
            aria-hidden={!scrolled}
            className={`fixed top-18 left-4 z-40 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="5" y="3" width="14" height="18" rx="2" />
                <line x1="5" y1="11" x2="19" y2="11" />
                <line x1="9" y1="7" x2="9" y2="8" />
                <line x1="9" y1="15" x2="9" y2="16" />
            </svg>
            {/* <span>Fridge</span> */}
            {basket.length > 0 && (
                <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                >
                    {basket.length}
                </span>
            )}
        </button>

        {/* Shopping list button. Mirrors density toggle on the left edge.
            Same scroll-trigger so all appear and disappear together.
            */}
        <button
            type="button"
            onClick={() => navigate('/shopping-list')}
            aria-label={shoppingCount > 0
                ? `Open shopping list (${shoppingCount} item${shoppingCount === 1 ? '' : 's'})`
                : 'Open shopping list'}
            aria-hidden={!scrolled}
            className={`fixed top-32 left-4 z-40 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="9" cy="21" r="1" />
                <circle cx="20" cy="21" r="1" />
                <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
            </svg>
            
            {shoppingCount > 0 && (
                <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                >
                    {shoppingCount}
                </span>
            )}
        </button>

        {/* Recipe history button. Fourth in the left-edge FAB stack, below
            the shopping list. Same scroll-trigger + treatment so the stack
            appears and disappears together. Opens the recently-viewed drawer. */}
        <button
            ref={historyTriggerRef}
            type="button"
            onClick={onOpenHistory}
            aria-label={historyCount > 0
                ? `Open recently viewed (${historyCount} recipe${historyCount === 1 ? '' : 's'})`
                : 'Open recently viewed'}
            aria-haspopup="dialog"
            aria-hidden={!scrolled}
            className={`fixed top-46 left-4 z-40 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
            {/* Rewind clock — a clock face with a counterclockwise arrow —
                distinct from the plain clock used by the Date sort chip. */}
            <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3v5h5" />
                <path d="M3.05 13a9 9 0 1 0 2.6-6.36L3 8" />
                <polyline points="12 8 12 12 15 14" />
            </svg>
            {historyCount > 0 && (
                <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                >
                    {historyCount}
                </span>
            )}
        </button>

        {/* Scroll-to-top button. Mirrors the density toggle on the
            right edge. Same scroll-trigger as the toggle so the two
            appear and disappear together. */}
        <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Scroll to top"
            aria-hidden={!scrolled}
            tabIndex={scrolled ? 0 : -1}
            className={`fixed top-4 right-4 z-40 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        >
            <svg className="w-5 h-5 stroke-ink fill-none" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="18 15 12 9 6 15" />
            </svg>
        </button>
        <div className="max-w-7xl mx-auto px-5 py-5">
            <header className="flex justify-between items-center mb-10 pb-6 border-b border-paper-shade gap-3">
                <h1 className="font-display text-base sm:text-2xl md:text-3xl font-semibold text-ink tracking-tight min-w-0 truncate">
                    {session ? `${session.user.email}'s Cookbook` : 'Digital Cookbook'}
                </h1>
                <div className="flex gap-3 flex-shrink-0 items-center">
                    {session && (
                        <NotificationsBell
                            notifications={notifications}
                            unreadCount={unreadCount}
                            markRead={markRead}
                            markAllRead={markAllRead}
                        />
                    )}
                    {session ? (
                        // Single "Profile" trigger that expands into a dropdown
                        // containing My Profile, Bookmarks, and Log out. Collapsed
                        // by default; closes on outside click or Escape.
                        <div className="relative" ref={menuRef}>
                            <button
                                type="button"
                                onClick={() => setMenuOpen(o => !o)}
                                aria-haspopup="menu"
                                aria-expanded={menuOpen}
                                className="px-4 py-2 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors flex items-center gap-1.5"
                            >
                                Profile
                                <svg
                                    className={`w-4 h-4 stroke-ink fill-none transition-transform duration-200 ${menuOpen ? 'rotate-180' : ''}`}
                                    viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                                    aria-hidden="true"
                                >
                                    <polyline points="6 9 12 15 18 9" />
                                </svg>
                            </button>

                            {menuOpen && (
                                <div
                                    role="menu"
                                    // Stop pointerdown from bubbling to the document
                                    // outside-click handler — prevents a race on desktop
                                    // where the handler could close the menu before the
                                    // button's click event fires.
                                    onPointerDown={e => e.stopPropagation()}
                                    className="absolute right-0 mt-1 w-44 bg-white border border-paper-shade rounded-md shadow-md overflow-hidden z-50"
                                >
                                    <button
                                        role="menuitem"
                                        onClick={() => { navigate('/profile'); setMenuOpen(false) }}
                                        className="w-full text-left px-4 py-2.5 text-ink font-medium hover:bg-paper-shade transition-colors"
                                    >
                                        My Profile
                                    </button>
                                    <button
                                        role="menuitem"
                                        onClick={() => { navigate('/bookmarks'); setMenuOpen(false) }}
                                        className="w-full text-left px-4 py-2.5 text-ink font-medium hover:bg-paper-shade transition-colors"
                                    >
                                        Bookmarks
                                    </button>
                                    <button
                                        role="menuitem"
                                        onClick={() => { navigate('/plan'); setMenuOpen(false) }}
                                        className="w-full text-left px-4 py-2.5 text-ink font-medium hover:bg-paper-shade transition-colors"
                                    >
                                        Meal Plan
                                    </button>
                                    {isAdmin && (
                                        <button
                                            role="menuitem"
                                            onClick={() => { navigate('/admin/reports'); setMenuOpen(false) }}
                                            className="w-full text-left px-4 py-2.5 text-rose-dark font-medium hover:bg-paper-shade transition-colors"
                                        >
                                            Reports
                                        </button>
                                    )}
                                    <div className="border-t border-paper-shade" aria-hidden="true" />
                                    <button
                                        role="menuitem"
                                        onClick={async () => { await onLogout(); setMenuOpen(false) }}
                                        className="w-full text-left px-4 py-2.5 text-rose font-medium hover:bg-paper-shade transition-colors"
                                    >
                                        Log out
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        <button onClick={onSignIn} className="px-5 py-2.5 bg-rust hover:bg-rust-dark text-paper font-semibold rounded-md transition-colors">Sign In</button>
                    )}
                </div>
            </header>

            <div className="flex flex-wrap gap-3 items-center mb-8">
                {/* Inline density toggle — same control as the floating copy
                    above. Lives in document flow so it's always reachable at
                    the top of the page; scrolls off naturally as the user
                    scrolls down, at which point the floating copy takes over. */}
                <button
                    type="button"
                    onClick={() => setDoubled(d => !d)}
                    aria-label={densityAriaLabel}
                    aria-pressed={doubled}
                    className="flex-shrink-0 w-12 h-12 rounded-full bg-paper-shade/90 backdrop-blur-sm shadow-md flex items-center justify-center hover:bg-paper-shade transition-colors"
                >
                    {densityIcon}
                </button>
                <div className="flex-1 min-w-[180px] relative" {...swipeExempt}>
                    <input
                        type="text"
                        placeholder="Search recipes — or tag1, tag2 for tag filter…"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full px-4 py-3 pr-11 border border-paper-shade rounded-full text-base bg-white/70 text-ink placeholder:text-rose/60 shadow-sm focus:outline-none focus:ring-2 focus:ring-rust/40 focus:border-rust"
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            onClick={() => setSearchTerm('')}
                            aria-label="Clear search"
                            className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-paper-shade hover:bg-tan/40 text-ink flex items-center justify-center transition-colors"
                        >
                            <svg aria-hidden="true" viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                <path d="M4 4l8 8M12 4l-8 8" />
                            </svg>
                        </button>
                    )}
                </div>
                {/* Sort picker (Stage 13 v2). Custom dropdown — two metric
                    rows (date, likes), each with independent on/off and
                    direction so all four (A,B) × (~A,~B) combinations are
                    reachable. Trigger always reads "Sort"; the active
                    metrics are shown by the left-side toggles inside the
                    menu. Each row has:
                      - Left: a switch-style toggle. Clicking it (or the row
                        body) flips this metric's on/off state — both can
                        be on at once.
                      - Right: a chevron that flips this metric's direction.
                        Flipping while off still updates the remembered
                        direction; it just doesn't change the rendered
                        order until the metric is toggled on.
                    fetchRecipes composes ordering from the live sortConfig
                    (see its comment for priority + source-table rules).
                    Native <select> was replaced because per-row toggle +
                    chevron isn't expressible in <select>/<option>. */}
                {(() => {
                    const toggleMetric = (key) => {
                        setSortConfig(prev => ({
                            ...prev,
                            [key]: { ...prev[key], on: !prev[key].on },
                        }))
                    }
                    const flipDir = (key) => {
                        setSortConfig(prev => ({
                            ...prev,
                            [key]: { ...prev[key], dir: prev[key].dir === 'desc' ? 'asc' : 'desc' },
                        }))
                    }
                    return (
                        <div ref={sortMenuRef} className="flex-shrink-0 relative">
                            <button
                                type="button"
                                onClick={() => setSortOpen(o => !o)}
                                aria-haspopup="menu"
                                aria-expanded={sortOpen}
                                aria-label="Sort recipes"
                                className="pl-3 pr-3 py-2.5 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rust/40 min-h-[44px] flex items-center gap-2"
                            >
                                {/* <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-down-wide-narrow-icon lucide-arrow-down-wide-narrow"><path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M11 4h10"/><path d="M11 8h7"/><path d="M11 12h4"/></svg> */}
                                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-list-sort-descending-icon lucide-list-sort-descending"><path d="M15 12H3"/><path d="M3 5h18"/><path d="M9 19H3"/></svg>
                                <svg aria-hidden="true" viewBox="0 0 24 24" className={`w-4 h-4 stroke-ink fill-none transition-transform ${sortOpen ? 'rotate-180' : ''}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="6 9 12 15 18 9" />
                                </svg>
                            </button>
                            {sortOpen && (
                                <div role="menu" className="absolute right-0 top-full mt-2 z-40 w-64 bg-paper border border-paper-shade rounded-md shadow-lg overflow-hidden">
                                    {SORT_METRICS.map(m => {
                                        const { on, dir } = sortConfig[m.key]
                                        return (
                                            <div key={m.key} className="flex items-stretch border-b border-paper-shade last:border-b-0">
                                                <button
                                                    type="button"
                                                    role="menuitemcheckbox"
                                                    aria-checked={on}
                                                    onClick={() => toggleMetric(m.key)}
                                                    className={`flex-1 flex items-center gap-3 px-3 py-2.5 text-left text-ink transition-colors ${on ? 'bg-tan/30 font-semibold' : 'hover:bg-paper-shade'}`}
                                                >
                                                    {/* Left toggle — switch-style control. Visual
                                                        indicator only (aria-hidden); the parent
                                                        button carries role/aria-checked for a11y.
                                                        Clicking the parent toggles this metric's
                                                        on/off state independently of the other
                                                        metric. */}
                                                    <span
                                                        aria-hidden="true"
                                                        className={`relative inline-block w-9 h-5 rounded-full transition-colors flex-shrink-0 ${on ? 'bg-rust' : 'bg-paper-shade border border-ink/20'}`}
                                                    >
                                                        <span
                                                            className={`absolute top-0.5 w-4 h-4 rounded-full transition-all ${on ? 'left-[18px] bg-paper' : 'left-0.5 bg-ink/30'}`}
                                                        />
                                                    </span>
                                                    <m.Icon className="w-4 h-4" />
                                                    <span>{m.labels[dir]}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => flipDir(m.key)}
                                                    aria-label={`Flip ${m.label} direction (currently ${dir === 'desc' ? 'descending' : 'ascending'})`}
                                                    className="px-3 hover:bg-tan/40 text-ink flex items-center justify-center border-l border-paper-shade transition-colors"
                                                >
                                                    <svg aria-hidden="true" viewBox="0 0 24 24" className={`w-4 h-4 stroke-ink fill-none transition-transform ${dir === 'asc' ? 'rotate-180' : ''}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <polyline points="6 9 12 15 18 9" />
                                                    </svg>
                                                </button>
                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    )
                })()}
                {session && (
                    
                    <button onClick={() => navigate('/new')} className="inline-flex items-center gap-2 px-5 py-2.5 bg-rust hover:bg-rust-dark text-paper font-semibold rounded-md transition-colors flex-shrink-0">
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-notebook-pen-icon lucide-notebook-pen">
                            <path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/>
                            <path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/>
                            <path d="M2 18h4"/>
                            <path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>
                        </svg>
                        New Recipe
                    </button>
                )}
            </div>

            {/* Filter row — tag chips and the Fridge / Filters / List
                triggers. Always renders on the home view so the triggers
                have a stable home; the chip group inside is hidden when no
                tags exist on loaded recipes.

                sm+: one line. Chips grow into the space on the left
                (flex-1), the trigger cluster stays anchored right, and
                chips wrap under themselves without moving the buttons.

                Phone: the two cells stack, triggers on their own full-width
                row. That is a correctness fix, not a preference — sharing a
                single flex line, the three triggers claimed ~300px of a
                335px row and crushed the flex-1 min-w-0 chip cell to ~19px,
                so every chip overflowed its cell and stacked into one
                column running underneath the buttons.

                Collapsed chips on phone are a one-line horizontal scroll
                strip instead of a wrap: twelve wrapped chips cost four
                stacked rows and pushed the recipe grid off the first
                screen. Expanded, they wrap as on desktop but cap at 45vh
                with an inner scroll so the triggers below stay reachable
                without a long thumb-scroll past sixty-odd chips. */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start sm:justify-between gap-3 mb-6">
                {availableTags.length > 0 ? (
                    // No effect on back/forward, collapsed or expanded.
                    // swipeExempt keeps these touches away from the
                    // swipe-left-to-resume. The two touch utilities do the
                    // same for the browser's own swipe navigation: the root's
                    // pan-y is what normally keeps sideways swipes from the
                    // browser, but a scroll container re-enables sideways
                    // panning inside itself. overscroll-x-contain stops a
                    // flick past either end of the collapsed strip from
                    // carrying on into Chrome's overscroll back/forward, and
                    // the expanded wrap, which never scrolls sideways, just
                    // takes pan-y back.
                    <div
                        className={`flex gap-2 items-center w-full sm:flex-1 sm:min-w-0 sm:flex-wrap sm:max-h-none sm:overflow-visible ${
                            tagsExpanded
                                ? 'flex-wrap max-h-[45vh] overflow-y-auto touch-pan-y'
                                : 'flex-nowrap overflow-x-auto overscroll-x-contain tag-chip-strip'
                        }`}
                        role="group"
                        aria-label="Filter by tag"
                        {...swipeExempt}
                    >
                        {visibleTags.map(tag => {
                            const isActive = activeTags.has(tag.toLowerCase())
                            return (
                                <button
                                    key={tag}
                                    type="button"
                                    onClick={() => toggleTagFilter(tag)}
                                    aria-pressed={isActive}
                                    className={`flex-shrink-0 inline-flex items-center whitespace-nowrap min-h-[40px] px-3.5 py-2 text-sm sm:min-h-0 sm:px-3 sm:py-1 sm:text-xs font-medium rounded-full transition-colors ${
                                        isActive
                                            ? 'bg-rust text-paper hover:bg-rust-dark'
                                            : 'bg-tan-soft text-ink hover:bg-tan/40'
                                    }`}
                                >
                                    {tag}
                                </button>
                            )
                        })}
                        {overLimit && (
                            <button
                                type="button"
                                onClick={() => setTagsExpanded(e => !e)}
                                aria-expanded={tagsExpanded}
                                className="flex-shrink-0 inline-flex items-center whitespace-nowrap min-h-[40px] px-3.5 py-2 text-sm sm:min-h-0 sm:px-3 sm:py-1 sm:text-xs font-medium rounded-full bg-paper-shade hover:bg-tan/40 text-ink transition-colors"
                            >
                                {tagsExpanded
                                    ? 'Show less'
                                    : `+${availableTags.length - TAG_CHIP_LIMIT} more`}
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="hidden sm:block sm:flex-1 sm:min-w-0" />
                )}
                {/* Trigger cluster — Fridge / Filters / List all narrow the
                    grid, so they cluster. On phone they split their own row
                    into equal thirds, capped at 160px (max-w-40) so they
                    don't stretch into wide bars between ~540px and sm.
                    Tighter inner padding on phone (px-2.5 gap-1.5) keeps
                    all three on one row down to 320px; below that, or with
                    a wider-rendering font, the label truncates rather than
                    the row wrapping. Each button's aria-label still carries
                    the full name. The 8px gap between buttons stays — that's
                    the adjacent-tap-target minimum. */}
                <div className="flex items-center gap-2 sm:gap-3 sm:flex-shrink-0">
                    {/* Fridge basket trigger. Count badge appears when the basket
                        has items — quiet rust dot in the top-right corner. The
                        ref is forwarded from App so the modal can restore focus
                        here on close. */}
                    <button
                        ref={basketTriggerRef}
                        type="button"
                        onClick={onOpenBasket}
                        aria-label={basket.length === 0
                            ? 'Open fridge basket'
                            : `Open fridge basket (${basket.length} ingredient${basket.length === 1 ? '' : 's'})`}
                        aria-haspopup="dialog"
                        className="relative flex-1 min-w-0 max-w-40 justify-center gap-1.5 px-2.5 sm:flex-none sm:max-w-none sm:justify-start sm:gap-2 sm:px-4 inline-flex items-center py-2 bg-paper-shade hover:bg-tan/40 text-ink rounded-full text-sm font-medium transition-colors min-h-[44px]"
                    >
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="5" y="3" width="14" height="18" rx="2" />
                            <line x1="5" y1="11" x2="19" y2="11" />
                            <line x1="9" y1="7" x2="9" y2="8" />
                            <line x1="9" y1="15" x2="9" y2="16" />
                        </svg>
                        <span className="truncate">Fridge</span>
                        {basket.length > 0 && (
                            <span
                                aria-hidden="true"
                                className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                            >
                                {basket.length}
                            </span>
                        )}
                    </button>
                    {/* Dietary filter trigger (Stage N). Sits beside Fridge — both
                        narrow the grid. Funnel icon + rust count badge for the
                        number of active exclusions/requirements. */}
                    <button
                        ref={filterTriggerRef}
                        type="button"
                        onClick={onOpenFilter}
                        aria-label={dietaryFilterCount === 0
                            ? 'Open dietary filters'
                            : `Open dietary filters (${dietaryFilterCount} active)`}
                        aria-haspopup="dialog"
                        className="relative flex-1 min-w-0 max-w-40 justify-center gap-1.5 px-2.5 sm:flex-none sm:max-w-none sm:justify-start sm:gap-2 sm:px-4 inline-flex items-center py-2 bg-paper-shade hover:bg-tan/40 text-ink rounded-full text-sm font-medium transition-colors min-h-[44px]"
                    >
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                        </svg>
                        <span className="truncate">Filters</span>
                        {dietaryFilterCount > 0 && (
                            <span
                                aria-hidden="true"
                                className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                            >
                                {dietaryFilterCount}
                            </span>
                        )}
                    </button>
                    {/* Shopping list trigger — mirrors the Fridge button. Navigates
                        to the cumulative /shopping-list page; rust count badge when
                        the list has items. Visible to everyone (no-auth feature). */}
                    <button
                        type="button"
                        onClick={() => navigate('/shopping-list')}
                        aria-label={shoppingCount > 0
                            ? `Open shopping list (${shoppingCount} item${shoppingCount === 1 ? '' : 's'})`
                            : 'Open shopping list'}
                        className="relative flex-1 min-w-0 max-w-40 justify-center gap-1.5 px-2.5 sm:flex-none sm:max-w-none sm:justify-start sm:gap-2 sm:px-4 inline-flex items-center py-2 bg-paper-shade hover:bg-tan/40 text-ink rounded-full text-sm font-medium transition-colors min-h-[44px]"
                    >
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="9" cy="21" r="1" />
                            <circle cx="20" cy="21" r="1" />
                            <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                        </svg>
                        <span className="truncate">List</span>
                        {shoppingCount > 0 && (
                            <span
                                aria-hidden="true"
                                className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rust text-paper text-xs font-semibold flex items-center justify-center"
                            >
                                {shoppingCount}
                            </span>
                        )}
                    </button>
                </div>
            </div>

            {/* Stage N item 4 — persistent, non-silent active-filter indicator.
                Renders only when a dietary filter is active; each named chip
                is individually dismissible. Above the grid AND the empty state
                so a filter that hides everything still explains itself. */}
            <DietaryFilterIndicator
                excludedAllergens={excludedAllergens}
                requiredDietary={requiredDietary}
                onToggleAllergen={onToggleAllergen}
                onToggleDietary={onToggleDietary}
                onClearDietaryFilter={onClearDietaryFilter}
            />

            {loading ? (
                <div className={`${gridColumnsClass} gap-4 mt-6`} role="status" aria-label="Loading recipes">
                    {Array.from({ length: 8 }).map((_, i) => (
                        <SkeletonCard key={i} index={i} />
                    ))}
                </div>
            ) : filteredRecipes.length === 0 ? (
                <EmptyGridState
                    searchTerm={searchTerm}
                    basketActive={basketActive}
                    dietaryFilterActive={dietaryFilterActive}
                    hasAnyRecipes={totalCount > 0}
                    session={session}
                    onClearSearch={() => setSearchTerm('')}
                    onOpenBasket={onOpenBasket}
                    onOpenFilter={onOpenFilter}
                    onSignIn={onSignIn}
                    onCreate={() => navigate('/new')}
                />
            ) : (
                <>
                    <div className={`${gridColumnsClass} gap-4 mt-6`}>
                        {filteredRecipes.map(recipe => (
                            <RecipeCard
                                key={recipe.id}
                                recipe={recipe}
                                onClick={() => onRecipeClick(recipe)}
                                favorited={isFavorited(recipe.id)}
                                onToggleFavorite={() => onBookmarkClick(recipe.id)}
                                liked={userLiked(recipe.id)}
                                likeCount={likeCount(recipe.id)}
                                onToggleLike={() => onLikeClick(recipe.id)}
                            />
                        ))}
                    </div>

                    {/* Infinity-scroll sentinel + indicators. The sentinel
                        triggers the next page fetch as it approaches the
                        viewport. When we know we've reached the end
                        (hasMore=false AND we've loaded more than one
                        page), show a quiet ✦ marker. Sentinel skipped
                        whenever any client-side filter is active (search
                        OR basket) since "more recipes" don't necessarily
                        match the filter and the apparent infinite scroll
                        would look broken if the next page returned zero
                        new visible cards. */}
                    {!searchTerm && !basketActive && !dietaryFilterActive && hasMore && (
                        <div ref={sentinelRef} aria-hidden="true" className="h-1 w-full" />
                    )}
                    {loadingMore && (
                        <p className="text-center font-display italic text-rose py-6" role="status">
                            Loading more recipes…
                        </p>
                    )}
                    {!searchTerm && !basketActive && !dietaryFilterActive && !hasMore && recipes.length > PAGE_SIZE && (
                        <p aria-hidden="true" className="text-center text-tan text-xl py-6">✦</p>
                    )}
                </>
                )}
            </div>
        </div>
    )
}

// Distinct empty states for the home grid:
//   - fridge basket filter matches nothing (offer to edit the basket)
//   - search returned nothing (offer to clear)
//   - no recipes exist at all, viewer is signed in (offer to create)
//   - no recipes exist at all, viewer is anonymous (offer to sign in)
// Each carries the same ornamental layout — centered, generous padding,
// the rustic ✦ glyph as a small visual anchor — so empty space reads
// as intentional rather than broken. Basket branch wins over search when
// both are active and yield nothing — opening the fridge is the cheaper
// fix (one click) vs retyping the search.
function EmptyGridState({ searchTerm, basketActive, dietaryFilterActive, hasAnyRecipes, session, onClearSearch, onOpenBasket, onOpenFilter, onSignIn, onCreate }) {
    if (dietaryFilterActive && hasAnyRecipes) {
        return (
            <div className="text-center py-16">
                <p className="text-2xl text-tan mb-4">✦</p>
                <p className="font-display text-xl text-ink mb-2">No recipes match your dietary filters.</p>
                <p className="font-display italic text-rose mb-6">Loosen your allergen exclusions or dietary requirements.</p>
                <button
                    onClick={onOpenFilter}
                    className="px-4 py-2 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors"
                >
                    Open filters
                </button>
            </div>
        )
    }

    if (basketActive && hasAnyRecipes) {
        return (
            <div className="text-center py-16">
                <p className="text-2xl text-tan mb-4">✦</p>
                <p className="font-display text-xl text-ink mb-2">Nothing in your fridge matches.</p>
                <p className="font-display italic text-rose mb-6">Add more ingredients, or open the fridge to clear it.</p>
                <button
                    onClick={onOpenBasket}
                    className="px-4 py-2 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors"
                >
                    Open fridge
                </button>
            </div>
        )
    }

    if (searchTerm && hasAnyRecipes) {
        return (
            <div className="text-center py-16">
                <p className="text-2xl text-tan mb-4">✦</p>
                <p className="font-display text-xl text-ink mb-2">No recipes match "{searchTerm}"</p>
                <p className="font-display italic text-rose mb-6">Try a different word, or browse the full collection.</p>
                <button
                    onClick={onClearSearch}
                    className="px-4 py-2 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors"
                >
                    Clear search
                </button>
            </div>
        )
    }

    if (session) {
        return (
            <div className="text-center py-16">
                <p className="text-2xl text-tan mb-4">✦</p>
                <p className="font-display text-xl text-ink mb-2">Your cookbook is empty.</p>
                <p className="font-display italic text-rose mb-6">Add your first recipe to get started.</p>
                <button
                    onClick={onCreate}
                    className="px-5 py-2.5 bg-rust hover:bg-rust-dark text-paper font-semibold rounded-md transition-colors"
                >
                    + New Recipe
                </button>
            </div>
        )
    }

    return (
        <div className="text-center py-16">
            <p className="text-2xl text-tan mb-4">✦</p>
            <p className="font-display text-xl text-ink mb-2">No public recipes yet.</p>
            <p className="font-display italic text-rose mb-6">Sign in to start your own cookbook.</p>
            <button
                onClick={onSignIn}
                className="px-5 py-2.5 bg-rust hover:bg-rust-dark text-paper font-semibold rounded-md transition-colors"
            >
                Sign In
            </button>
        </div>
    )
}
