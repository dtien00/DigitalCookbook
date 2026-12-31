import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import { supabase } from './lib/supabaseClient'
import { useFavorites } from './hooks/useFavorites'
import { useLikes } from './hooks/useLikes'
import { useAdmin } from './hooks/useAdmin'
import { useOnboarding } from './hooks/useOnboarding'
import { useMfa } from './hooks/useMfa'
import { useFollowing } from './hooks/useFollowing'
import { useNotifications } from './hooks/useNotifications'
import { useReports } from './hooks/useReports'
import { useFridgeBasket } from './hooks/useFridgeBasket'
import { useDietaryFilter } from './hooks/useDietaryFilter'
import { recipeMatchesBasket } from './lib/recipeSearch'
import { useShoppingList } from './hooks/useShoppingList'
import { useRecipeHistory } from './hooks/useRecipeHistory'
import { useRecipeFeed } from './hooks/useRecipeFeed'
import { useBackdrop } from './hooks/useBackdrop'
import { useCookbooks } from './hooks/useCookbooks'
import { useTimers } from './hooks/useTimers'
import { AppServicesProvider } from './context/AppServices'
import ErrorBoundary from './components/ErrorBoundary'
import RouteLoading from './components/RouteLoading'
import HomeView from './routes/HomeView'
import RecipeDetailRoute from './routes/RecipeDetailRoute'
import EditRecipeRoute from './routes/EditRecipeRoute'
import Auth from './components/Auth'
import EnvBanner from './components/EnvBanner'
import FridgeBasket from './components/FridgeBasket'
import DietaryFilterModal from './components/DietaryFilterModal'
import AddToPlanModal from './components/AddToPlanModal'
import OnboardingTour from './components/OnboardingTour'
import TimerWidget from './components/TimerWidget'
import TimerSetSheet from './components/TimerSetSheet'
import RecipeHistory from './components/RecipeHistory'
import { addRecipeToPlan } from './hooks/useMealPlan'

// Route-only views are code-split (FABLE.md §1.1): each becomes its own
// chunk fetched on first navigation, keeping the entry bundle to what the
// two real entry paths (home grid, /recipe/:id deep link) actually need.
// RecipeDetail and the App-level overlays (Auth, FridgeBasket, timers)
// stay eager — they're either an entry path or must render instantly.
const CreateRecipe = lazy(() => import('./components/CreateRecipe'))
const Profile = lazy(() => import('./components/Profile'))
const AuthorProfile = lazy(() => import('./components/AuthorProfile'))
const AdminReports = lazy(() => import('./components/AdminReports'))
const CookbookDetail = lazy(() => import('./components/CookbookDetail'))
const FollowingPhonebook = lazy(() => import('./components/FollowingPhonebook'))
const MyBookmarks = lazy(() => import('./components/MyBookmarks'))
const ShoppingList = lazy(() => import('./components/ShoppingList'))
const MealPlan = lazy(() => import('./components/MealPlan'))

