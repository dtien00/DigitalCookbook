// Create a recipe → it shows up on the grid.
import { test, expect } from './support/test.js'
import { USERS } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

test('a new recipe is saved and appears on the grid', async ({ page, stub }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /new recipe/i }).first().click()
    await expect(page).toHaveURL(/\/new$/)

    await page.locator('form input[type="text"][required]').first().fill('Smoke Test Stew')
    await page.getByPlaceholder('Name', { exact: true }).first().fill('Carrots')
    // textarea 0 is the description; the first step's instruction comes next.
    await page.locator('textarea').nth(1).fill('Stir until done.')
    await page.getByRole('button', { name: 'Save Recipe' }).click()

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByText('Smoke Test Stew').first()).toBeVisible()
    // The save went through the real pipeline: recipe, then its rows.
    const saved = stub.tables.recipes.find(r => r.title === 'Smoke Test Stew')
    expect(saved?.author_id).toBe(USERS.ada.id)
    expect(stub.tables.ingredients.filter(i => i.recipe_id === saved.id).map(i => i.name)).toEqual(['Carrots'])
    expect(stub.tables.steps.filter(s => s.recipe_id === saved.id).map(s => s.instruction)).toEqual(['Stir until done.'])
})
