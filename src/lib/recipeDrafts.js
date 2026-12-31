// Stage 23b — recipe drafts. A draft is an ordinary `recipes` row whose
// `published_at` is NULL (migration 029): visible to its author only, opened
// and test-cooked through the same RecipeDetail / CookingMode / editor as any
// recipe, and published once by the editor's Save Recipe.

// Strictly null. A row read before migration 029, or one whose select didn't
// ask for the column, has `published_at` undefined, and calling every such
// recipe a draft would hide the social buttons on published recipes.
export function isDraftRecipe(recipe) {
    return recipe?.published_at === null
}

// Save draft skips the form's validation, so a draft can have no title yet.
export function draftTitle(recipe) {
    return recipe?.title?.trim() || 'Untitled draft'
}

const DAY_MS = 24 * 60 * 60 * 1000

// "Started today" / "Started yesterday" / "Started 3 days ago", then a date
// once it's more than a week old. Calendar days in the viewer's time zone, so
// a draft begun last night reads "yesterday" this morning. `now` is injectable
// for the specs.
export function describeDraftAge(createdAt, now = new Date()) {
    const started = new Date(createdAt)
    if (Number.isNaN(started.getTime())) return 'Started recently'
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const days = Math.round((startOfDay(now) - startOfDay(started)) / DAY_MS)
    if (days <= 0) return 'Started today'
    if (days === 1) return 'Started yesterday'
    if (days < 7) return `Started ${days} days ago`
    const sameYear = started.getFullYear() === now.getFullYear()
    return `Started ${started.toLocaleDateString(undefined, sameYear
        ? { month: 'short', day: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' })}`
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// The end of a batch import: how many recipes were saved (published) and how
// many were kept as drafts. "2 recipes saved", "1 recipe saved, 2 drafts kept
// for later", "3 drafts kept for later".
export function describeBatchResult(saved, drafted) {
    const parts = []
    if (saved > 0 || drafted === 0) parts.push(`${plural(saved, 'recipe', 'recipes')} saved`)
    if (drafted > 0) parts.push(`${plural(drafted, 'draft', 'drafts')} kept for later`)
    return parts.join(', ')
}

// The /new page's pointer to drafts already in progress.
export function describeDraftsInProgress(count) {
    return `You have ${plural(count, 'draft', 'drafts')} in progress.`
}
