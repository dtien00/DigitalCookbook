// A hermetic stand-in for Supabase, installed per test with page.route(). The
// app is built with VITE_SUPABASE_URL pointing at STUB_ORIGIN (see
// playwright.config.js), so every PostgREST, Auth and Storage call lands here
// instead of on the network — no secrets in CI, no writes to real data.
//
// It is deliberately small: a PostgREST subset (eq / neq / in / is / gt(e) /
// lt(e) / ilike / cs filters, order, offset+limit, count=exact, single) over
// in-memory tables, enough Auth (password sign-in, user, logout, refresh, and
// a TOTP challenge and verify) for a session, and a 1×1 PNG for any Storage
// object. `or=` filters are not evaluated (they only narrow search results,
// which no smoke spec relies on). recipes.published_at is stamped the way
// migration 029's default and trigger stamp it (see stampInsert / stampUpdate).
// Anything else off-origin is aborted, so a test can never reach a third party.

import { seedTables, TOTP_CODE } from './fixtures.js'

export const STUB_ORIGIN = 'https://stub.supabase.co'
// supabase-js names its storage key after the URL's first hostname label.
export const AUTH_STORAGE_KEY = 'sb-stub-auth-token'

const PNG_1X1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8AAAgMBAp9sZ4cAAAAASUVORK5CYII=',
    'base64',
)

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')

// An unsigned JWT is fine: supabase-js decodes the payload (aal, exp, sub) but
// never verifies the signature client-side.
function accessToken(user, now, aal) {
    const iat = Math.floor(now / 1000)
    return [
        b64url({ alg: 'HS256', typ: 'JWT' }),
        b64url({
            sub: user.id,
            email: user.email,
            role: 'authenticated',
            aud: 'authenticated',
            aal,
            amr: [
                { method: 'password', timestamp: iat },
                ...(aal === 'aal2' ? [{ method: 'totp', timestamp: iat }] : []),
            ],
            session_id: `session-${user.id}`,
            iat,
            exp: iat + 24 * 3600,
        }),
        'stub-signature',
    ].join('.')
}

export function authUser(user) {
    return {
        id: user.id,
        aud: 'authenticated',
        role: 'authenticated',
        email: user.email,
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { username: user.username },
        identities: [],
        factors: user.factors ?? [],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
    }
}

export function makeSession(user, now = Date.now(), aal = 'aal1') {
    return {
        access_token: accessToken(user, now, aal),
        token_type: 'bearer',
        expires_in: 24 * 3600,
        expires_at: Math.floor(now / 1000) + 24 * 3600,
        refresh_token: `refresh-${user.id}`,
        user: authUser(user),
    }
}

// ── PostgREST subset ─────────────────────────────────────────────────────────

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'on_conflict', 'columns'])

function matches(row, column, expr) {
    const negate = expr.startsWith('not.')
    const body = negate ? expr.slice(4) : expr
    const dot = body.indexOf('.')
    const op = body.slice(0, dot)
    const raw = body.slice(dot + 1)
    const value = row[column]
    const str = value === null || value === undefined ? null : String(value)
    let ok
    switch (op) {
        case 'eq': ok = str === raw; break
        case 'neq': ok = str !== raw; break
        case 'gt': ok = str !== null && str > raw; break
        case 'gte': ok = str !== null && str >= raw; break
        case 'lt': ok = str !== null && str < raw; break
        case 'lte': ok = str !== null && str <= raw; break
        case 'is': ok = raw === 'null' ? value == null : str === raw; break
        case 'in': {
            const list = raw.replace(/^\(|\)$/g, '').split(',').map(v => v.replace(/^"|"$/g, ''))
            ok = str !== null && list.includes(str)
            break
        }
        case 'like':
        case 'ilike': {
            const pattern = raw.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*')
            ok = str !== null && new RegExp(`^${pattern}$`, op === 'ilike' ? 'i' : '').test(str)
            break
        }
        case 'cs': {
            const wanted = raw.replace(/^\{|\}$/g, '').split(',').filter(Boolean)
            ok = Array.isArray(value) && wanted.every(w => value.map(String).includes(w))
            break
        }
        default: ok = true // unknown operator: don't filter on it
    }
    return negate ? !ok : ok
}

