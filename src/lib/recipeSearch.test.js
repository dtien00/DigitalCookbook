import { describe, it, expect } from 'vitest'
import { parseSearch, recipeMatchesSearch, tokenizeIngredient, recipeMatchesBasket } from './recipeSearch'

const recipe = (extra = {}) => ({
    title: 'Charred Corn Salad',
    description: 'Smoky corn with lime and chili.',
    tags: ['Salad', 'summer'],
    ingredients: [{ name: 'Corn cobs' }, { name: 'Extra-virgin olive oil' }, { name: '2 eggs' }],
    ...extra,
})

describe('parseSearch', () => {
    it('is mode none for empty, whitespace-only or missing input', () => {
        expect(parseSearch('')).toEqual({ mode: 'none', tokens: [] })
        expect(parseSearch('   ')).toEqual({ mode: 'none', tokens: [] })
        expect(parseSearch(undefined)).toEqual({ mode: 'none', tokens: [] })
    })

    it('is tag mode when there is a comma, with trimmed lowercase tokens', () => {
        expect(parseSearch(' Italian , Quick ')).toEqual({ mode: 'tag', tokens: ['italian', 'quick'] })
    })

    it('drops empty tokens, so a trailing comma still means one tag', () => {
        expect(parseSearch('italian,')).toEqual({ mode: 'tag', tokens: ['italian'] })
    })

    it('treats a lone comma as no search at all', () => {
        expect(parseSearch(',')).toEqual({ mode: 'none', tokens: [] })
        expect(parseSearch(' , , ')).toEqual({ mode: 'none', tokens: [] })
    })

    it('is hybrid mode for one word, text mode for a phrase', () => {
        expect(parseSearch(' Vegetarian ')).toEqual({ mode: 'hybrid', tokens: ['vegetarian'] })
        expect(parseSearch('Corn  Salad')).toEqual({ mode: 'text', tokens: ['corn  salad'] })
    })
})

describe('recipeMatchesSearch', () => {
    const matches = (raw, r = recipe()) => recipeMatchesSearch(r, parseSearch(raw))

    it('passes everything when there is no search', () => {
        expect(matches('')).toBe(true)
    })

    it('tag mode needs every tag, matched exactly and case-insensitively', () => {
        expect(matches('salad, summer')).toBe(true)
        expect(matches('salad, winter')).toBe(false)
        // A tag search never falls back to the title.
        expect(matches('corn,')).toBe(false)
    })

    it('hybrid mode matches a tag or a title/description substring', () => {
        expect(matches('summer')).toBe(true) // tag only
        expect(matches('smoky')).toBe(true) // description only
        expect(matches('CHARRED')).toBe(true) // title, any case
        expect(matches('soup')).toBe(false)
    })

    it('text mode matches the phrase in the title or description only', () => {
        expect(matches('corn salad')).toBe(true)
        expect(matches('with lime')).toBe(true)
        expect(matches('salad summer')).toBe(false)
    })

    it('copes with a recipe that has no tags or description', () => {
        const bare = recipe({ tags: null, description: null })
        expect(matches('summer', bare)).toBe(false)
        expect(matches('corn', bare)).toBe(true)
        expect(matches('salad,', bare)).toBe(false)
    })
})

describe('tokenizeIngredient', () => {
    it('splits on non-word characters and lowercases', () => {
        expect(tokenizeIngredient('Cherry Tomatoes!')).toEqual(['cherry', 'tomatoes'])
        expect(tokenizeIngredient('extra-virgin olive oil')).toEqual(['extra', 'virgin', 'olive', 'oil'])
    })

    it('returns no tokens for empty input or punctuation alone', () => {
        expect(tokenizeIngredient('')).toEqual([])
        expect(tokenizeIngredient(null)).toEqual([])
        expect(tokenizeIngredient(' - ')).toEqual([])
    })
})

describe('recipeMatchesBasket', () => {
    it('an empty basket matches every recipe', () => {
        expect(recipeMatchesBasket(recipe(), [])).toBe(true)
    })

    it('matches whole words: "egg" finds neither "2 eggs" nor "Eggplant"', () => {
        // "2 eggs" tokenizes to ["2", "eggs"], which has no standalone "egg".
        expect(recipeMatchesBasket(recipe(), ['egg'])).toBe(false)
        expect(recipeMatchesBasket(recipe(), ['eggs'])).toBe(true)
        expect(recipeMatchesBasket(recipe({ ingredients: [{ name: 'Eggplant' }] }), ['egg'])).toBe(false)
    })

    it('a multi-word entry needs all its words, in any ingredient', () => {
        expect(recipeMatchesBasket(recipe(), ['olive oil'])).toBe(true)
        expect(recipeMatchesBasket(recipe({ ingredients: [{ name: 'Olives' }] }), ['olive oil'])).toBe(false)
        // The words can come from different ingredient rows.
        expect(recipeMatchesBasket(recipe(), ['corn oil'])).toBe(true)
    })

    it('needs every basket entry to match', () => {
        expect(recipeMatchesBasket(recipe(), ['corn', 'eggs'])).toBe(true)
        expect(recipeMatchesBasket(recipe(), ['corn', 'leeks'])).toBe(false)
    })

    it('an entry with no word characters matches nothing', () => {
        expect(recipeMatchesBasket(recipe(), ['!!'])).toBe(false)
    })

    it('a recipe without embedded ingredients matches no non-empty basket', () => {
        expect(recipeMatchesBasket(recipe({ ingredients: undefined }), ['corn'])).toBe(false)
    })
})
