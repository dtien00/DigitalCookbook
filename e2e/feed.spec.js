// The home feed's infinite scroll. The feed loads 20 recipes a page; these
// specs add enough filler recipes for several pages, then check that
// scrolling keeps loading after the sentinel at the bottom of the grid has
// been unmounted and mounted again (the case that used to stop it cold).
import { test, expect } from './support/test.js'
import { RECIPES, fillerRecipes } from './support/fixtures.js'

// Scroll to the bottom until `offset` has been requested.
async function scrollUntilPage(page, stub, offset) {
    await expect.poll(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        return stub.gridPageOffsets()
    }).toContain(offset)
}

test.beforeEach(({ stub }) => { stub.tables.recipes.push(...fillerRecipes(57)) }) // 60 recipes: three full pages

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
