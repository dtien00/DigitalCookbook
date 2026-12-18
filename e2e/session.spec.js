// A signed-in session stays the same session. supabase-js hands the app a
// new session object at sign-in, on every token refresh and every time the
// tab comes back into view (it emits SIGNED_IN on each hidden → visible
// change), and App used to re-read the session on every navigation as well.
// None of those mean anything changed, so none of them may reload the home
// grid (skeletons, then page one again, losing your place) or the profile
// form (wiping an edit you haven't saved).
import { test, expect } from './support/test.js'
import { RECIPES, USERS, fillerRecipes } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

// These specs check that something doesn't happen, so they give it time to:
// the reloads they guard against started within ~100 ms.
const SETTLE_MS = 1000

const cards = (page) => page.getByRole('button', { name: /^Open recipe: / })
const firstPageLoads = (stub) => stub.gridPageOffsets().filter(offset => offset === 0).length

// What the browser does when you switch to another tab and back. The event
// bubbles from the document to the window, where supabase-js listens.
async function switchTabAwayAndBack(page) {
    await page.evaluate(() => {
        for (const state of ['hidden', 'visible']) {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
            document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
        }
    })
}

// Scroll until the second page is in, then back to the top, so the
// sentinel at the bottom of the grid can't load any more.
async function loadTwoPages(page) {
    await page.goto('/')
    await expect.poll(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        return cards(page).count()
    }).toBeGreaterThanOrEqual(40)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(SETTLE_MS)
    return cards(page).count()
}

test.describe('the home grid', () => {
    test.beforeEach(({ stub }) => { stub.tables.recipes.push(...fillerRecipes(57)) })

    test('loads once when a signed-in visit starts', async ({ page, stub }) => {
        await page.goto('/')
        await expect(cards(page).first()).toBeVisible()
        await page.waitForTimeout(SETTLE_MS)
        expect(firstPageLoads(stub)).toBe(1)
    })

    test('keeps its loaded pages after a trip to a recipe and back', async ({ page, stub }) => {
        const loaded = await loadTwoPages(page)
        const loadsBefore = firstPageLoads(stub)

        await page.getByRole('button', { name: `Open recipe: ${RECIPES.soup.title}` }).click()
        await expect(page.getByRole('heading', { name: RECIPES.soup.title })).toBeVisible()
        await page.goBack()
        await expect(cards(page).first()).toBeVisible()
        await page.waitForTimeout(SETTLE_MS)

        expect(firstPageLoads(stub)).toBe(loadsBefore)
        await expect(cards(page)).toHaveCount(loaded)
    })

    test('keeps its loaded pages after a tab switch', async ({ page, stub }) => {
        const loaded = await loadTwoPages(page)
        const loadsBefore = firstPageLoads(stub)

        await switchTabAwayAndBack(page)
        await page.waitForTimeout(SETTLE_MS)

        expect(firstPageLoads(stub)).toBe(loadsBefore)
        await expect(cards(page)).toHaveCount(loaded)
    })
})

test('an unsaved profile edit survives a tab switch', async ({ page }) => {
    await page.goto('/profile')
    await expect(page.getByPlaceholder('Choose a username')).toHaveValue(USERS.ada.username)
    const bio = page.getByPlaceholder('Tell us about your cooking...')
    await bio.fill('Half-typed thought')

    await switchTabAwayAndBack(page)
    await page.waitForTimeout(SETTLE_MS)

    await expect(bio).toHaveValue('Half-typed thought')
})
