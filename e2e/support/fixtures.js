// Seed data for the Playwright smoke suite. Shaped like the real tables (see
// DATABASE_SCHEMA.md and the numbered migrations) so the app renders it
// through its normal code paths. Every spec gets a fresh deep copy via
// seedTables(), so a write in one test can never leak into the next.

export const USERS = {
    ada: {
        id: '00000000-0000-4000-8000-00000000a0a0',
        email: 'ada@example.test',
        password: 'smoke-test-password',
        username: 'ada',
        full_name: 'Ada Author',
    },
    ben: {
        id: '00000000-0000-4000-8000-00000000b0b0',
        email: 'ben@example.test',
        password: 'smoke-test-password',
        username: 'ben',
        full_name: 'Ben Baker',
    },
    // An admin with an authenticator app set up. Signed in, her session is at
    // aal1, so the moderation tools ask for TOTP_CODE before they unlock.
    cleo: {
        id: '00000000-0000-4000-8000-00000000c0c0',
        email: 'cleo@example.test',
        password: 'smoke-test-password',
        username: 'cleo',
        full_name: 'Cleo Moderator',
        is_admin: true,
        factors: [{
            id: '00000000-0000-4000-8000-0000000fac70',
            factor_type: 'totp',
            friendly_name: 'Authenticator app',
            status: 'verified',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
        }],
    },
}

// The one code the stub's authenticator check accepts.
export const TOTP_CODE = '123456'

const profile = (u) => ({
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    avatar_url: null,
    is_admin: !!u.is_admin,
    // Set, so the first-run tour stays out of the way of every spec.
    onboarding_dismissed_at: '2026-01-01T00:00:00Z',
    notify_on_new_recipe: true,
})

const recipe = (id, author, title, extra = {}) => ({
    id,
    author_id: author.id,
    title,
    description: `${title}, from the smoke-test fixtures.`,
    servings: 4,
    is_public: true,
    image_url: null,
    tags: [],
    allergens: [],
    dietary: [],
    created_at: '2026-11-01T12:00:00Z',
    ...extra,
})

export const RECIPES = {
    soup: recipe('10000000-0000-4000-8000-000000000001', USERS.ada, 'Leek and Potato Soup', {
        tags: ['soup', 'vegetarian'],
        dietary: ['vegetarian'],
        created_at: '2026-11-03T12:00:00Z',
    }),
    bread: recipe('10000000-0000-4000-8000-000000000002', USERS.ben, 'Weeknight Focaccia', {
        tags: ['bread'],
        allergens: ['gluten'],
        created_at: '2026-11-02T12:00:00Z',
    }),
    salad: recipe('10000000-0000-4000-8000-000000000003', USERS.ada, 'Charred Corn Salad', {
        tags: ['salad', 'summer'],
        created_at: '2026-11-01T12:00:00Z',
    }),
}

const ingredient = (recipeId, order, name, quantity, unit, section = null) => ({
    id: `${recipeId.slice(0, 30)}${String(order).padStart(6, '0')}`,
    recipe_id: recipeId,
    name,
    quantity,
    unit,
    notes: null,
    section,
    order_index: order,
})

const step = (recipeId, n, instruction, duration_seconds = null) => ({
    id: `${recipeId.slice(0, 29)}9${String(n).padStart(6, '0')}`,
    recipe_id: recipeId,
    step_number: n,
    instruction,
    photo_path: null,
    duration_seconds,
})

export function seedTables() {
    const s = RECIPES.soup.id
    const b = RECIPES.bread.id
    const c = RECIPES.salad.id
    return structuredClone({
        profiles: [profile(USERS.ada), profile(USERS.ben), profile(USERS.cleo)],
        recipes: [RECIPES.soup, RECIPES.bread, RECIPES.salad],
        ingredients: [
            ingredient(s, 0, 'Leeks', 2, ''),
            ingredient(s, 1, 'Potatoes', 500, 'g'),
            ingredient(s, 2, 'Vegetable stock', 1, 'l'),
            ingredient(b, 0, 'Bread flour', 500, 'g'),
            ingredient(b, 1, 'Olive oil', 60, 'ml'),
            ingredient(c, 0, 'Corn cobs', 4, ''),
            ingredient(c, 1, 'Lime', 1, ''),
        ],
        steps: [
            step(s, 1, 'Soften the leeks in butter.'),
            step(s, 2, 'Add potatoes and stock, then simmer until tender.', 1200),
            step(s, 3, 'Blend until smooth and season.'),
            step(b, 1, 'Mix, rest, and dimple the dough.'),
            step(b, 2, 'Bake until golden.', 1500),
            step(c, 1, 'Char the corn over high heat.'),
            step(c, 2, 'Toss with lime and salt.'),
        ],
        likes: [{ id: 'like-1', recipe_id: s, user_id: USERS.ben.id, created_at: '2026-11-04T00:00:00Z' }],
        favorites: [],
        follows: [],
        comments: [],
        comment_likes: [],
        cookbooks: [],
        cookbook_recipes: [],
        meal_plans: [],
        notifications: [],
        reports: [],
    })
}

// `count` public recipes by Ben, all older than every fixture recipe so the
// fixtures stay on the grid's first page. For the specs that need more than
// one 20-recipe page.
export function fillerRecipes(count) {
    return Array.from({ length: count }, (_, i) => {
        const n = String(i).padStart(2, '0')
        return {
            id: `20000000-0000-4000-8000-0000000000${n}`,
            author_id: USERS.ben.id,
            title: `Filler recipe ${n}`,
            description: 'Padding for the specs that page through the grid.',
            servings: 2,
            is_public: true,
            image_url: null,
            tags: [],
            allergens: [],
            dietary: [],
            created_at: new Date(Date.UTC(2026, 0, 1, 0, 59 - i)).toISOString(),
        }
    })
}
