// Stage 23b — recipe drafts. A draft is a recipes row with published_at NULL
// (migration 029). The stub stamps published_at the way the migration does
// but has no row-level security, so these specs check what the app itself
// does with a draft: keeps it off the grid and My Recipes, lists it on the
// profile's Drafts tab, opens it for a test cook without the social tools,
// and publishes it when its author saves it.
import { test, expect } from './support/test.js'
import { DRAFT, RECIPES, USERS, draftTables } from './support/fixtures.js'

test.use({ signedInAs: USERS.ada })

// Put Ada's fixture draft, with its ingredient and steps, into the stub.
function addDraft(stub) {
    for (const [table, rows] of Object.entries(draftTables())) stub.table(table).push(...rows)
}

const draftsPanel = (page) => page.getByRole('tabpanel', { name: 'Drafts' })

test('Save draft keeps a new recipe off the grid and on the Drafts tab', async ({ page, stub }) => {
    await page.goto('/new')
    const saveDraft = page.getByRole('button', { name: 'Save draft' })
    // Nothing typed yet, so nothing to keep.
    await expect(saveDraft).toBeDisabled()

    // A title alone is enough: Save draft skips the form's required fields.
    await page.locator('form input[type="text"][required]').first().fill('Half-Written Hotpot')
    await expect(saveDraft).toBeEnabled()
    await saveDraft.click()

    await expect(page).toHaveURL(/\/profile\?tab=drafts$/)
    await expect(page.getByRole('tab', { name: 'Drafts' })).toHaveAttribute('aria-selected', 'true')
    await expect(draftsPanel(page).getByRole('button', { name: 'Half-Written Hotpot', exact: true })).toBeVisible()
    await expect(draftsPanel(page)).toContainText('Started today')
    const saved = stub.tables.recipes.find(r => r.title === 'Half-Written Hotpot')
    expect(saved?.author_id).toBe(USERS.ada.id)
    expect(saved.published_at).toBeNull()
    // Not among her published recipes either.
    await expect(page.getByRole('button', { name: 'Open recipe: Half-Written Hotpot' })).toHaveCount(0)

    await page.goto('/')
    await expect(page.getByRole('button', { name: `Open recipe: ${RECIPES.soup.title}` }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open recipe: Half-Written Hotpot' })).toHaveCount(0)
})

test('the new-recipe page points to drafts already in progress', async ({ page, stub }) => {
    addDraft(stub)
    await page.goto('/new')
    await expect(page.getByText('You have 1 draft in progress.')).toBeVisible()
    await page.getByRole('link', { name: 'See your drafts' }).click()

    await expect(page).toHaveURL(/\/profile\?tab=drafts$/)
    await expect(draftsPanel(page).getByRole('button', { name: DRAFT.title, exact: true })).toBeVisible()
})

test("a draft's page keeps the kitchen tools and leaves out the social ones", async ({ page, stub }) => {
    addDraft(stub)
    await page.goto(`/recipe/${DRAFT.id}`)
    await expect(page.getByRole('heading', { name: DRAFT.title })).toBeVisible()
    await expect(page.getByText('Only you can see this recipe until you publish it.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit Draft' })).toBeVisible()

    // Kitchen tools stay, so a draft can be test-cooked.
    await expect(page.getByRole('button', { name: 'Start cooking' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download recipe as PDF' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add to meal plan' })).toBeVisible()
    // The draft's second step is authored as 30 minutes.
    await page.getByRole('button', { name: 'Start 30:00 timer' }).click()
    await expect(page.getByRole('timer')).toContainText('Step 2')

    // Nobody else can see it, so nothing social is offered.
    await expect(page.getByRole('button', { name: /^(Like|Unlike), / })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Save recipe' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Share this recipe' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Add to cookbook/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^Comments/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^More from / })).toHaveCount(0)

    // Back goes to the Drafts tab it was opened from.
    await page.getByRole('button', { name: '← Back to Drafts' }).click()
    await expect(page).toHaveURL(/\/profile\?tab=drafts$/)
})

test('Continue opens a draft in the editor, and Save Recipe publishes it', async ({ page, stub }) => {
    addDraft(stub)
    await page.goto('/profile?tab=drafts')
    await draftsPanel(page).getByRole('button', { name: 'Continue' }).click()

    await expect(page).toHaveURL(new RegExp(`/recipe/${DRAFT.id}/edit$`))
    await expect(page.getByRole('heading', { name: 'Edit Draft' })).toBeVisible()
    // Unchanged since it was saved, so Save draft has nothing new to keep.
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

    await page.getByRole('button', { name: 'Save Recipe' }).click()
    await expect(page).toHaveURL(/\/$/)
    // Published now, so it's the newest recipe on the grid.
    await expect(page.getByRole('button', { name: /^Open recipe: / }).first())
        .toHaveAccessibleName(`Open recipe: ${DRAFT.title}`)
    const row = stub.tables.recipes.find(r => r.id === DRAFT.id)
    expect(row.published_at).not.toBeNull()
    // Its content went through the normal save on the way.
    expect(stub.tables.steps.filter(s => s.recipe_id === DRAFT.id)).toHaveLength(2)
})

test("on a narrow phone a draft's buttons stay inside its row", async ({ page, stub }) => {
    addDraft(stub)
    // Below sm the profile's tab ribbons keep their width, so the Drafts
    // panel is only about 120px wide here.
    await page.setViewportSize({ width: 360, height: 760 })
    await page.goto('/profile?tab=drafts')
    const row = draftsPanel(page).getByRole('listitem')
    const [box, cont, del] = await Promise.all([
        row.boundingBox(),
        row.getByRole('button', { name: 'Continue' }).boundingBox(),
        row.getByRole('button', { name: `Delete draft: ${DRAFT.title}` }).boundingBox(),
    ])
    for (const button of [cont, del]) {
        expect(button.x).toBeGreaterThanOrEqual(box.x)
        expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width)
        expect(button.height).toBeGreaterThanOrEqual(44)
    }
})

test('a draft is deleted from the Drafts tab', async ({ page, stub }) => {
    addDraft(stub)
    await page.goto('/profile?tab=drafts')
    await expect(draftsPanel(page).getByRole('button', { name: DRAFT.title, exact: true })).toBeVisible()

    page.once('dialog', dialog => dialog.accept())
    await draftsPanel(page).getByRole('button', { name: `Delete draft: ${DRAFT.title}` }).click()

    await expect(draftsPanel(page).getByText('No drafts.')).toBeVisible()
    expect(stub.tables.recipes.some(r => r.id === DRAFT.id)).toBe(false)
})