function applyFilters(rows, params) {
    return rows.filter(row => {
        for (const [key, expr] of params) {
            if (RESERVED.has(key) || key.includes('.')) continue
            if (!matches(row, key, expr)) return false
        }
        return true
    })
}

function applyOrder(rows, order) {
    if (!order) return rows
    const keys = order.split(',').map(part => {
        const [column, dir = 'asc'] = part.split('.')
        return { column, desc: dir === 'desc' }
    })
    return [...rows].sort((a, b) => {
        for (const { column, desc } of keys) {
            const x = a[column]
            const y = b[column]
            if (x === y) continue
            if (x === null || x === undefined) return 1
            if (y === null || y === undefined) return -1
            const cmp = x < y ? -1 : 1
            return desc ? -cmp : cmp
        }
        return 0
    })
}

// Top-level embeds in a PostgREST select, e.g.
//   '*, ingredients(name), author:profiles!author_id(id, username)'
//   → [{ alias: 'ingredients', target: 'ingredients', fk: null },
//      { alias: 'author', target: 'profiles', fk: 'author_id' }]
function parseEmbeds(select) {
    if (!select) return []
    const parts = []
    let depth = 0
    let current = ''
    for (const ch of select) {
        if (ch === '(') depth++
        if (ch === ')') depth--
        if (ch === ',' && depth === 0) {
            parts.push(current.trim())
            current = ''
        } else {
            current += ch
        }
    }
    if (current.trim()) parts.push(current.trim())
    return parts
        .filter(part => part.includes('('))
        .map(part => {
            const head = part.slice(0, part.indexOf('('))
            const [aliasOrTarget, maybeTarget] = head.split(':')
            const targetSpec = maybeTarget ?? aliasOrTarget
            const [target, fk = null] = targetSpec.split('!')
            return { alias: aliasOrTarget, target, fk }
        })
}

const singular = (table) => table.replace(/s$/, '')

// Migration 029 — the database owns recipes.published_at. A new row defaults
// to now(); an insert keeps null (a draft) and stamps any other value with
// now(); an update can publish a draft (stamped now()) but never unpublish or
// re-date a published recipe.
function stampInsert(row, now) {
    if (!('published_at' in row)) return { ...row, published_at: now }
    return row.published_at === null ? row : { ...row, published_at: now }
}

function stampUpdate(row, patch, now) {
    if (!('published_at' in patch)) return patch
    if (row.published_at != null) {
        const { published_at: _ignored, ...rest } = patch
        return rest
    }
    return patch.published_at === null ? patch : { ...patch, published_at: now }
}

let idCounter = 0
const newId = () => `e2e00000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`

export class SupabaseStub {
    constructor({ tables = seedTables(), users = [] } = {}) {
        this.tables = tables
        this.users = users
        this.requests = [] // { method, path, search } — handy when a spec fails
        this.delays = new Map() // 'GET favorites' → ms, see delay()
    }

    // Hold every answer for one table and method (computed on arrival, sent
    // `ms` later), to open the window where a tap lands while the app is
    // still loading (the pending-toggles race in src/lib/pendingToggles.js).
    delay(table, ms, method = 'GET') {
        this.delays.set(`${method} ${table}`, ms)
    }

    // The `offset` of every home-grid page requested so far, in order (page
    // one is 0). Grid pages are the recipes_with_counts reads that embed
    // ingredients; useLikes' count lookups read the same view without them.
    gridPageOffsets() {
        return this.requests
            .filter(r => r.method === 'GET' && r.path === '/rest/v1/recipes_with_counts')
            .map(r => new URLSearchParams(r.search))
            .filter(query => (query.get('select') || '').includes('ingredients'))
            .map(query => Number(query.get('offset') || 0))
    }

    table(name) {
        if (!this.tables[name]) this.tables[name] = []
        return this.tables[name]
    }

    // recipes and recipes_with_counts come back decorated the way the app's
    // embedded selects expect: like_count, ingredients(name) and the author.
    decorate(recipe) {
        const author = this.table('profiles').find(p => p.id === recipe.author_id) || null
        return {
            ...recipe,
            like_count: this.table('likes').filter(l => l.recipe_id === recipe.id).length,
            ingredients: this.table('ingredients')
                .filter(i => i.recipe_id === recipe.id)
                .map(i => ({ name: i.name })),
            author: author && {
                id: author.id,
                username: author.username,
                full_name: author.full_name,
                avatar_url: author.avatar_url,
            },
        }
    }

