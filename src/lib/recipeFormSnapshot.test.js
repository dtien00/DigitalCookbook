import { describe, it, expect } from 'vitest'
import {
    SNAPSHOT_VERSION,
    snapshotKey,
    buildSnapshot,
    normalizeSnapshot,
    sameSnapshotContent,
    snapshotToForm,
    describeSnapshotAge,
    describePendingPhotos,
} from './recipeFormSnapshot'

// Pins the Stage 23a crash-backup data path: CreateRecipe state -> JSON ->
// localStorage -> back. The form is modelled with plain objects shaped like
// the real state (rows / steps / cover); a fake File is any truthy object,
// since the module only ever checks for its presence.

const fakeFile = { name: 'pic.jpg' }

const pristine = () => ({
    title: '',
    description: '',
    servings: 1,
    isPublic: true,
    tagsInput: '',
    allergens: [],
    dietary: [],
    ingredientLayout: ['name', 'quantity', 'unit'],
    rows: [
        { type: 'section', name: '' },
        { type: 'ingredient', name: '', quantity: '', unit: '', notes: '' },
    ],
    steps: [{ instruction: '', step_number: 1, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' }],
    imageFile: null,
    imagePreview: null,
})

const filled = () => ({
    ...pristine(),
    title: 'Pasta alla Norma',
    description: 'Sicilian classic',
    servings: '4',
    isPublic: false,
    tagsInput: 'pasta, italian',
    allergens: ['wheat', 'dairy'],
    dietary: ['vegetarian'],
    ingredientLayout: ['quantity', 'unit', 'name'],
    rows: [
        { type: 'section', name: 'For the sauce' },
        { type: 'ingredient', name: 'tomatoes', quantity: '1 ½', unit: 'lb', notes: 'or canned' },
        { type: 'section', name: 'To serve' },
        { type: 'ingredient', name: 'ricotta salata', quantity: '', unit: '', notes: '' },
    ],
    steps: [
        { instruction: 'Fry the eggplant.', step_number: 1, photoFile: null, photoPreview: 'https://x/recipe-steps/r1/s1.jpg', photoPath: 'r1/s1.jpg', durationInput: '10' },
        { instruction: 'Simmer the sauce.', step_number: 2, photoFile: fakeFile, photoPreview: 'blob:http://localhost/abc', photoPath: null, durationInput: '' },
    ],
})

describe('snapshotKey', () => {
    it('scopes a new recipe to the user', () => {
        expect(snapshotKey('u1')).toBe('cookbook.recipeEdit:u1:new')
    })

    it('scopes an edit to the user and the recipe', () => {
        expect(snapshotKey('u1', 'r9')).toBe('cookbook.recipeEdit:u1:r9')
        expect(snapshotKey('u2', 'r9')).not.toBe(snapshotKey('u1', 'r9'))
    })
})

describe('buildSnapshot', () => {
    it('stamps version and time', () => {
        const snap = buildSnapshot(pristine(), 1234)
        expect(snap.v).toBe(SNAPSHOT_VERSION)
        expect(snap.savedAt).toBe(1234)
    })

    it('keeps text fields and section / ingredient rows', () => {
        const snap = buildSnapshot(filled(), 0)
        expect(snap.title).toBe('Pasta alla Norma')
        expect(snap.servings).toBe('4')
        expect(snap.rows[0]).toEqual({ type: 'section', name: 'For the sauce' })
        expect(snap.rows[1]).toEqual({ type: 'ingredient', name: 'tomatoes', quantity: '1 ½', unit: 'lb', notes: 'or canned' })
        expect(snap.ingredientLayout).toEqual(['quantity', 'unit', 'name'])
    })

    it('stringifies servings so an untouched number and a retyped string match', () => {
        expect(buildSnapshot({ ...pristine(), servings: 4 }).servings).toBe('4')
    })

    it('drops unsaved photo files and blob previews but records them as pending', () => {
        const snap = buildSnapshot({ ...filled(), imageFile: fakeFile, imagePreview: 'blob:http://localhost/cover' }, 0)
        expect(snap.imageUrl).toBeNull()
        expect(snap.pendingCover).toBe(true)
        expect(snap.pendingStepPhotos).toEqual([2])
        expect(snap.steps[1]).toEqual({ instruction: 'Simmer the sauce.', durationInput: '', photoPath: null })
        expect(JSON.stringify(snap)).not.toContain('blob:')
    })

    it('keeps photos that are already in storage', () => {
        const snap = buildSnapshot({ ...filled(), imagePreview: 'https://x/recipe-images/u1/c.jpg' }, 0)
        expect(snap.imageUrl).toBe('https://x/recipe-images/u1/c.jpg')
        expect(snap.pendingCover).toBe(false)
        expect(snap.steps[0].photoPath).toBe('r1/s1.jpg')
    })

    it('keeps the old path when an edit-mode step has a replacement pending', () => {
        const form = filled()
        form.steps[0] = { ...form.steps[0], photoFile: fakeFile, photoPreview: 'blob:http://localhost/new' }
        const snap = buildSnapshot(form, 0)
        expect(snap.steps[0].photoPath).toBe('r1/s1.jpg')
        expect(snap.pendingStepPhotos).toEqual([1, 2])
    })
})

describe('normalizeSnapshot', () => {
    const roundTrip = (snap) => normalizeSnapshot(JSON.parse(JSON.stringify(snap)))

    it('round-trips a built snapshot unchanged', () => {
        const snap = buildSnapshot(filled(), 5000)
        expect(roundTrip(snap)).toEqual(snap)
    })

    it('rejects payloads it cannot trust', () => {
        expect(normalizeSnapshot(null)).toBeNull()
        expect(normalizeSnapshot('nope')).toBeNull()
        expect(normalizeSnapshot([])).toBeNull()
        expect(normalizeSnapshot({ ...buildSnapshot(filled(), 1), v: 999 })).toBeNull()
        const { savedAt, ...noTime } = buildSnapshot(filled(), 1)
        expect(savedAt).toBe(1)
        expect(normalizeSnapshot(noTime)).toBeNull()
    })

    it('restores the one-ingredient-row and one-step invariants', () => {
        const snap = normalizeSnapshot({ v: SNAPSHOT_VERSION, savedAt: 1, rows: [{ type: 'section', name: 'Sauce' }], steps: [] })
        expect(snap.rows).toEqual([
            { type: 'section', name: 'Sauce' },
            { type: 'ingredient', name: '', quantity: '', unit: '', notes: '' },
        ])
        expect(snap.steps).toEqual([{ instruction: '', durationInput: '', photoPath: null }])
    })

    it('skips unknown row types and coerces junk fields to strings', () => {
        const snap = normalizeSnapshot({
            v: SNAPSHOT_VERSION,
            savedAt: 1,
            rows: [{ type: 'mystery' }, { type: 'ingredient', name: 7, quantity: null }, null],
            steps: [{ instruction: 'Stir', durationInput: 5 }],
        })
        expect(snap.rows).toEqual([{ type: 'ingredient', name: '', quantity: '', unit: '', notes: '' }])
        expect(snap.steps).toEqual([{ instruction: 'Stir', durationInput: '', photoPath: null }])
    })

    it('falls back to the default column order when the layout is malformed', () => {
        const snap = normalizeSnapshot({ v: SNAPSHOT_VERSION, savedAt: 1, ingredientLayout: ['name', 'name', 'unit'] })
        expect(snap.ingredientLayout).toEqual(['name', 'quantity', 'unit'])
    })

    it('drops unknown allergen / dietary slugs and duplicates', () => {
        const snap = normalizeSnapshot({
            v: SNAPSHOT_VERSION,
            savedAt: 1,
            allergens: ['dairy', 'dairy', 'kryptonite', 3],
            dietary: ['vegan', 'carnivore'],
        })
        expect(snap.allergens).toEqual(['dairy'])
        expect(snap.dietary).toEqual(['vegan'])
    })

    it('rejects a dead blob: cover URL', () => {
        const snap = normalizeSnapshot({ v: SNAPSHOT_VERSION, savedAt: 1, imageUrl: 'blob:http://localhost/x' })
        expect(snap.imageUrl).toBeNull()
    })

    it('treats a missing visibility as private, never widening the audience', () => {
        expect(normalizeSnapshot({ v: SNAPSHOT_VERSION, savedAt: 1 }).isPublic).toBe(false)
    })

    it('drops pending step numbers that point past the last step', () => {
        const snap = normalizeSnapshot({
            v: SNAPSHOT_VERSION,
            savedAt: 1,
            steps: [{ instruction: 'a' }, { instruction: 'b' }],
            pendingStepPhotos: [1, 2, 3, 0, 1.5, 'x'],
        })
        expect(snap.pendingStepPhotos).toEqual([1, 2])
    })
})

describe('sameSnapshotContent', () => {
    it('ignores when the snapshot was taken', () => {
        expect(sameSnapshotContent(buildSnapshot(filled(), 1), buildSnapshot(filled(), 999))).toBe(true)
    })

    it('sees a one-character edit', () => {
        const edited = { ...filled(), title: 'Pasta alla Norma!' }
        expect(sameSnapshotContent(buildSnapshot(filled()), buildSnapshot(edited))).toBe(false)
    })

    it('counts a pending photo pick as a change', () => {
        const picked = { ...pristine(), imageFile: fakeFile, imagePreview: 'blob:http://localhost/c' }
        expect(sameSnapshotContent(buildSnapshot(pristine()), buildSnapshot(picked))).toBe(false)
    })

    it('treats a retyped servings value as unchanged', () => {
        expect(sameSnapshotContent(
            buildSnapshot({ ...pristine(), servings: 4 }),
            buildSnapshot({ ...pristine(), servings: '4' }),
        )).toBe(true)
    })

    it('is false when either side is missing', () => {
        expect(sameSnapshotContent(null, buildSnapshot(pristine()))).toBe(false)
    })
})

describe('snapshotToForm', () => {
    it('rebuilds full editor step rows, renumbered, with previews from stored paths', () => {
        const snap = normalizeSnapshot(JSON.parse(JSON.stringify(buildSnapshot(filled(), 1))))
        const form = snapshotToForm(snap, { photoUrl: (p) => `https://cdn/${p}` })
        expect(form.steps).toEqual([
            { instruction: 'Fry the eggplant.', step_number: 1, photoFile: null, photoPreview: 'https://cdn/r1/s1.jpg', photoPath: 'r1/s1.jpg', durationInput: '10' },
            { instruction: 'Simmer the sauce.', step_number: 2, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' },
        ])
        expect(form.rows).toEqual(snap.rows)
        expect(form.rows).not.toBe(snap.rows)
    })

    it('hands back every field the setters need', () => {
        const form = snapshotToForm(normalizeSnapshot(buildSnapshot(filled(), 1)))
        expect(form).toMatchObject({
            title: 'Pasta alla Norma',
            description: 'Sicilian classic',
            servings: '4',
            isPublic: false,
            tagsInput: 'pasta, italian',
            allergens: ['wheat', 'dairy'],
            dietary: ['vegetarian'],
            ingredientLayout: ['quantity', 'unit', 'name'],
            imagePreview: null,
        })
    })

    it('defaults to no step previews when no resolver is given', () => {
        const form = snapshotToForm(normalizeSnapshot(buildSnapshot(filled(), 1)))
        expect(form.steps[0].photoPreview).toBeNull()
        expect(form.steps[0].photoPath).toBe('r1/s1.jpg')
    })
})

describe('describeSnapshotAge', () => {
    const now = 10 * 24 * 60 * 60 * 1000
    const ago = (ms) => describeSnapshotAge(now - ms, now)

    it('reads naturally at each scale', () => {
        expect(ago(30 * 1000)).toBe('less than a minute ago')
        expect(ago(60 * 1000)).toBe('1 minute ago')
        expect(ago(4 * 60 * 1000)).toBe('4 minutes ago')
        expect(ago(60 * 60 * 1000)).toBe('1 hour ago')
        expect(ago(5 * 60 * 60 * 1000)).toBe('5 hours ago')
        expect(ago(24 * 60 * 60 * 1000)).toBe('1 day ago')
        expect(ago(3 * 24 * 60 * 60 * 1000)).toBe('3 days ago')
    })

    it('clamps a future timestamp (clock skew) to just now', () => {
        expect(describeSnapshotAge(now + 5000, now)).toBe('less than a minute ago')
    })
})

describe('describePendingPhotos', () => {
    const snap = (pendingCover, pendingStepPhotos) => ({ pendingCover, pendingStepPhotos })

    it('is null when nothing was pending', () => {
        expect(describePendingPhotos(snap(false, []))).toBeNull()
    })

    it('names the cover, one step, or several steps', () => {
        expect(describePendingPhotos(snap(true, []))).toBe("Re-attach the cover photo — photos aren't kept in the backup.")
        expect(describePendingPhotos(snap(false, [2]))).toBe("Re-attach the photo for step 2 — photos aren't kept in the backup.")
        expect(describePendingPhotos(snap(false, [2, 3, 5]))).toBe("Re-attach the photos for steps 2, 3 and 5 — photos aren't kept in the backup.")
    })

    it('combines the cover and steps', () => {
        expect(describePendingPhotos(snap(true, [1]))).toBe("Re-attach the cover photo and the photo for step 1 — photos aren't kept in the backup.")
    })
})
