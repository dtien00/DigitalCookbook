// The recipe page's tools that run on App-wide services: timers, the cookbook
// picker and the admin moderation panel. RecipeDetail gets each service from
// App, and two of them once shipped broken because the hand-off dropped them
// on the way (the admin panel's `mfa`, then the timer button's sheet opener),
// so each spec checks that the tool actually does its job.
import { test, expect } from './support/test.js'
import { RECIPES, USERS, TOTP_CODE } from './support/fixtures.js'

const openSoup = async (page) => {
    await page.goto(`/recipe/${RECIPES.soup.id}`)
    await expect(page.getByRole('heading', { name: RECIPES.soup.title }).first()).toBeVisible()
}

test('"Set a timer" opens the timer sheet, and a preset starts a timer', async ({ page }) => {
    await openSoup(page)
    await page.getByRole('button', { name: 'Set a timer' }).click()
    const sheet = page.getByRole('dialog', { name: 'Set a timer' })
    await expect(sheet).toBeVisible()

    await sheet.getByRole('button', { name: '5:00', exact: true }).click()
    await expect(sheet).toBeHidden()
    await expect(page.getByRole('timer')).toHaveCount(1)
})

test("a step's timer button starts a timer named after the step", async ({ page }) => {
    await openSoup(page)
    // The soup's second step is authored as 20 minutes.
    await page.getByRole('button', { name: 'Start 20:00 timer' }).click()
    await expect(page.getByRole('timer')).toContainText('Step 2')
})

test.describe('signed in', () => {
    test.use({ signedInAs: USERS.ada })

    test('a recipe goes into a new cookbook from its page', async ({ page, stub }) => {
        await openSoup(page)
        await page.getByRole('button', { name: 'Add to cookbook' }).click()
        await page.getByRole('button', { name: '+ New cookbook' }).click()
        await page.getByPlaceholder('e.g. Korean staples').fill('Soups')
        await page.getByRole('button', { name: 'Create + add' }).click()

        await expect(page.getByRole('button', { name: 'Add to cookbook (in 1 of yours)' })).toBeVisible()
        const cookbook = stub.tables.cookbooks.find(c => c.title === 'Soups')
        expect(cookbook?.owner_id).toBe(USERS.ada.id)
        // The button counts the recipe before its row is written, so wait for the row.
        await expect.poll(() => stub.tables.cookbook_recipes
            .filter(r => r.cookbook_id === cookbook.id)
            .map(r => r.recipe_id)).toEqual([RECIPES.soup.id])
    })
})

test.describe('an admin', () => {
    test.use({ signedInAs: USERS.cleo })

    test('unlocks the moderation tools with an authenticator code', async ({ page }) => {
        await openSoup(page)
        await expect(page.getByRole('heading', { name: 'Admin moderation' })).toBeVisible()
        // With two-factor set up she's asked for a code, not told to set it up.
        await expect(page.getByText('Enable two-factor authentication')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Reset likes' })).toHaveCount(0)

        await page.getByLabel('Enter the 6-digit code from your authenticator app').fill(TOTP_CODE)
        await page.getByRole('button', { name: 'Verify' }).click()
        await expect(page.getByRole('button', { name: 'Reset likes' })).toBeVisible()
    })
})
