import { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAppServices } from '../context/AppServices'
import RecipeDetail from '../components/RecipeDetail'
import { isDraftRecipe } from '../lib/recipeDrafts'

// RecipeDetail route wrapper. URL is /recipe/:id; the recipe lookup is a
// two-tier cascade:
//   1. Cache hit — find by id in the home feed's `recipes` array (already
//      paginated into memory by hooks/useRecipeFeed). Most navigations come from clicking a card
//      in the grid, so the cache will hit ~100% of the time.
//   2. Cache miss — fetch the recipe by id directly. This is the deep-link
//      path: a user pastes /recipe/<uuid> into a fresh tab before any
//      pagination has loaded that recipe, or the recipe sits past the
//      currently-loaded page count.
// RLS handles visibility automatically — private recipes belonging to other
// users return no row, which we surface as a "not found" empty state.
//
// Everything else RecipeDetail needs from App it reads itself, with
// useAppServices(); this wrapper only finds the recipe and says where its
// back, edit and delete actions go.
export default function RecipeDetailRoute() {
    const { id } = useParams()
    const navigate = useNavigate()
    const { recipes, seedCounts, pushRecipeHistory, onRecipeDeleted } = useAppServices()
    const [fetchedRecipe, setFetchedRecipe] = useState(null)
    const [fetchState, setFetchState] = useState('idle') // 'idle' | 'loading' | 'notfound'

    const cached = recipes.find(r => r.id === id)
    const recipe = cached || fetchedRecipe

    // Remember the last recipe we successfully landed on so a left-swipe
    // from the home grid can resume to it (Stage 9). sessionStorage scope
    // matches the kitchen-session lifetime — survives back-button hops,
    // resets when the tab closes.
    useEffect(() => {
        if (recipe?.id) {
            sessionStorage.setItem('lastViewedRecipeId', recipe.id)
            // Also record the view in the Recipe History breadcrumb list. We
            // pass the whole recipe so the hook can snapshot title/image/tags
            // for the drawer — the object is in hand here whether it came from
            // the grid cache or the deep-link fetch. Not a draft (Stage 23b):
            // the history drawer is a list of recipes, and a draft isn't one yet.
            if (!isDraftRecipe(recipe)) pushRecipeHistory(recipe)
        }
        // recipe.id is the meaningful change signal; pushRecipeHistory is a
        // stable useCallback so it doesn't need to be a dep.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [recipe?.id])

    useEffect(() => {
        if (cached) {
            setFetchState('idle')
            setFetchedRecipe(null)
            return
        }
        let cancelled = false
        setFetchState('loading')
        supabase
            // View, not the base table, so a deep-linked recipe (not in the
            // grid cache) still carries `like_count` for the hook to seed —
            // the count no longer comes from a platform-wide scan (§1.2).
            .from('recipes_with_counts')
            .select('*, author:profiles!author_id(id, username, full_name, avatar_url)')
            .eq('id', id)
            .maybeSingle()
            .then(({ data, error }) => {
                if (cancelled) return
                if (error || !data) {
                    setFetchState('notfound')
                    setFetchedRecipe(null)
                } else {
                    setFetchState('idle')
                    setFetchedRecipe(data)
                    seedCounts([data])
                }
            })
        return () => { cancelled = true }
    }, [id, cached, seedCounts])

    if (!recipe && fetchState === 'loading') {
        return (
            <div className="paper-grain min-h-screen flex items-center justify-center">
                <p className="font-display italic text-rose" role="status">Loading recipe…</p>
            </div>
        )
    }

    if (!recipe && fetchState === 'notfound') {
        return (
            <div className="paper-grain min-h-screen">
                <div className="recipe-detail-container">
                    <div className="text-center py-16">
                        <p className="text-2xl text-tan mb-4">✦</p>
                        <p className="font-display text-xl text-ink mb-2">Recipe not found</p>
                        <p className="font-display italic text-rose mb-6">The link may be incorrect, or the recipe is private.</p>
                        <button
                            onClick={() => navigate('/')}
                            className="px-4 py-2 bg-paper-shade hover:bg-tan/40 text-ink font-medium rounded-md transition-colors"
                        >
                            ← Back to recipes
                        </button>
                    </div>
                </div>
            </div>
        )
    }

    if (!recipe) return null

    // A draft is reached from the Drafts tab, so that's where Back and a
    // delete return to; the grid never showed it, so it needs no reload.
    const toDrafts = () => navigate('/profile?tab=drafts')
    const isDraft = isDraftRecipe(recipe)
    return (
        <RecipeDetail
            recipe={recipe}
            onBack={isDraft ? toDrafts : () => navigate('/')}
            onEdit={() => navigate(`/recipe/${recipe.id}/edit`)}
            onDelete={isDraft ? toDrafts : onRecipeDeleted}
        />
    )
}
