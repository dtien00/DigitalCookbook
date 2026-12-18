// The home grid's sort survives a save or a delete. Both send you back to
// the grid and reload page one, and that reload used to fall back to the
// default sort while the sort menu still showed yours.
import { test, expect } from './support/test.js'
import { RECIPES, USERS } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

// Two more likes for the focaccia, so "Most liked" and "Newest first" put
// different recipes on top: focaccia 2, soup 1 (the fixture like), salad 0.
test.beforeEach(({ stub }) => {
    for (const user of [USERS.ada, USERS.ben]) {
        stub.tables.likes.push({
            id: `like-bread-${user.username}`,
            recipe_id: RECIPES.bread.id,
            user_id: user.id,
            created_at: '2026-11-05T00:00:00Z',
        })
    }
})

// The grid's recipe titles, top to bottom.
const gridTitles = (page) => page
    .getByRole('button', { name: /^Open recipe: / })
    .evaluateAll(cards => cards.map(card => card.getAttribute('aria-label').replace('Open recipe: ', '')))

async function sortByMostLiked(page) {
    await page.getByRole('button', { name: 'Sort recipes' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Most liked' }).click()
    await page.keyboard.press('Escape')
    await expect.poll(() => gridTitles(page))
        .toEqual([RECIPES.bread.title, RECIPES.soup.title, RECIPES.salad.title])
}

test('saving a new recipe keeps the chosen sort', async ({ page }) => {
    await page.goto('/')
    await sortByMostLiked(page)

    await page.getByRole('button', { name: /new recipe/i }).first().click()
    await expect(page).toHaveURL(/\/new$/)
    await page.locator('form input[type="text"][required]').first().fill('Smoke Test Stew')
    await page.getByPlaceholder('Name', { exact: true }).first().fill('Carrots')
    await page.locator('textarea').nth(1).fill('Stir until done.')
    await page.getByRole('button', { name: 'Save Recipe' }).click()
    await expect(page).toHaveURL(/\/$/)

    // The new recipe has no likes, so it ranks after the soup; newest first
    // would have put it on top.
    await expect.poll(() => gridTitles(page))
        .toEqual([RECIPES.bread.title, RECIPES.soup.title, 'Smoke Test Stew', RECIPES.salad.title])
})

test('deleting a recipe keeps the chosen sort', async ({ page }) => {
    page.on('dialog', dialog => dialog.accept())
    await page.goto('/')
    await sortByMostLiked(page)

    await page.getByRole('button', { name: `Open recipe: ${RECIPES.salad.title}` }).click()
    await expect(page).toHaveURL(new RegExp(`/recipe/${RECIPES.salad.id}$`))
    await page.getByRole('button', { name: 'Delete Recipe' }).click()
    await expect(page).toHaveURL(/\/$/)

    // Newest first would have put the soup on top.
    await expect.poll(() => gridTitles(page)).toEqual([RECIPES.bread.title, RECIPES.soup.title])
})