function App() {
    const navigate = useNavigate()
    const location = useLocation()

    const [session, setSession] = useState(null)
    // `sessionLoaded` flips true once supabase.auth.getSession() resolves.
    // Without this sentinel, protected routes that gate on `!session` would
    // navigate to '/' on the first render of a deep-link reload — before
    // the persisted session is restored from local storage.
    const [sessionLoaded, setSessionLoaded] = useState(false)
    const [searchTerm, setSearchTerm] = useState('')

    // Auth STAYS as overlay state — not a route — so its slide-in motion
    // (fixed inset-0 z-50, 450ms ease-out from translate-x-full) can layer
    // over any underlying route without disturbing the address bar.
    // Documented in refs/COSMETICS.md → "Routing".
    const [showAuth, setShowAuth] = useState(false)

    // Grid density toggle. `doubled` flips between the library-size-adaptive
    // default and a 2x-denser variant of the same tier at every breakpoint —
    // e.g. tier 3 goes from 1/2/3/3/4 (base/sm/md/lg/xl) to 2/4/6/6/8.
    // `scrolled` controls visibility of the floating density toggle AND the
    // floating scroll-to-top button — both hidden at the top of the page,
    // both fade in after the user scrolls past the action row.
    const [doubled, setDoubled] = useState(false)
    const [scrolled, setScrolled] = useState(false)

    // Tag chip row collapse state. Collapsed shows the most-used tags only;
    // expanded shows the full list. Threshold below.
    const [tagsExpanded, setTagsExpanded] = useState(false)

    // Profile dropdown menu open/closed state.
    const [menuOpen, setMenuOpen] = useState(false)
    const menuRef = useRef(null)

    // Sort picker open/closed state. Direction memory lives inside
    // sortConfig now (flipping a chevron while the metric is off still
    // updates its dir, just doesn't trigger a refetch on its own — the
    // refetch only fires when sortConfig changes meaningfully, which
    // toggling the chevron does either way).
    const [sortOpen, setSortOpen] = useState(false)
    const sortMenuRef = useRef(null)

    useEffect(() => {
        const handleScroll = () => setScrolled(window.scrollY > 80)
        window.addEventListener('scroll', handleScroll, { passive: true })
        return () => window.removeEventListener('scroll', handleScroll)
    }, [])

    // Close the profile dropdown on outside click or Escape.
    useEffect(() => {
        if (!menuOpen) return
        const onPointerDown = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false)
        }
        const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('pointerdown', onPointerDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [menuOpen])

    // Same close-on-outside-click + Escape pattern for the sort dropdown.
    useEffect(() => {
        if (!sortOpen) return
        const onPointerDown = (e) => {
            if (sortMenuRef.current && !sortMenuRef.current.contains(e.target)) setSortOpen(false)
        }
        const onKey = (e) => { if (e.key === 'Escape') setSortOpen(false) }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('pointerdown', onPointerDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [sortOpen])

    const { isFavorited, toggleFavorite, refetch: refetchFavorites } = useFavorites(session?.user.id)
    const { likeCount, userLiked, toggleLike, seedCounts, fetchCounts, refetch: refetchLikes } = useLikes(session?.user.id)
    const { isAdmin, loading: adminLoading } = useAdmin(session?.user.id)
    // First-run onboarding tour (Stage M). Column-only gate — shows for
    // signed-in users who've never dismissed it. Rendered only on the home
    // route (below) so it greets new users on the grid, not mid-task.
    const { showTour, dismiss: dismissOnboarding } = useOnboarding(session?.user.id)
    const mfa = useMfa(session?.user.id)
    const { isFollowing, getNotifyPref, toggleFollow, setNotifyPref } = useFollowing(session?.user.id)
    const { notifications, unreadCount, markRead, markAllRead } = useNotifications(session?.user.id)
    const { submitReport } = useReports(session)

    // Fridge basket — persistent ingredient list (localStorage). Lives at the
    // App level so the modal can mount above any route and so basket state
    // survives route changes. Filter coupling lands in a follow-up Stage 10
    // item; for now the basket is purely additive.
    const { basket, addIngredient, removeIngredient, clearBasket } = useFridgeBasket()

    // Dietary filter (Stage N) — allergen-exclusion / dietary-requirement
    // selection, localStorage-backed. App-level like the basket so the modal
    // mounts above any route and the trigger badge stays live. Grid filtering
    // + signed-in profile sync land in the next Stage N item.
    const {
        excludedAllergens,
        requiredDietary,
        toggleAllergen,
        toggleDietary,
        clearDietaryFilter,
        dietaryFilterActive,
    } = useDietaryFilter(session?.user?.id)

    // Shopping list (Stage N+2a) — cumulative cross-recipe "what to buy" list,
    // also localStorage-backed. App-level for the same reasons as the basket:
    // the count badge in the header stays live as recipes are sent to it, and
    // the /shopping-list page reads the same in-memory instance via props.
    const {
        items: shoppingItems,
        addRecipe: addToShoppingList,
        removeItem: removeShoppingItem,
        removeRecipe: removeShoppingRecipe,
        recentlyRemoved: shoppingRecentlyRemoved,
        restoreRemoved: restoreShoppingRemoved,
        dismissRemoved: dismissShoppingRemoved,
        clearList: clearShoppingList,
    } = useShoppingList()

    // Recipe history (Recipe History) — recently-viewed breadcrumbs, App-level
    // so the count badge on the home FAB stays live and the drawer can overlay
    // any route. sessionStorage-backed (browsing-session lifetime), fed by the
    // RecipeDetailRoute view effect below. See useRecipeHistory for why entries
    // are snapshots, not ids.
    const { history: recipeHistory, pushRecipe: pushRecipeHistory, clearHistory: clearRecipeHistory } = useRecipeHistory()
    const [historyOpen, setHistoryOpen] = useState(false)
    const historyTriggerRef = useRef(null)

    // Cooking-mode timer (Stage 19) — App-level so a running timer survives the
    // CookingMode <-> RecipeDetail boundary and route changes, and the floating
    // <TimerWidget> overlays any surface. The set sheet is opened from the
    // CookingMode header, the RecipeDetail "Timer" button, and the widget itself.
    const {
        timers,
        startTimer,
        pauseTimer,
        resumeTimer,
        resetTimer,
        addMinute: addTimerMinute,
        dismissTimer,
    } = useTimers()
    const [timerSheetOpen, setTimerSheetOpen] = useState(false)

    // Backdrop preference — written to data-backdrop on <html> by the hook
    // so the .paper-grain treatment swaps via CSS at every consumer surface
    // without per-component plumbing. Lives at App level (single source of
    // truth) and is passed into Profile so the Appearance tab can change it.
    const { backdrop, chooseBackdrop } = useBackdrop()

    // Cookbooks (Stage 14 item 1) — own cookbooks + recipe-membership.
    // Lives at App level so the future "Add to cookbook…" picker on
    // RecipeDetail and the Cookbook shelf on Profile share one source
    // of truth. Anonymous viewers get an empty list + no-op mutators.
    const cookbooksApi = useCookbooks(session?.user.id)

    const [basketOpen, setBasketOpen] = useState(false)
    const basketTriggerRef = useRef(null)

    // Dietary filter modal open-state + trigger ref (focus returns here on close).
    const [filterOpen, setFilterOpen] = useState(false)
    const filterTriggerRef = useRef(null)

    // Recipe pending an "Add to plan" cell choice (home-card affordance), or
    // null when the modal is closed.
    const [addToPlanRecipe, setAddToPlanRecipe] = useState(null)

    // The latest navigate, for the auth listener below. useNavigate hands out
    // a new function on every pathname change, and the listener's effect used
    // to depend on it: every navigation re-subscribed and re-read the session,
    // and each re-read is a new session object that reloaded the home grid
    // (pinned by e2e/session.spec.js).
    const navigateRef = useRef(navigate)
    useEffect(() => { navigateRef.current = navigate })

    useEffect(() => {
        // Check initial session
        supabase.auth.getSession().then(({ data: { session } }) => {
            setSession(session)
            setSessionLoaded(true)
        })

        // Listen for auth changes
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            setSession(session)
            if (event === 'PASSWORD_RECOVERY') {
                navigateRef.current('/profile')
            }
            // Close the auth view once a session is established
            if (session) {
                setShowAuth(false)
            }
            // On sign-out specifically, route back to home so re-login
            // always lands on a clean grid, not a stale sub-page. Gated
            // on `event === 'SIGNED_OUT'` rather than `!session` because
            // onAuthStateChange ALSO fires `INITIAL_SESSION` with a null
            // session on every page load for anonymous users — without
            // the event check, every deep link (e.g. /recipe/:id pasted
            // into a fresh tab) would bounce to / immediately on mount.
            if (event === 'SIGNED_OUT') {
                navigateRef.current('/')
                setMenuOpen(false)
            }
        })

        return () => subscription.unsubscribe()
    }, [])

    // The home grid's recipe feed (paging, sort, fetch): hooks/useRecipeFeed.
    // App-level because the rows outlive the home route — the recipe and edit
    // routes look recipes up in them, and the fridge modal counts against them.
    const {
        recipes, loading, totalCount, hasMore, loadingMore,
        sortConfig, setSortConfig,
        loadMore,
        refresh: refreshRecipes,
    } = useRecipeFeed({ userId: session?.user?.id ?? null, sessionLoaded, seedCounts })

    const handleLogout = async () => {
        const { error } = await supabase.auth.signOut()
        // "AuthSessionMissingError" means the JWT already expired and Supabase
        // cleared it from localStorage before we called signOut — treat it as a
        // successful logout. Any other error is unexpected and worth surfacing.
        if (error && error.name !== 'AuthSessionMissingError') {
            toast.error('Sign-out failed: ' + error.message)
            return
        }
        // Force-clear React state in case onAuthStateChange doesn't fire
        // (it won't if the session was already missing on Supabase's side).
        setSession(null)
        navigate('/')
        setMenuOpen(false)
    }

    const handleRecipeDeleted = () => {
        navigate('/')
        refreshRecipes()
    }

    const handleRecipeClick = (recipe) => {
        navigate(`/recipe/${recipe.id}`)
    }

    // Pick a recipe from the history drawer → close it and navigate.
    const handleHistorySelect = (recipeId) => {
        setHistoryOpen(false)
        navigate(`/recipe/${recipeId}`)
        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });

    }

    // Bookmark click handler — anonymous users get the sign-in CTA, signed-in users toggle.
    const handleBookmarkClick = (recipeId) => {
        if (!session) {
            setShowAuth(true)
            return
        }
        toggleFavorite(recipeId)
    }

    // Like click handler — same anonymous-prompt-vs-toggle dispatch as bookmarks.
    const handleLikeClick = (recipeId) => {
        if (!session) {
            setShowAuth(true)
            return
        }
        toggleLike(recipeId)
    }

    // "Add to plan" from a recipe card → open the day/meal picker. Only wired
    // for signed-in users (meal plans are private), so unlike bookmark/like it
    // needs no anonymous branch.
    const handleAddToPlanRequest = (recipe) => {
        setAddToPlanRecipe(recipe)
    }

    const handleAddToPlanConfirm = async (dateISO, slot) => {
        if (!addToPlanRecipe || !session) return
        const { error } = await addRecipeToPlan(session.user.id, dateISO, slot, addToPlanRecipe.id)
        if (error) toast.error('Could not add to plan: ' + error.message)
        else toast.success(`Added "${addToPlanRecipe.title}" to your plan`)
        setAddToPlanRecipe(null)
    }

    // Bundled "shared" props for the home view + recipe detail wrapper.
    // Defined once so each <Route> JSX is short and changes to the shape
    // (e.g. adding a new handler) only need one update, not five.
    const homeViewProps = {
        session, recipes, loading, totalCount, hasMore, loadingMore,
        searchTerm, setSearchTerm,
        sortConfig, setSortConfig,
        sortOpen, setSortOpen, sortMenuRef,
        doubled, setDoubled, scrolled,
        tagsExpanded, setTagsExpanded,
        menuOpen, setMenuOpen, menuRef,
        onLoadMore: loadMore,
        isFavorited, likeCount, userLiked,
        basket,
        basketTriggerRef,
        excludedAllergens, requiredDietary, dietaryFilterActive,
        dietaryFilterCount: excludedAllergens.length + requiredDietary.length,
        filterTriggerRef,
        onOpenFilter: () => setFilterOpen(true),
        onToggleAllergen: toggleAllergen,
        onToggleDietary: toggleDietary,
        onClearDietaryFilter: clearDietaryFilter,
        notifications, unreadCount, markRead, markAllRead,
        shoppingCount: shoppingItems.length,
        historyCount: recipeHistory.length,
        historyTriggerRef,
        onOpenHistory: () => setHistoryOpen(true),
        onOpenBasket: () => setBasketOpen(true),
        onRecipeClick: handleRecipeClick,
        onBookmarkClick: handleBookmarkClick,
        onLikeClick: handleLikeClick,
        onLogout: handleLogout,
        onSignIn: () => setShowAuth(true),
        isAdmin,
    }

    // The recipe editor calls this when it's done (EditRecipeRoute reaches it
    // as onRecipeSaved). A saved draft lands on the Profile's Drafts tab
    // (Stage 23b). The grid reloads unless the editor says nothing on it
    // changed (saving or leaving a draft, a batch that published nothing):
    // a reload puts it back on page one.
    const handleCreateComplete = ({ toDrafts = false, refreshGrid = true } = {}) => {
        navigate(toDrafts ? '/profile?tab=drafts' : '/')
        if (refreshGrid) refreshRecipes()
    }

    // What the recipe and edit pages read with useAppServices()
    // (src/context/AppServices.js), in place of the props list RecipeDetailRoute
    // used to pass on to RecipeDetail one name at a time.
    const appServices = {
        session, isAdmin, mfa, excludedAllergens,
        // The home feed's rows: the recipe and edit pages look a recipe up
        // here before fetching it.
        recipes,
        isFavorited, userLiked, likeCount, seedCounts,
        refetchLikes, refetchFavorites,
        // These two ask a signed-out visitor to sign in first.
        toggleBookmark: handleBookmarkClick,
        toggleLike: handleLikeClick,
        requireAuth: () => setShowAuth(true),
        // Signed in only: the meal plan is per account.
        addToPlan: session ? handleAddToPlanRequest : undefined,
        cookbooks: cookbooksApi.cookbooks,
        isRecipeInCookbook: cookbooksApi.isRecipeInCookbook,
        addRecipeToCookbook: cookbooksApi.addRecipeToCookbook,
        removeRecipeFromCookbook: cookbooksApi.removeRecipeFromCookbook,
        createCookbook: cookbooksApi.createCookbook,
        addToShoppingList,
        submitReport,
        openTimerSheet: () => setTimerSheetOpen(true),
        startTimer,
        pushRecipeHistory,
        // Both go back to the grid and reload it in the current sort.
        onRecipeSaved: handleCreateComplete,
        onRecipeDeleted: handleRecipeDeleted,
    }

    // Protected routes. Until getSession() resolves, `session` is null even
    // for a signed-in user, so gating on `session` alone bounced every reload
    // or pasted link of a protected page to '/' (the Playwright smoke suite's
    // first run caught it on /new, /bookmarks and /profile). Wait for the
    // `sessionLoaded` sentinel — the same one AdminReports already uses —
    // showing the route loader, then decide. Takes a render function rather
    // than an element, so props like `session.user.id` are only evaluated
    // once a session exists.
    const requireSession = (render) => {
        if (!sessionLoaded) return <RouteLoading />
        return session ? render() : <Navigate to="/" replace />
    }

    return (
        <>
            <EnvBanner />
            {/* Route-level error boundary (FABLE.md §4.1): a render crash in
                any routed view shows a reload card instead of white-screening
                the whole app. Keyed by pathname inside, so navigating away
                from a crashed route recovers without a reload. */}
            <ErrorBoundary>
            <AppServicesProvider value={appServices}>
            <Suspense fallback={<RouteLoading />}>
            <Routes>
                <Route path="/" element={<HomeView {...homeViewProps} />} />
                <Route path="/recipe/:id" element={<RecipeDetailRoute />} />
                <Route
                    path="/shopping-list"
                    element={
                        <ShoppingList
                            items={shoppingItems}
                            onRemove={removeShoppingItem}
                            onRemoveRecipe={removeShoppingRecipe}
                            recentlyRemoved={shoppingRecentlyRemoved}
                            onRestore={restoreShoppingRemoved}
                            onDismiss={dismissShoppingRemoved}
                            onClear={clearShoppingList}
                            onImport={addToShoppingList}
                        />
                    }
                />
                <Route
                    path="/plan"
                    element={requireSession(() => (
                        <MealPlan
                            session={session}
                            onBack={() => navigate('/')}
                            onRecipeClick={handleRecipeClick}
                            addToShoppingList={addToShoppingList}
                            basket={basket}
                            onViewShoppingList={() => navigate('/shopping-list')}
                        />
                    ))}
                />
                <Route
                    path="/recipe/:id/edit"
                    element={requireSession(() => (
                        <EditRecipeRoute />
                    ))}
                />
                <Route
                    path="/new"
                    element={requireSession(() => (
                        <CreateRecipe userId={session.user.id} onComplete={handleCreateComplete} />
                    ))}
                />
                <Route
                    path="/profile"
                    element={requireSession(() => (
                        <Profile
                            session={session}
                            onBack={() => navigate('/')}
                            onRecipeClick={handleRecipeClick}
                            isFavorited={isFavorited}
                            onToggleFavorite={handleBookmarkClick}
                            likeCount={likeCount}
                            userLiked={userLiked}
                            seedCounts={seedCounts}
                            onToggleLike={handleLikeClick}
                            backdrop={backdrop}
                            onChooseBackdrop={chooseBackdrop}
                            cookbooks={cookbooksApi.cookbooks}
                            createCookbook={cookbooksApi.createCookbook}
                            deleteCookbook={cookbooksApi.deleteCookbook}
                            cookbooksLoading={cookbooksApi.loading}
                            isAdmin={isAdmin}
                            mfa={mfa}
                        />
                    ))}
                />
                <Route
                    path="/profile/following"
                    element={requireSession(() => (
                        <FollowingPhonebook
                            session={session}
                            isFollowing={isFollowing}
                            onUnfollow={toggleFollow}
                            isFavorited={isFavorited}
                            onToggleFavorite={handleBookmarkClick}
                            likeCount={likeCount}
                            userLiked={userLiked}
                            seedCounts={seedCounts}
                            onToggleLike={handleLikeClick}
                        />
                    ))}
                />
                <Route
                    path="/profile/:id"
                    element={
                        <AuthorProfile
                            session={session}
                            isFavorited={isFavorited}
                            onToggleFavorite={handleBookmarkClick}
                            likeCount={likeCount}
                            userLiked={userLiked}
                            seedCounts={seedCounts}
                            onToggleLike={handleLikeClick}
                            isFollowing={isFollowing}
                            getNotifyPref={getNotifyPref}
                            onToggleFollow={(authorId) => {
                                if (!session) { setShowAuth(true); return }
                                toggleFollow(authorId)
                            }}
                            onSetNotifyPref={setNotifyPref}
                            onRequireAuth={() => setShowAuth(true)}
                            submitReport={submitReport}
                        />
                    }
                />
                <Route
                    path="/cookbook/:id"
                    element={
                        <CookbookDetail
                            session={session}
                            cookbooks={cookbooksApi.cookbooks}
                            updateCookbook={cookbooksApi.updateCookbook}
                            deleteCookbook={cookbooksApi.deleteCookbook}
                            addRecipeToCookbook={cookbooksApi.addRecipeToCookbook}
                            removeRecipeFromCookbook={cookbooksApi.removeRecipeFromCookbook}
                            isFavorited={isFavorited}
                            onToggleFavorite={handleBookmarkClick}
                            likeCount={likeCount}
                            userLiked={userLiked}
                            fetchCounts={fetchCounts}
                            onToggleLike={handleLikeClick}
                        />
                    }
                />
                <Route
                    path="/bookmarks"
                    element={requireSession(() => (
                        <MyBookmarks
                            session={session}
                            onBack={() => navigate('/')}
                            onRecipeClick={handleRecipeClick}
                            isFavorited={isFavorited}
                            onToggleFavorite={handleBookmarkClick}
                            likeCount={likeCount}
                            userLiked={userLiked}
                            fetchCounts={fetchCounts}
                            onToggleLike={handleLikeClick}
                        />
                    ))}
                />
                <Route
                    path="/admin/reports"
                    element={
                        <AdminReports
                            session={session}
                            sessionLoaded={sessionLoaded}
                            isAdmin={isAdmin}
                            adminLoading={adminLoading}
                            mfa={mfa}
                        />
                    }
                />
                {/* Unknown route → home. Keeps the URL bar from displaying a 404
                    that the app can't render. Replaces in history so the back
                    button doesn't trap the user on the bad URL. */}
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </AppServicesProvider>
            </ErrorBoundary>
            <div
                aria-hidden={!showAuth}
                className={`fixed inset-0 z-50 transition-transform duration-[450ms] ease-out ${showAuth ? 'translate-x-0' : 'translate-x-full pointer-events-none'}`}
            >
                <Auth onBack={() => setShowAuth(false)} />
            </div>
            <FridgeBasket
                isOpen={basketOpen}
                onClose={() => setBasketOpen(false)}
                basket={basket}
                onAdd={addIngredient}
                onRemove={removeIngredient}
                onClear={clearBasket}
                openerRef={basketTriggerRef}
                // Live preview of how many loaded recipes the current basket
                // narrows to. Scoped to basket-only (ignores the active
                // search) so the modal stays conceptually about the fridge
                // rather than mirroring the home view's combined filters.
                // Counts against the loaded set, same scope as the filter
                // itself — documented in the modal copy.
                matchCount={basket.length === 0
                    ? recipes.length
                    : recipes.filter(r => recipeMatchesBasket(r, basket)).length}
                loadedCount={recipes.length}
            />
            <DietaryFilterModal
                isOpen={filterOpen}
                onClose={() => setFilterOpen(false)}
                excludedAllergens={excludedAllergens}
                requiredDietary={requiredDietary}
                onToggleAllergen={toggleAllergen}
                onToggleDietary={toggleDietary}
                onClear={clearDietaryFilter}
                openerRef={filterTriggerRef}
            />
            <RecipeHistory
                isOpen={historyOpen}
                onClose={() => setHistoryOpen(false)}
                history={recipeHistory}
                onClear={clearRecipeHistory}
                onSelect={handleHistorySelect}
                openerRef={historyTriggerRef}
            />
            {addToPlanRecipe && (
                <AddToPlanModal
                    recipe={addToPlanRecipe}
                    onClose={() => setAddToPlanRecipe(null)}
                    onAdd={handleAddToPlanConfirm}
                />
            )}
            {/* First-run onboarding tour. Home route only so it greets new
                users on the grid rather than interrupting a sub-page; the
                hook's column-only gate handles the "show once" logic. */}
            {showTour && location.pathname === '/' && (
                <OnboardingTour onDismiss={dismissOnboarding} />
            )}
            {/* Cooking-mode timer (Stage 19) — floating stack + quick-set sheet.
                Both portal to <body>; the widget renders nothing when there are
                no timers, so it's inert on every other surface. */}
            <TimerWidget
                timers={timers}
                onPause={pauseTimer}
                onResume={resumeTimer}
                onReset={resetTimer}
                onAddMinute={addTimerMinute}
                onDismiss={dismissTimer}
                onAddTimer={() => setTimerSheetOpen(true)}
            />
            <TimerSetSheet
                open={timerSheetOpen}
                onClose={() => setTimerSheetOpen(false)}
                onStart={startTimer}
            />
        </>
    )
}

export default App
