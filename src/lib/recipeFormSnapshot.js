// Pure, React-free helpers for Stage 23a's crash backup — the CreateRecipe
// form is copied into localStorage as the author types, so a refresh, a
// back-swipe, a phone discarding the tab mid-photo-pick, or the error
// boundary's reload doesn't wipe a half-written recipe. Kept here (mirroring
// shoppingListCore / ingredientSections) so the serialize / validate /
// restore logic is unit-testable with plain data under vitest's 'node'
// environment; the component owns the storage I/O and the timing.
//
// What a snapshot can't hold: photos the author picked but hasn't saved yet.
// A `File` doesn't survive JSON, and its `blob:` preview URL dies with the
// page. Those are recorded as *pending* (cover flag + step numbers) so the
// restore banner can say what to re-attach. Photos already in storage are
// just paths/URLs and round-trip fine.

import { ALLERGENS, DIETARY } from './dietaryTags'

export const SNAPSHOT_VERSION = 1

const FIELD_KEYS = ['name', 'quantity', 'unit']
const DEFAULT_LAYOUT = ['name', 'quantity', 'unit']

// Allergen / dietary slugs a restore may carry. Filtering against the live
// vocabulary means a snapshot written before a vocabulary change can't smuggle
// an unknown slug into a safety-critical column on the next save.
const ALLERGEN_SLUGS = new Set(ALLERGENS.map(a => a.value))
const DIETARY_SLUGS = new Set(DIETARY.map(d => d.value))

// One key per (user, recipe being edited). User-scoped so a shared device
// never offers one person another's half-written recipe; recipe-scoped so
// unsaved edits to recipe X can't restore into recipe Y. A new recipe has no
// id yet, so it uses the literal 'new'.
export function snapshotKey(userId, recipeId) {
    return `cookbook.recipeEdit:${userId}:${recipeId || 'new'}`
}

const isBlobUrl = (url) => typeof url === 'string' && url.startsWith('blob:')

// Form state -> JSON-safe snapshot. `form` is the bag of CreateRecipe state
// values; anything not listed here (batch queue, import notes, which sheet is
// open) is deliberately not backed up.
export function buildSnapshot(form, now = Date.now()) {
    const steps = form.steps || []
    return {
        v: SNAPSHOT_VERSION,
        savedAt: now,
        title: form.title ?? '',
        description: form.description ?? '',
        // The input hands back strings once edited; stringify up front so an
        // untouched 4 and a retyped "4" don't read as a change.
        servings: String(form.servings ?? ''),
        isPublic: !!form.isPublic,
        tagsInput: form.tagsInput ?? '',
        allergens: [...(form.allergens || [])],
        dietary: [...(form.dietary || [])],
        ingredientLayout: [...(form.ingredientLayout || DEFAULT_LAYOUT)],
        rows: (form.rows || []).map(r => (r.type === 'section'
            ? { type: 'section', name: r.name ?? '' }
            : {
                type: 'ingredient',
                name: r.name ?? '',
                quantity: String(r.quantity ?? ''),
                unit: r.unit ?? '',
                notes: r.notes ?? '',
            })),
        // photoPath survives (it's a storage path). A step with a pending
        // pick keeps its *old* path — that's what the form saves if the pick
        // is lost — and is listed in pendingStepPhotos.
        steps: steps.map(s => ({
            instruction: s.instruction ?? '',
            durationInput: s.durationInput ?? '',
            photoPath: s.photoPath || null,
        })),
        imageUrl: form.imagePreview && !isBlobUrl(form.imagePreview) ? form.imagePreview : null,
        pendingCover: !!form.imageFile,
        pendingStepPhotos: steps.flatMap((s, i) => (s.photoFile ? [i + 1] : [])),
    }
}

// Everything a snapshot says about the recipe, minus its envelope. Two
// snapshots with equal content mean "nothing changed" — the component uses
// this against a baseline (the pristine form, or the recipe as loaded in edit
// mode) to decide whether there is anything worth backing up at all.
function content(snap) {
    const rest = { ...snap }
    delete rest.v
    delete rest.savedAt
    return rest
}

export function sameSnapshotContent(a, b) {
    if (!a || !b) return false
    return JSON.stringify(content(a)) === JSON.stringify(content(b))
}

const str = (x) => (typeof x === 'string' ? x : '')
const knownSlugs = (list, allowed) =>
    Array.isArray(list) ? [...new Set(list.filter(s => typeof s === 'string' && allowed.has(s)))] : []

