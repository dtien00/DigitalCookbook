// Home-grid search and fridge-basket matching. Pure functions, no React:
// moved out of App.jsx (Stage 20 §2.1) so they can be unit-tested and so the
// filter strategy stays swappable. HomeView composes them with the dietary
// filter (lib/dietaryTags) in one .filter() pass; App uses recipeMatchesBasket
// for the fridge modal's live match count.

// Parses the search input into one of four modes:
//   - none: empty / whitespace-only input
//   - tag: comma present in raw input → split, trim, lowercase each token;
//     empty tokens dropped so "italian," still parses as one tag
//   - hybrid: single token with no whitespace → match against tags exactly
//     OR substring-match title/description. Catches the common case where
//     a user types one word ("vegetarian") and wants both tag-matches and
//     recipes whose title/description happens to contain the word.
//   - text: multi-word input (has whitespace, no comma) → substring match
//     on title/description only, since tags are normalized to single words
//     and an exact tag match against a multi-word query would never hit.
// Splitting on the *raw* string (not the trimmed one) is intentional so a
// lone comma still triggers tag mode; the empty-token filter then yields
// an empty array → no match, which is the right behavior for "just a comma".
export function parseSearch(raw) {
    if (!raw || !raw.trim()) return { mode: 'none', tokens: [] }
    if (raw.includes(',')) {
        const tokens = raw.split(',').map(t => t.trim().toLowerCase()).filter(Boolean)
        if (tokens.length === 0) return { mode: 'none', tokens: [] }
        return { mode: 'tag', tokens }
    }
    const trimmed = raw.trim().toLowerCase()
    if (!/\s/.test(trimmed)) return { mode: 'hybrid', tokens: [trimmed] }
    return { mode: 'text', tokens: [trimmed] }
}

// True iff `recipe` passes a parseSearch() result:
//   - none: everything passes
//   - tag: the recipe carries every token as a tag (case-insensitive, exact)
//   - hybrid: the one token is a tag, or a substring of title/description
//   - text: the phrase is a substring of title/description
export function recipeMatchesSearch(recipe, { mode, tokens }) {
    if (mode === 'none') return true
    if (mode === 'tag') {
        const recipeTagsLower = (recipe.tags || []).map(t => t.toLowerCase())
        return tokens.every(token => recipeTagsLower.includes(token))
    }
    const q = tokens[0]
    if (mode === 'hybrid') {
        const recipeTagsLower = (recipe.tags || []).map(t => t.toLowerCase())
        if (recipeTagsLower.includes(q)) return true
    }
    return recipe.title.toLowerCase().includes(q) ||
        (recipe.description?.toLowerCase().includes(q) ?? false)
}

// Lowercase word-boundary tokenize. "Cherry Tomatoes!" → ["cherry", "tomatoes"].
// Used by the fridge-basket matcher — splitting on /\W+/ is the v1 false-
// positive killer ("egg" in the basket matches "2 eggs" in a recipe but
// NOT "eggplant", because eggplant tokenizes to ["eggplant"] which doesn't
// contain the standalone token "egg").
export function tokenizeIngredient(s) {
    if (!s) return []
    return s.toLowerCase().split(/\W+/).filter(Boolean)
}

// True iff every basket entry's tokens all appear in the recipe's combined
// ingredient-name token set. Multi-word basket entries ("olive oil") split
// into ["olive", "oil"] and BOTH must appear — so "olive oil" in the basket
// matches a recipe ingredient like "extra-virgin olive oil" but NOT a
// recipe that only has "olives".
//
// Empty basket trivially passes — caller should still check basket.length
// before deciding whether to filter, to skip the per-recipe token-set
// build for the common no-basket case.
//
// When this moves server-side (likely a `tsvector` column on ingredients +
// a single SQL query with all basket tokens), this helper disappears and the
// call site changes to a server query — the basket hook's API stays unchanged.
export function recipeMatchesBasket(recipe, basket) {
    if (basket.length === 0) return true
    const recipeTokens = new Set()
    ;(recipe.ingredients || []).forEach(ing => {
        tokenizeIngredient(ing.name).forEach(t => recipeTokens.add(t))
    })
    return basket.every(basketItem => {
        const itemTokens = tokenizeIngredient(basketItem)
        return itemTokens.length > 0 && itemTokens.every(t => recipeTokens.has(t))
    })
}
