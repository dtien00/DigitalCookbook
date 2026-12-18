// Send a recipe to the shopping list → remove it → undo.
import { test, expect } from './support/test.js'
import { RECIPES } from './support/fixtures.js'

test('ingredients go to the list, and removing the recipe can be undone', async ({ page }) => {
    await page.goto(`/recipe/${RECIPES.soup.id}`)
    await page.getByRole('button', { name: 'Add unchecked ingredients to shopping list' }).first().click()

    await page.goto('/shopping-list')
    await expect(page.getByText('Potatoes').first()).toBeVisible()
    await expect(page.getByText('Vegetable stock').first()).toBeVisible()

    await page.getByRole('button', { name: `Remove ${RECIPES.soup.title} and its ingredients` }).click()
    await expect(page.getByText('Potatoes')).toHaveCount(0)

    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Potatoes').first()).toBeVisible()
})
