// The home feed's infinite scroll. The feed loads 20 recipes a page; these
// specs add enough filler recipes for several pages, then check that
// scrolling keeps loading after the sentinel at the bottom of the grid has
// been unmounted and mounted again (the case that used to stop it cold).
import { test, expect } from './support/test.js'
import { RECIPES, USERS } from './support/fixtures.js'

// Older than every fixture recipe, so the fixtures stay on page one.
function addFiller(stub, count) {
    for (let i = 0; i < count; i++) {
        const n = String(i).padStart(2, '0')
        stub.tables.recipes.push({
            id: `20000000-0000-4000-8000-0000000000${n}`,
            author_id: USERS.ben.id,
            title: `Filler recipe ${n}`,
            description: 'Padding for the infinite-scroll specs.',
            servings: 2,
            is_public: true,
            image_url: null,
            tags: [],
            allergens: [],
            dietary: [],
            created_at: new Date(Date.UTC(2026, 0, 1, 0, 59 - i)).toISOString(),
        })
    }
}

// The `offset` of every grid page requested so far (page one is 0).
const pageOffsets = (stub) => stub.requests
    .filter(r => r.method === 'GET' && r.path === '/rest/v1/recipes_with_counts')
    .map(r => Number(new URLSearchParams(r.search).get('offset') ?? 0))

// Scroll to the bottom until `offset` has been requested.
async function scrollUntilPage(page, stub, offset) {
    await expect.poll(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        return pageOffsets(stub)
    }).toContain(offset)
}

test.beforeEach(({ stub }) => addFiller(stub, 57)) // 60 recipes: three full pages

test('scrolling loads more pages after a trip to a recipe and back', async ({ page, stub }) => {
    await page.goto('/')
    await page.getByText(RECIPES.soup.title).first().click()
    await expect(page).toHaveURL(new RegExp(`/recipe/${RECIPES.soup.id}$`))
    await page.goBack()
    await expect(page.getByText(RECIPES.bread.title).first()).toBeVisible()

    await scrollUntilPage(page, stub, 20)
    await scrollUntilPage(page, stub, 40)
})

test('scrolling loads more pages after a search is cleared', async ({ page, stub }) => {
    await page.goto('/')
    const search = page.getByPlaceholder(/Search recipes/)
    await search.fill('soup')
    await expect(page.getByText(RECIPES.bread.title)).toHaveCount(0)
    await search.fill('')
    await expect(page.getByText(RECIPES.bread.title).first()).toBeVisible()

    await scrollUntilPage(page, stub, 20)
})
