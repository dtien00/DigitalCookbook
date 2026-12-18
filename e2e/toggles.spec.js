// A bookmark, like or follow tapped while the app is still loading your own
// bookmarks / likes / follows must stay tapped once that first load answers.
// The stub holds the first load open, so the tap always lands inside it
// (see src/lib/pendingToggles.js for the race).
import { test, expect } from './support/test.js'
import { RECIPES, USERS } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

const HOLD_MS = 1500
const isGet = (table) => (r) =>
    new URL(r.url()).pathname === `/rest/v1/${table}` && (r.request?.() ?? r).method() === 'GET'

// Open `path` with the first GET on `table` held, tap inside that window, and
// return once the late answer has arrived and had time to render.
async function tapDuringFirstLoad(page, stub, { table, path, tap }) {
    stub.delay(table, HOLD_MS)
    const asked = page.waitForRequest(isGet(table))
    const answered = page.waitForResponse(isGet(table))
    await page.goto(path)
    await asked // signed in, and the first load is in flight
    await tap()
    await answered
    // Give React a beat to apply the late answer; the bug showed up here.
    await page.waitForTimeout(400)
}

test('a bookmark tapped during the first load stays saved', async ({ page, stub }) => {
    await tapDuringFirstLoad(page, stub, {
        table: 'favorites',
        path: `/recipe/${RECIPES.salad.id}`,
        tap: () => page.getByRole('button', { name: 'Save recipe' }).first().click(),
    })
    await expect(page.getByRole('button', { name: 'Remove bookmark' }).first()).toBeVisible()
    expect(stub.tables.favorites).toHaveLength(1)
})

test('a like tapped during the first load stays liked', async ({ page, stub }) => {
    await tapDuringFirstLoad(page, stub, {
        table: 'likes',
        path: `/recipe/${RECIPES.bread.id}`,
        tap: () => page.getByRole('button', { name: /^Like,/ }).first().click(),
    })
    await expect(page.getByRole('button', { name: /^Unlike,/ }).first()).toBeVisible()
    expect(stub.tables.likes.filter(l => l.user_id === USERS.ada.id)).toHaveLength(1)
})

test('a follow tapped during the first load stays followed', async ({ page, stub }) => {
    await tapDuringFirstLoad(page, stub, {
        table: 'follows',
        path: `/profile/${USERS.ben.id}`,
        tap: () => page.getByRole('button', { name: 'Follow', exact: true }).click(),
    })
    await expect(page.getByRole('button', { name: `Unfollow ${USERS.ben.username}` })).toBeVisible()
    expect(stub.tables.follows).toHaveLength(1)
})