// Validate a parsed localStorage payload. Returns a well-formed snapshot or
// null (wrong version, not an object, no timestamp) — a backup that can't be
// trusted is dropped, never half-applied. Repairs what it safely can: unknown
// row types are skipped, and the form's "at least one ingredient row / one
// step" invariants are restored with blank rows.
export function normalizeSnapshot(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    if (parsed.v !== SNAPSHOT_VERSION) return null
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null

    const rows = (Array.isArray(parsed.rows) ? parsed.rows : [])
        .filter(r => r && typeof r === 'object')
        .flatMap(r => {
            if (r.type === 'section') return [{ type: 'section', name: str(r.name) }]
            if (r.type === 'ingredient') {
                return [{
                    type: 'ingredient',
                    name: str(r.name),
                    quantity: str(r.quantity),
                    unit: str(r.unit),
                    notes: str(r.notes),
                }]
            }
            return []
        })
    if (!rows.some(r => r.type === 'ingredient')) {
        rows.push({ type: 'ingredient', name: '', quantity: '', unit: '', notes: '' })
    }

    const steps = (Array.isArray(parsed.steps) ? parsed.steps : [])
        .filter(s => s && typeof s === 'object')
        .map(s => ({
            instruction: str(s.instruction),
            durationInput: str(s.durationInput),
            photoPath: typeof s.photoPath === 'string' && s.photoPath ? s.photoPath : null,
        }))
    if (steps.length === 0) steps.push({ instruction: '', durationInput: '', photoPath: null })

    const layout = Array.isArray(parsed.ingredientLayout) &&
        parsed.ingredientLayout.length === FIELD_KEYS.length &&
        FIELD_KEYS.every(k => parsed.ingredientLayout.includes(k))
        ? [...parsed.ingredientLayout]
        : [...DEFAULT_LAYOUT]

    // A stored cover must be a real http(s) URL — a blob: URL from a dead
    // page would render as a broken image.
    const imageUrl = typeof parsed.imageUrl === 'string' && /^https?:\/\//.test(parsed.imageUrl)
        ? parsed.imageUrl
        : null

    return {
        v: SNAPSHOT_VERSION,
        savedAt: parsed.savedAt,
        title: str(parsed.title),
        description: str(parsed.description),
        servings: typeof parsed.servings === 'string' || typeof parsed.servings === 'number'
            ? String(parsed.servings)
            : '1',
        // Missing means corrupted (every write sets it). Fall back to private:
        // a restore should never widen a recipe's audience by accident.
        isPublic: typeof parsed.isPublic === 'boolean' ? parsed.isPublic : false,
        tagsInput: str(parsed.tagsInput),
        allergens: knownSlugs(parsed.allergens, ALLERGEN_SLUGS),
        dietary: knownSlugs(parsed.dietary, DIETARY_SLUGS),
        ingredientLayout: layout,
        rows,
        steps,
        imageUrl,
        pendingCover: parsed.pendingCover === true,
        pendingStepPhotos: Array.isArray(parsed.pendingStepPhotos)
            ? parsed.pendingStepPhotos.filter(n => Number.isInteger(n) && n >= 1 && n <= steps.length)
            : [],
    }
}

// Snapshot -> the values CreateRecipe's setters take. Steps come back in the
// editor's full row shape; `photoUrl(path)` turns a stored step-photo path
// into a preview URL (the component passes the Supabase public-URL lookup, so
// this module stays storage-agnostic). imagePreview is null when the cover
// was a pending pick — the component falls back to the recipe's stored cover.
export function snapshotToForm(snap, { photoUrl = () => null } = {}) {
    return {
        title: snap.title,
        description: snap.description,
        servings: snap.servings,
        isPublic: snap.isPublic,
        tagsInput: snap.tagsInput,
        allergens: [...snap.allergens],
        dietary: [...snap.dietary],
        ingredientLayout: [...snap.ingredientLayout],
        rows: snap.rows.map(r => ({ ...r })),
        steps: snap.steps.map((s, i) => ({
            instruction: s.instruction,
            step_number: i + 1,
            photoFile: null,
            photoPreview: s.photoPath ? photoUrl(s.photoPath) : null,
            photoPath: s.photoPath,
            durationInput: s.durationInput,
        })),
        imagePreview: snap.imageUrl,
    }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// "Unsaved changes from <age> on this device". Coarse on purpose — the author
// needs "is this the thing I was just doing?", not a timestamp.
export function describeSnapshotAge(savedAt, now = Date.now()) {
    const minutes = Math.floor(Math.max(0, now - savedAt) / 60000)
    if (minutes < 1) return 'less than a minute ago'
    if (minutes < 60) return `${plural(minutes, 'minute')} ago`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${plural(hours, 'hour')} ago`
    return `${plural(Math.floor(hours / 24), 'day')} ago`
}

// "2, 3 and 5"
const listNumbers = (nums) => (nums.length === 1
    ? String(nums[0])
    : `${nums.slice(0, -1).join(', ')} and ${nums[nums.length - 1]}`)

// The restore banner's photo line, or null when nothing was pending.
export function describePendingPhotos(snap) {
    const parts = []
    if (snap.pendingCover) parts.push('the cover photo')
    const steps = snap.pendingStepPhotos || []
    if (steps.length === 1) parts.push(`the photo for step ${steps[0]}`)
    else if (steps.length > 1) parts.push(`the photos for steps ${listNumbers(steps)}`)
    if (parts.length === 0) return null
    return `Re-attach ${parts.join(' and ')} — photos aren't kept in the backup.`
}
