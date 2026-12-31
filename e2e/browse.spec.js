// Anonymous browse → open recipe, and a recipe deep link surviving a reload.
import { test, expect } from './support/test.js'
import { RECIPES } from './support/fixtures.js'

test('an anonymous visitor browses the grid and opens a recipe', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText(RECIPES.soup.title).first()).toBeVisible()
    await expect(page.getByText(RECIPES.bread.title).first()).toBeVisible()
    await expect(page.getByText(RECIPES.salad.title).first()).toBeVisible()

    await page.getByText(RECIPES.soup.title).first().click()
    await expect(page).toHaveURL(new RegExp(`/recipe/${RECIPES.soup.id}$`))
    await expect(page.getByText('Potatoes').first()).toBeVisible()
    await expect(page.getByText('Soften the leeks in butter.').first()).toBeVisible()
})

test('a recipe deep link renders, and survives a reload', async ({ page }) => {
    await page.goto(`/recipe/${RECIPES.bread.id}`)
    await expect(page.getByText(RECIPES.bread.title).first()).toBeVisible()
    await expect(page.getByText('Bread flour').first()).toBeVisible()

    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/recipe/${RECIPES.bread.id}$`))
    await expect(page.getByText('Bake until golden.').first()).toBeVisible()
})
