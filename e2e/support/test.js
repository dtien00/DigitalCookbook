// Shared fixture for every smoke spec: a fresh Supabase stand-in per test
// (seeded tables, the two fixture accounts), installed before the page loads.
import { test as base, expect } from '@playwright/test'
import { SupabaseStub, signInBeforeLoad } from './supabaseStub.js'
import { USERS } from './fixtures.js'

export const test = base.extend({
    // auto: installed for every test, whether or not the spec asks for it,
    // so no test can ever fall through to the network.
    stub: [async ({ page }, use) => {
        const stub = new SupabaseStub({ users: Object.values(USERS) })
        await stub.install(page)
        await use(stub)
    }, { auto: true }],
    // Opt in per describe block with test.use({ signedInAs: USERS.ada }).
    signedInAs: [null, { option: true }],
    page: async ({ page, signedInAs }, use) => {
        if (signedInAs) await signInBeforeLoad(page, signedInAs)
        await use(page)
    },
})

export { expect }
