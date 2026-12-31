// Sign in → bookmark a recipe → it's on My Bookmarks.
import { test, expect } from './support/test.js'
import { RECIPES, USERS } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

test('a bookmarked recipe shows up on My Bookmarks', async ({ page, stub }) => {
    await page.goto(`/recipe/${RECIPES.salad.id}`)
    await page.getByRole('button', { name: 'Save recipe' }).first().click()
    await expect(page.getByRole('button', { name: 'Remove bookmark' }).first()).toBeVisible()
    await expect.poll(() => stub.tables.favorites.length).toBe(1)

    await page.goto('/bookmarks')
    await expect(page.getByRole('heading', { name: 'My Bookmarks' })).toBeVisible()
    await expect(page.getByText(RECIPES.salad.title).first()).toBeVisible()
    await expect(page.getByText(RECIPES.bread.title)).toHaveCount(0)
})
