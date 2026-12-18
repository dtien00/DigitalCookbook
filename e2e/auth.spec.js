// Sign-in, and the route guards around it — the deep-link-reload class of bug
// ROADMAP records (protected routes bouncing before the session has loaded).
import { test, expect } from './support/test.js'
import { USERS } from './support/fixtures.js'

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
    for (const path of ['/new', '/bookmarks', '/profile']) {
        await page.goto(path)
        await expect(page).toHaveURL(/\/$/)
    }
})

test.describe('signed in', () => {
    test.use({ signedInAs: USERS.ada })

    test('a protected deep link survives a reload', async ({ page }) => {
        for (const path of ['/new', '/bookmarks', '/profile']) {
            await page.goto(path)
            await expect(page).toHaveURL(new RegExp(`${path}$`))
            await page.reload()
            await expect(page).toHaveURL(new RegExp(`${path}$`))
        }
    })
})
