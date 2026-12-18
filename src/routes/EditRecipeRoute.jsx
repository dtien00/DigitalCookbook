import { useState, useEffect, lazy } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAppServices } from '../context/AppServices'

// Code-split like App's other route views (FABLE.md §1.1); the same chunk as
// the /new route's CreateRecipe, fetched on first use of either.
const CreateRecipe = lazy(() => import('../components/CreateRecipe'))

// Edit-recipe route wrapper. Same cache-then-fetch cascade as
// RecipeDetailRoute, plus an author-only guard: only the recipe's author
// can edit, so anyone else who lands on /recipe/:id/edit gets bounced to
// the read-only detail view. The Route-level `session` guard above this
// component handles the anonymous case.
export default function EditRecipeRoute() {
    const { id } = useParams()
    const { recipes, session, onRecipeSaved } = useAppServices()
    const [fetchedRecipe, setFetchedRecipe] = useState(null)
    const [fetchState, setFetchState] = useState('idle')

    const cached = recipes.find(r => r.id === id)
    // Only the fetch for this id counts: after a switch to another id, the
    // previous recipe must not render while the new one loads.
    const recipe = cached || (fetchedRecipe?.id === id ? fetchedRecipe : null)

    useEffect(() => {
        if (cached) {
            setFetchState('idle')
            setFetchedRecipe(null)
            return
        }
        let cancelled = false
        setFetchState('loading')
        supabase.from('recipes').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
            if (cancelled) return
            if (error || !data) {
                setFetchState('notfound')
                setFetchedRecipe(null)
            } else {
                setFetchState('idle')
                setFetchedRecipe(data)
            }
        })
        return () => { cancelled = true }
    }, [id, cached])

    // Leave only once the fetch has said the recipe isn't there. The first
    // render of a deep link or reload comes before the effect above has
    // started the fetch (fetchState is still 'idle' and the grid hasn't
    // loaded), so redirecting on a bare `!recipe` bounced every reload of
    // this page to '/'. The smoke suite's auth spec pins it.
    if (!recipe && fetchState === 'notfound') return <Navigate to="/" replace />
    if (!recipe) {
        return (
            <div className="paper-grain min-h-screen flex items-center justify-center">
                <p className="font-display italic text-rose" role="status">Loading recipe…</p>
            </div>
        )
    }

    if (recipe.author_id !== session.user.id) return <Navigate to={`/recipe/${id}`} replace />

    return <CreateRecipe userId={session.user.id} recipeToEdit={recipe} onComplete={onRecipeSaved} />
}