    rowsFor(name) {
        if (name === 'recipes_with_counts' || name === 'recipes') {
            return this.table('recipes').map(r => this.decorate(r))
        }
        return this.table(name)
    }

    // Resolve embedded resources the generic way PostgREST does for this
    // schema: a to-one embed follows the row's foreign key (the `!fk` hint, or
    // <target>_id), a to-many embed collects target rows pointing back at this
    // one (<table>_id). recipes already carry theirs from decorate().
    embed(name, rows, select) {
        const embeds = parseEmbeds(select)
        if (embeds.length === 0 || name === 'recipes' || name === 'recipes_with_counts') return rows
        return rows.map(row => {
            const out = { ...row }
            for (const { alias, target, fk } of embeds) {
                const targetRows = this.rowsFor(target)
                const key = fk || `${singular(target)}_id`
                if (key in row) {
                    out[alias] = targetRows.find(t => t.id === row[key]) || null
                } else {
                    const back = `${singular(name)}_id`
                    out[alias] = targetRows.filter(t => t[back] === row.id)
                }
            }
            return out
        })
    }

    async install(page) {
        await page.route('**/*', route => this.handle(route))
    }

    async handle(route) {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== STUB_ORIGIN) {
            if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return route.continue()
            return route.abort('blockedbyclient')
        }
        this.requests.push({ method: request.method(), path: url.pathname, search: url.search })
        if (request.method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: this.cors() })
        }
        if (url.pathname.startsWith('/auth/v1/')) return this.auth(route, url)
        if (url.pathname.startsWith('/storage/v1/')) {
            return route.fulfill({ status: 200, headers: this.cors(), contentType: 'image/png', body: PNG_1X1 })
        }
        if (url.pathname.startsWith('/rest/v1/rpc/')) return this.json(route, 200, null)
        if (url.pathname.startsWith('/rest/v1/')) return this.rest(route, url)
        return this.json(route, 404, { message: `stub: no handler for ${url.pathname}` })
    }

    cors(extra = {}) {
        return {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
            'access-control-allow-methods': 'GET,HEAD,POST,PATCH,PUT,DELETE,OPTIONS',
            'access-control-expose-headers': 'content-range',
            ...extra,
        }
    }

    json(route, status, body, headers = {}) {
        return route.fulfill({
            status,
            headers: this.cors(headers),
            contentType: 'application/json',
            body: body === undefined ? '' : JSON.stringify(body),
        })
    }

    userFromBearer(request) {
        const auth = request.headers()['authorization'] || ''
        const token = auth.replace(/^Bearer /, '')
        const payload = token.split('.')[1]
        if (!payload) return null
        try {
            const { sub } = JSON.parse(Buffer.from(payload, 'base64url').toString())
            return this.users.find(u => u.id === sub) || null
        } catch {
            return null
        }
    }

    auth(route, url) {
        const request = route.request()
        const path = url.pathname.replace('/auth/v1', '')
        if (path === '/token') {
            const grant = url.searchParams.get('grant_type')
            const body = request.postDataJSON() || {}
            const user = grant === 'password'
                ? this.users.find(u => u.email === body.email && u.password === body.password)
                : this.users.find(u => `refresh-${u.id}` === body.refresh_token)
            if (!user) return this.json(route, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' })
            return this.json(route, 200, makeSession(user))
        }
        if (path === '/user') {
            const user = this.userFromBearer(request)
            return user ? this.json(route, 200, authUser(user)) : this.json(route, 401, { message: 'not signed in' })
        }
        if (path === '/logout') return route.fulfill({ status: 204, headers: this.cors() })
        // TOTP: a challenge always opens, and verifying it with TOTP_CODE hands
        // back the same user's session at aal2, as GoTrue does.
        const factor = path.match(/^\/factors\/([^/]+)\/(challenge|verify)$/)
        if (factor && request.method() === 'POST') {
            const user = this.userFromBearer(request)
            if (!user?.factors?.some(f => f.id === factor[1])) return this.json(route, 404, { message: 'factor not found' })
            if (factor[2] === 'challenge') {
                return this.json(route, 200, { id: `challenge-${factor[1]}`, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 })
            }
            const { code } = request.postDataJSON() || {}
            if (code !== TOTP_CODE) return this.json(route, 422, { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' })
            return this.json(route, 200, makeSession(user, Date.now(), 'aal2'))
        }
        if (path === '/factors' || path.startsWith('/factors/')) return this.json(route, 200, [])
        return this.json(route, 200, {})
    }

    rest(route, url) {
        const request = route.request()
        const name = url.pathname.replace('/rest/v1/', '')
        const params = [...url.searchParams.entries()]
        const method = request.method()
        const hold = this.delays.get(`${method} ${name}`)
        if (hold) {
            // Read now, answer later. Like a real database, the answer holds the
            // tables as they were when the request arrived, so a write made while
            // it's held is missing from it (that's the race delay() is for).
            const real = route
            route = {
                request: () => real.request(),
                fulfill: async (options) => {
                    await new Promise(resolve => setTimeout(resolve, hold))
                    return real.fulfill(options)
                },
            }
        }
        const headers = request.headers()
        const wantsObject = (headers['accept'] || '').includes('vnd.pgrst.object')
        const prefer = headers['prefer'] || ''

        if (method === 'GET' || method === 'HEAD') {
            let rows = applyOrder(applyFilters(this.rowsFor(name), params), url.searchParams.get('order'))
            const total = rows.length
            const offset = Number(url.searchParams.get('offset') || 0)
            const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined
            rows = rows.slice(offset, limit === undefined ? undefined : offset + limit)
            rows = this.embed(name, rows, url.searchParams.get('select'))
            const extra = /count=/.test(prefer)
                ? { 'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${total}` }
                : {}
            if (method === 'HEAD') return route.fulfill({ status: 200, headers: this.cors(extra) })
            if (wantsObject) {
                if (rows.length !== 1) {
                    return this.json(route, 406, {
                        code: 'PGRST116',
                        details: `The result contains ${rows.length} rows`,
                        message: 'JSON object requested, multiple (or no) rows returned',
                    })
                }
                return this.json(route, 200, rows[0], extra)
            }
            return this.json(route, 200, rows, extra)
        }

        if (method === 'POST') {
            const body = request.postDataJSON()
            const now = new Date().toISOString()
            const incoming = (Array.isArray(body) ? body : [body]).map(row => {
                const full = { id: newId(), created_at: now, ...row }
                return name === 'recipes' ? stampInsert(full, now) : full
            })
            this.table(name).push(...incoming)
            const out = name === 'recipes' ? incoming.map(r => this.decorate(r)) : incoming
            if (!prefer.includes('return=representation')) return route.fulfill({ status: 201, headers: this.cors() })
            return this.json(route, 201, wantsObject ? out[0] : out)
        }

        if (method === 'PATCH') {
            const patch = request.postDataJSON() || {}
            const hit = applyFilters(this.table(name), params)
            const now = new Date().toISOString()
            hit.forEach(row => Object.assign(row, name === 'recipes' ? stampUpdate(row, patch, now) : patch))
            if (!prefer.includes('return=representation')) return route.fulfill({ status: 204, headers: this.cors() })
            return this.json(route, 200, wantsObject ? hit[0] : hit)
        }

        if (method === 'DELETE') {
            const doomed = new Set(applyFilters(this.table(name), params))
            this.tables[name] = this.table(name).filter(row => !doomed.has(row))
            if (!prefer.includes('return=representation')) return route.fulfill({ status: 204, headers: this.cors() })
            return this.json(route, 200, [...doomed])
        }

        return this.json(route, 405, { message: `stub: ${method} not supported` })
    }
}

// Start the page already signed in, the way a returning user would: the
// session sits in localStorage before the app boots. (One spec signs in
// through the real form instead.)
export async function signInBeforeLoad(page, user) {
    const session = makeSession(user)
    await page.addInitScript(([key, value]) => {
        window.localStorage.setItem(key, value)
    }, [AUTH_STORAGE_KEY, JSON.stringify(session)])
}

