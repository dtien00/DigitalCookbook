// Sign-in, and the route guards around it — the deep-link-reload class of bug
// ROADMAP records (protected routes bouncing before the session has loaded).
import { test, expect } from './support/test.js'
import { RECIPES, USERS } from './support/fixtures.js'

// Every protected route, with a heading only that page renders. Waiting for
// the heading, not just the URL, matters: a toHaveURL check can pass in the
// instant before a redirect fires, but a bounced page never shows the heading.
const PROTECTED = [
    { path: '/new', heading: 'Create New Recipe' },
    { path: '/bookmarks', heading: 'My Bookmarks' },
    { path: '/profile', heading: 'User Profile' },
    { path: '/profile/following', heading: 'Following' },
    { path: '/plan', heading: 'Meal Plan' },
    { path: `/recipe/${RECIPES.soup.id}/edit`, heading: 'Edit Recipe' },
]

test('signing in through the form opens your cookbook', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Sign In' }).first().click()
    await page.locator('input[type="email"]').fill(USERS.ada.email)
    await page.locator('input[type="password"]').fill(USERS.ada.password)
    await page.getByRole('button', { name: 'Unlock and log in' }).click()
    await expect(page.getByRole('button', { name: /profile/i }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign In' })).toHaveCount(0)
})

test('a wrong password keeps you signed out', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Sign In' }).first().click()
    await page.locator('input[type="email"]').fill(USERS.ada.email)
    await page.locator('input[type="password"]').fill('not-the-password')
    await page.getByRole('button', { name: 'Unlock and log in' }).click()
    await expect(page.getByText(/invalid login credentials/i).first()).toBeVisible()
})

test('signed-out visitors are sent home from protected routes', async ({ page }) => {
    for (const { path } of PROTECTED) {
        await page.goto(path)
        await expect(page).toHaveURL(/\/$/)
    }
})

test.describe('signed in', () => {
    test.use({ signedInAs: USERS.ada })

    for (const { path, heading } of PROTECTED) {
        test(`the ${heading} page survives a deep link and a reload`, async ({ page }) => {
            await page.goto(path)
            await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
            await page.reload()
            await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
            await expect(page).toHaveURL(new RegExp(`${path}$`))
        })
    }

    test('the edit page loads the recipe it was opened for', async ({ page }) => {
        await page.goto(`/recipe/${RECIPES.soup.id}/edit`)
        await expect(page.locator('form input[type="text"][required]').first()).toHaveValue(RECIPES.soup.title)
    })
})
