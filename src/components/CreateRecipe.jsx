import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import { supabase } from '../lib/supabaseClient'
import { parseQuantity, quantityToDisplay, appendFraction, FRACTION_GLYPHS } from '../lib/parseQuantity'
import { parseDurationToMs, formatMs, previewDuration } from '../lib/parseDuration'
import { ingredientsToRows, rowsToIngredients, stripLeadingEmptySection } from '../lib/ingredientSections'
import { useDragSort } from '../hooks/useDragSort'
import { arrayMove } from '../lib/dragSortCore'
import { ALLERGENS, DIETARY } from '../lib/dietaryTags'
import { resizeImage } from '../lib/resizeImage'
import UnitPickerSheet from './UnitPickerSheet'
import StepDurationSheet from './StepDurationSheet'
import { useIsPhone } from '../hooks/useIsPhone'
import { useSpeechDictation } from '../hooks/useSpeechDictation'
import { appendTranscript } from '../lib/dictation'
import { isCommitEnter, isComposingKeyEvent } from '../lib/imeComposition'
import DragHandleIcon from './DragHandleIcon'
import ImportRecipeModal from './ImportRecipeModal'
import {
    snapshotKey,
    buildSnapshot,
    sameSnapshotContent,
    normalizeSnapshot,
    snapshotToForm,
    describeSnapshotAge,
    describePendingPhotos,
} from '../lib/recipeFormSnapshot'
import { isDraftRecipe, describeBatchResult, describeDraftsInProgress } from '../lib/recipeDrafts'

// Column-order presets for an ingredient row. Purely a display concern — the
// data keys never move, so the layout choice doesn't touch what gets saved.
// The Enter "last field" target is whatever sits last in the active preset.
const LAYOUT_PRESETS = [
    ['name', 'quantity', 'unit'],
    ['quantity', 'unit', 'name'],
    ['unit', 'quantity', 'name'],
]
const FIELD_LABELS = { name: 'Name', quantity: 'Qty', unit: 'Unit' }

// Stage 21 — the ingredient editor holds a heterogeneous row list: ingredient
// rows plus section rows ({ type: 'section', name }). Section rows are never
// stored as rows; on save each ingredient inherits the nearest section row
// above it (src/lib/ingredientSections.js), and edit mode reconstructs them
// from the contiguous runs.
const emptyIngredientRow = () => ({ type: 'ingredient', name: '', quantity: '', unit: '', notes: '' })
// New recipes open with a blank section row above the first ingredient — a
// nudge toward "For the …" grouping. Dropped on save if left unnamed
// (stripLeadingEmptySection); edit mode replaces these rows with the loaded
// recipe, so the seed only affects a fresh create.
const emptySectionRow = () => ({ type: 'section', name: '' })

// Stage N — allergen/dietary chip state colors (inline; see the render note).
// Allergen ON = danger red so "contains" reads as a caution, not a neutral tag;
// dietary ON = affirmative green; OFF = quiet paper outline for both.
const CHIP_ON_ALLERGEN = { backgroundColor: '#b91c1c', color: '#fff', borderColor: '#b91c1c' }
const CHIP_ON_DIETARY = { backgroundColor: '#047857', color: '#fff', borderColor: '#047857' }
const CHIP_OFF = { backgroundColor: '#fff', color: '#4b5563', borderColor: '#d1d5db' }
const CHIP_HINT = { color: '#6b7280', fontWeight: 400 }

// Stage 23a — storage I/O for the crash backup (the pure serialize / validate
// / restore logic is src/lib/recipeFormSnapshot.js). localStorage can throw —
// Safari private mode, a full quota — and a backup is best-effort, so every
// failure is swallowed rather than surfaced over the author's work.
const BACKUP_DEBOUNCE_MS = 1000

function readBackup(key) {
    try {
        const raw = localStorage.getItem(key)
        return raw ? normalizeSnapshot(JSON.parse(raw)) : null
    } catch {
        return null
    }
}

function writeBackup(key, snap) {
    try {
        localStorage.setItem(key, JSON.stringify(snap))
    } catch {
        // Not writable (private mode / quota): the form just isn't backed up.
    }
}

function removeBackup(key) {
    try {
        localStorage.removeItem(key)
    } catch {
        // Nothing we can clear; a stale entry is dropped on its next read.
    }
}

const stepPhotoUrl = (path) => supabase.storage.from('recipe-steps').getPublicUrl(path).data.publicUrl

// onComplete({ toDrafts, refreshGrid }) — called once the editor is done. A
// saved draft goes to the Profile's Drafts tab; the home grid only reloads
// when something it shows may have changed (App's handleCreateComplete).
export default function CreateRecipe({ onComplete, userId, recipeToEdit }) {
    const isEditMode = !!recipeToEdit
    // Stage 23b — editing a draft (published_at IS NULL, migration 029). Save
    // draft is offered on a new recipe and on a draft; a published recipe
    // can't go back to being one.
    const isDraft = isDraftRecipe(recipeToEdit)
    const offersDraft = !isEditMode || isDraft

    const [loading, setLoading] = useState(false)
    // Which save is in flight, for the button labels: 'draft' | 'publish'.
    const [savingAs, setSavingAs] = useState(null)
    // How many drafts this author already has; the new-recipe page points to
    // them. Create mode only.
    const [draftCount, setDraftCount] = useState(0)
    const [title, setTitle] = useState(recipeToEdit?.title || '')
    const [description, setDescription] = useState(recipeToEdit?.description || '')
    const [servings, setServings] = useState(recipeToEdit?.servings || 1)
    const [isPublic, setIsPublic] = useState(recipeToEdit?.is_public ?? true)
    const [tagsInput, setTagsInput] = useState((recipeToEdit?.tags || []).join(', '))
    // Stage N — author-declared allergen / dietary slugs, from a fixed
    // canonical list (src/lib/dietaryTags.js). Hydrate from the recipe prop in
    // edit mode; NOT inferred from ingredients — the author declares them.
    const [allergens, setAllergens] = useState(recipeToEdit?.allergens || [])
    const [dietary, setDietary] = useState(recipeToEdit?.dietary || [])
    const [rows, setRows] = useState([emptySectionRow(), emptyIngredientRow()])
    // Active column order for the ingredient triplet (see LAYOUT_PRESETS).
    const [ingredientLayout, setIngredientLayout] = useState(LAYOUT_PRESETS[0])
    // Phone width swaps the unit combobox for a tap-first sheet and reveals the
    // Qty fraction chips; see src/hooks/useIsPhone.js for why this is a JS
    // media query rather than CSS visibility.
    const isPhone = useIsPhone()
    // Row index whose unit sheet is open (null = closed). One sheet at a time.
    const [unitSheetRow, setUnitSheetRow] = useState(null)
    // Step index whose timer sheet is open (null = closed).
    const [durationSheetStep, setDurationSheetStep] = useState(null)
    // Per-step dictation — the mic in each step head. One session at a time,
    // keyed by step index; see src/hooks/useSpeechDictation.js.
    const dictation = useSpeechDictation()
    // The screen-reader line for a dictation that landed ("Added to step 2.").
    // The visible preview is aria-hidden, so assistive tech hears the start
    // and the result rather than every interim word.
    const [dictationStatus, setDictationStatus] = useState('')
    // Row index whose Qty field has focus, so its fraction chips show. Cleared
    // on a delay so a chip tap lands before the row unmounts them.
    const [qtyFocusRow, setQtyFocusRow] = useState(null)
    const qtyBlurTimer = useRef(null)
    // Map of `${rowIndex}:${field}` -> input element, for keyboard focus moves.
    const inputRefs = useRef({})
    // Field key to focus on the next render (e.g. after Enter adds a new row).
    const pendingFocusRef = useRef(null)
    // Set with pendingFocusRef when the caret should land at the end of the
    // field — after freshly dictated words — not wherever focus() leaves it.
    const pendingCaretEndRef = useRef(false)
    // Stage 15 item 1 — each step row carries optional photo state:
    //   photoFile    — File the user just picked (null if untouched)
    //   photoPreview — blob: URL for a new pick, OR public URL for an
    //                  existing edit-mode photo. Used for the <img> src.
    //   photoPath    — storage path carried from DB in edit mode. Null
    //                  for new steps and for steps the user removed.
    const [steps, setSteps] = useState([{ instruction: '', step_number: 1, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' }])
    const [imageFile, setImageFile] = useState(null)
    const [imagePreview, setImagePreview] = useState(recipeToEdit?.image_url || null)
    // Stage 22 — paste-to-prefill import modal; create mode only.
    const [showImport, setShowImport] = useState(false)
    // Stage 22 v1.2 — multi-file batch import. importQueue holds recipes not yet
    // loaded into the form; batchTotal > 0 means a batch is in progress. The form
    // stays the per-item review surface (INPUT.md §2.2). The current item's
    // position is derived: batchTotal - importQueue.length.
    const [importQueue, setImportQueue] = useState([])
    const [batchTotal, setBatchTotal] = useState(0)
    const [batchSaved, setBatchSaved] = useState(0)
    // Batch items kept as drafts (Draft & next), counted apart from batchSaved.
    const [batchDrafted, setBatchDrafted] = useState(0)
    const [currentBatchName, setCurrentBatchName] = useState(null)
    // Stage 22 v1.3 — structured import warnings carried into an "Import notes"
    // banner; the no-* ones live-hide once their field fills (hybrid staleness).
    const [importWarnings, setImportWarnings] = useState([])
    const [skippedOpen, setSkippedOpen] = useState(false)

    // Stage 23a — crash backup. While the form differs from its *baseline* (the
    // pristine form on /new, the recipe as loaded in edit mode), a copy goes to
    // localStorage ~1s after the last edit, and is flushed at once when the page
    // hides or the editor unmounts. A refresh, back-swipe, logo tap, tab discard
    // or error-boundary reload then offers it back. The key is user- and
    // recipe-scoped (snapshotKey), so a shared device never hands one person
    // another's half-recipe and edits to X never restore into Y.
    const backupKey = userId ? snapshotKey(userId, recipeToEdit?.id) : null
    // Edit mode has nothing to compare against until fetchExistingDetails has
    // filled the rows and steps: no baseline, no writes, no banner before then.
    const [detailsReady, setDetailsReady] = useState(!isEditMode)
    // A backup found on open, offered by the restore banner. Never auto-applied.
    // The ref mirrors it for the effects below, which must see a just-found
    // offer in the same commit that found it.
    const [restoreOffer, setRestoreOffer] = useState(null)
    const restoreOfferRef = useRef(null)
    const baselineRef = useRef(null)
    // The newest snapshot not yet written ({ key, snap }), and its debounce timer.
    const pendingBackup = useRef(null)
    const backupTimer = useRef(null)
    // Set just before the editor is left on purpose (saved, cancelled, batch
    // finished): from then on nothing may be written back, or the unmount
    // flush would resurrect the form that was just saved or thrown away.
    const leavingRef = useRef(false)

    // Parse the comma-separated tag input into a clean, deduped, lowercase array.
    // Lowercase keeps "Vegan", "vegan", "VEGAN" from creating three buckets.
    const parsedTags = [...new Set(
        tagsInput.split(',').map(t => t.trim().toLowerCase()).filter(Boolean)
    )]

    // Stage N — toggle a slug in a fixed-list selection (allergens/dietary).
    // Functional setState so rapid taps don't drop against a stale array.
    const toggleSlug = (setter, value) =>
        setter(prev => prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value])

    useEffect(() => {
        if (isEditMode) {
            fetchExistingDetails()
        }
        // Load once per edit target; `fetchExistingDetails`/`isEditMode` both
        // derive from `recipeToEdit`, so keying on it alone is intentional.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [recipeToEdit])

    // Stage 23b — on /new, count the author's drafts so the page can point to
    // them before they start a second copy of something half-written.
    useEffect(() => {
        if (isEditMode || !userId) return
        let cancelled = false
        supabase
            .from('recipes')
            .select('id', { count: 'exact', head: true })
            .eq('author_id', userId)
            .is('published_at', null)
            .then(({ count, error }) => {
                if (!cancelled && !error) setDraftCount(count || 0)
            })
        return () => { cancelled = true }
    }, [isEditMode, userId])

    // After a render that requested it (e.g. Enter added a row), move focus to
    // the target field. Runs every render but only acts when a target is set.
    useEffect(() => {
        if (!pendingFocusRef.current) return
        const el = inputRefs.current[pendingFocusRef.current]
        pendingFocusRef.current = null
        const caretToEnd = pendingCaretEndRef.current
        pendingCaretEndRef.current = false
        if (!el) return
        el.focus()
        if (caretToEnd) el.setSelectionRange(el.value.length, el.value.length)
    })

    const focusField = (index, field) => {
        const el = inputRefs.current[`${index}:${field}`]
        if (el) el.focus()
    }

    async function fetchExistingDetails() {
        try {
            setLoading(true)
            // Fetch ingredients
            const { data: ingData } = await supabase
                .from('ingredients')
                .select('*')
                .eq('recipe_id', recipeToEdit.id)
                .order('order_index', { ascending: true })

            if (ingData?.length > 0) {
                // Stored numbers prefill as friendly fractions ("0.5" -> "½")
                // so the text field reads the way the author would type it.
                // Section rows are rebuilt from the contiguous runs (Stage 21).
                setRows(ingredientsToRows(ingData.map(i => ({
                    name: i.name,
                    quantity: quantityToDisplay(i.quantity),
                    // NULL units from the DB must land as '' — a null value
                    // prop flips the combobox input to uncontrolled and React
                    // warns on every keystroke.
                    unit: i.unit || '',
                    notes: i.notes || '',
                    section: i.section ?? null,
                }))))
            }

            // Fetch steps
            const { data: stepData } = await supabase
                .from('steps')
                .select('*')
                .eq('recipe_id', recipeToEdit.id)
                .order('step_number', { ascending: true })

            if (stepData?.length > 0) {
                // The rows are about to be replaced wholesale; a dictation
                // started on the placeholder step must not land in step 1.
                dictation.abort()
                setSteps(stepData.map(s => ({
                    instruction: s.instruction,
                    step_number: s.step_number,
                    photoFile: null,
                    photoPath: s.photo_path || null,
                    photoPreview: s.photo_path
                        ? supabase.storage.from('recipe-steps').getPublicUrl(s.photo_path).data.publicUrl
                        : null,
                    // Stage 19 Phase 2 — round-trip the stored seconds back to a
                    // mm:ss string the input can show and re-parse.
                    durationInput: s.duration_seconds ? formatMs(s.duration_seconds * 1000) : '',
                })))
            }
        } catch (error) {
            console.error('Error fetching details:', error)
        } finally {
            setLoading(false)
            // Same batch as the setSteps above, so the render that sees this
            // already holds the loaded rows and steps (the backup's baseline).
            setDetailsReady(true)
        }
    }

    const handleImageChange = (e) => {
        const file = e.target.files[0]
        if (file) {
            setImageFile(file)
            setImagePreview(URL.createObjectURL(file))
        }
    }

    const uploadImage = async (file) => {
        // Stage 20 §1.3 — downscale before upload, reusing resizeImage.js (the
        // same client-side ~1200px cap already used for comment + step photos).
        // resizeImage returns a JPEG Blob when it shrinks, or the original File
        // untouched when it's already within maxEdge / can't be decoded — so the
        // extension and contentType come from the result's `.type`, since a
        // resized Blob carries no filename to split.
        const resized = await resizeImage(file)
        const ext = resized.type === 'image/png' ? 'png'
            : resized.type === 'image/webp' ? 'webp'
            : 'jpg'
        const fileName = `${crypto.randomUUID()}.${ext}`
        const filePath = `${userId}/${fileName}`

        const { error: uploadError } = await supabase.storage
            .from('recipe-images')
            .upload(filePath, resized, { contentType: resized.type || 'image/jpeg' })

        if (uploadError) throw uploadError

        const { data: { publicUrl } } = supabase.storage
            .from('recipe-images')
            .getPublicUrl(filePath)

        return publicUrl
    }

    // How many actual ingredient rows exist — section rows don't count toward
    // the "always keep one row" invariant.
    const ingredientCount = rows.filter(r => r.type === 'ingredient').length

    // A row's first focusable field: the section-name input, or whatever
    // column leads the active layout preset.
    const rowStartField = (row) => row.type === 'section' ? 'section' : ingredientLayout[0]
    const focusRowStart = (index) => focusField(index, rowStartField(rows[index]))

    // Insert a fresh ingredient row at `index` and focus its first visible
    // field once it renders. Refs rebind positionally, so mid-list inserts
    // need no key bookkeeping.
    const insertIngredientAt = (index) => {
        pendingFocusRef.current = `${index}:${ingredientLayout[0]}`
        setRows(prev => [...prev.slice(0, index), emptyIngredientRow(), ...prev.slice(index)])
    }

    const addIngredient = () => insertIngredientAt(rows.length)

    // Stage 21 — append a named section row; ingredient rows beneath it (until
    // the next section row) inherit the label on save.
    const addSection = () => {
        pendingFocusRef.current = `${rows.length}:section`
        setRows([...rows, { type: 'section', name: '' }])
    }

    // Drop a row. Ingredient rows keep the ≥1 invariant (the button is hidden
    // at one remaining); section rows are always removable — their former
    // ingredients just inherit the section above. Refs rebind positionally on
    // re-render, so only the now-unused tail keys need pruning; focus then
    // lands on whatever row slid into the freed slot.
    const removeRow = (index) => {
        if (rows[index].type === 'ingredient' && ingredientCount === 1) return
        const tail = rows.length - 1
        for (const field of ['name', 'quantity', 'unit', 'section']) {
            delete inputRefs.current[`${tail}:${field}`]
        }
        const next = rows.filter((_, i) => i !== index)
        const focusIndex = Math.min(index, next.length - 1)
        pendingFocusRef.current = `${focusIndex}:${rowStartField(next[focusIndex])}`
        setRows(next)
    }

    // Cycle to the next column-order preset (Name-first -> Amount-first ->
    // Unit-first -> ...). Only the visual arrangement changes.
    const cycleLayout = () => {
        const idx = LAYOUT_PRESETS.findIndex(p => p.join() === ingredientLayout.join())
        setIngredientLayout(LAYOUT_PRESETS[(idx + 1) % LAYOUT_PRESETS.length])
    }

    // Stage 21 — drag-to-reorder for every editor row (ingredient and section
    // alike), reusing the viewer's pointer-based hook. Moves are pure state;
    // nothing persists until the recipe saves.
    const rowSort = useDragSort({ onMove: (from, to) => setRows(prev => arrayMove(prev, from, to)) })

    // Enter was confirmed on `field` of row `index`. Advance within the row;
    // on the last visible field, keep the entry flow inside the current
    // section: add a row at the end (last row), insert a fresh ingredient row
    // in place when the next row is a section heading (never walk into
    // editing an existing section's name), or jump to the next ingredient row.
    const commitIngredientField = (index, field) => {
        const pos = ingredientLayout.indexOf(field)
        if (pos < ingredientLayout.length - 1) {
            focusField(index, ingredientLayout[pos + 1])
            return
        }
        if (index === rows.length - 1) {
            addIngredient()
        } else if (rows[index + 1].type === 'section') {
            insertIngredientAt(index + 1)
        } else {
            focusRowStart(index + 1)
        }
    }

    // Enter handler for the plain Name / Qty inputs. The Unit field is a
    // combobox and routes its Enter through onCommit instead (so a highlighted
    // suggestion gets selected first). preventDefault stops the form submitting.
    const handleIngredientKeyDown = (index, field, e) => {
        // isCommitEnter, not `e.key === 'Enter'`: on a phone the Next key is
        // also the key an IME uses to accept what it is composing. Stealing
        // that one and moving focus mid-composition is what filled the Unit
        // field backwards ("noopselbAT"); see src/lib/imeComposition.js.
        if (!isCommitEnter(e)) return
        e.preventDefault()
        commitIngredientField(index, field)
    }

    // Enter on a section-name input means "now give it an ingredient": a
    // fresh row is added/inserted beneath the heading unless one already
    // follows, in which case focus just moves there. Never advances into
    // another section's name input.
    const handleSectionKeyDown = (index, e) => {
        if (!isCommitEnter(e)) return
        e.preventDefault()
        if (index === rows.length - 1) addIngredient()
        else if (rows[index + 1].type === 'section') insertIngredientAt(index + 1)
        else focusRowStart(index + 1)
    }

    const addStep = () => {
        // Focus the new step's textarea once it renders (parallels addIngredient).
        pendingFocusRef.current = `step:${steps.length}`
        setSteps([...steps, { instruction: '', step_number: steps.length + 1, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' }])
    }

    // Focus a step's instruction textarea (registered in inputRefs under a
    // `step:` key, alongside the ingredient field refs).
    const focusStep = (index) => {
        const el = inputRefs.current[`step:${index}`]
        if (el) el.focus()
    }

    // Ctrl/Cmd+Enter adds + focuses the next step (or advances to it). Plain
    // Enter is left alone — a step is a textarea that needs Enter for newlines
    // within an instruction, so unlike the single-line ingredient inputs this
    // never repurposes the bare key.
    const handleStepKeyDown = (index, e) => {
        if (!isCommitEnter(e) || !(e.metaKey || e.ctrlKey)) return
        e.preventDefault()
        if (index === steps.length - 1) addStep()
        else focusStep(index + 1)
    }

    // Drop a step row. Keeps at least one row (the button is hidden at length 1).
    // step_number is recomputed from position on save, but renumber the
    // survivors so state stays self-consistent. A pending pick's blob: preview
    // is an object URL — revoke it so it doesn't leak; edit-mode previews are
    // https storage URLs (orphaned on save, same posture as a cover swap), so
    // leave those alone.
    const removeStep = (index) => {
        if (steps.length === 1) return
        // A live dictation is keyed by index: removing its own step, or any
        // step above it, would shift a late result into the wrong row. A step
        // below it can go without interrupting.
        if (dictation.activeKey !== null && index <= dictation.activeKey) dictation.abort()
        const preview = steps[index].photoPreview
        if (preview && preview.startsWith('blob:')) URL.revokeObjectURL(preview)
        setSteps(steps
            .filter((_, i) => i !== index)
            .map((s, i) => ({ ...s, step_number: i + 1 })))
    }

    const handleStepPhotoChange = (index, file) => {
        if (!file) return
        const newSteps = [...steps]
        newSteps[index] = {
            ...newSteps[index],
            photoFile: file,
            photoPreview: URL.createObjectURL(file),
        }
        setSteps(newSteps)
    }

    // Clears both the new pick and any carry-forward path. On save, a step
    // with no file and no path writes photo_path=null, so the old storage
    // object becomes orphaned (same posture as recipe-images cover swaps).
    const handleStepPhotoRemove = (index) => {
        const newSteps = [...steps]
        newSteps[index] = {
            ...newSteps[index],
            photoFile: null,
            photoPreview: null,
            photoPath: null,
        }
        setSteps(newSteps)
    }

    // Field edit on any row — ingredient triplet/notes, or a section's name.
    const handleRowFieldChange = (index, field, value) => {
        setRows(prev => prev.map((r, i) => i === index ? { ...r, [field]: value } : r))
    }

    // --- phone-only ingredient affordances ---------------------------------

    // Qty fraction chips follow focus. The blur is deferred because tapping a
    // chip blurs the input first — unmounting the chips synchronously would
    // remove the button out from under the tap.
    const handleQtyFocus = (index) => {
        if (qtyBlurTimer.current) clearTimeout(qtyBlurTimer.current)
        setQtyFocusRow(index)
    }

    const handleQtyBlur = () => {
        qtyBlurTimer.current = setTimeout(() => setQtyFocusRow(null), 150)
    }

    // Tap a fraction glyph: apply it to that row's Qty and keep focus in the
    // field so the author can carry on typing (and the chips stay up).
    const applyFraction = (index, glyph) => {
        if (qtyBlurTimer.current) clearTimeout(qtyBlurTimer.current)
        setRows(prev => prev.map((r, i) => (
            i === index ? { ...r, quantity: appendFraction(r.quantity, glyph) } : r
        )))
        inputRefs.current[`${index}:quantity`]?.focus()
    }

    // Commit a unit chosen from the sheet, close it, and carry on down the row
    // exactly as confirming the old combobox did — so Enter-through-the-row
    // fast entry survives the switch to a modal.
    const handleUnitSheetSelect = (index, unit) => {
        handleRowFieldChange(index, 'unit', unit)
        setUnitSheetRow(null)
        commitIngredientField(index, 'unit')
    }

    // Dismissing without choosing must not advance — put focus back on the
    // trigger so the keyboard user is where they left off.
    const closeUnitSheet = (index) => {
        setUnitSheetRow(null)
        inputRefs.current[`${index}:unit`]?.focus()
    }

    // The trigger is a button, so Space/Enter already activate it. ArrowDown
    // opens too (the combobox idiom this replaced), and the IME guard keeps a
    // composing Enter from opening the sheet mid-word.
    const handleUnitTriggerKeyDown = (index, e) => {
        if (isComposingKeyEvent(e)) return
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            setUnitSheetRow(index)
        }
    }

    // Commit a duration chosen on the dial (or typed in the sheet) back into the
    // step's raw string, then close. The sheet hands us an already-formatted
    // clock string, so the inline field and the sheet always agree.
    const handleDurationCommit = (index, durationInput) => {
        handleStepDurationChange(index, durationInput)
        setDurationSheetStep(null)
    }

    // Drop the pending chip-hide timer if the editor unmounts mid-entry.
    useEffect(() => () => {
        if (qtyBlurTimer.current) clearTimeout(qtyBlurTimer.current)
    }, [])

    const handleStepChange = (index, value) => {
        const newSteps = [...steps]
        newSteps[index].instruction = value
        setSteps(newSteps)
    }

    // Land a finished dictation in its step. A functional update, because the
    // words arrive asynchronously: closing over `steps` from the moment the mic
    // was tapped would wipe out anything typed while it listened.
    const commitDictation = (index, text) => {
        setSteps(prev => prev.map((s, i) => (
            i === index ? { ...s, instruction: appendTranscript(s.instruction, text) } : s
        )))
        setDictationStatus(`Added to step ${index + 1}.`)
        // On desktop, put the caret after the new words so the author can carry
        // straight on typing — unless they've already moved to another field.
        // Never on a phone: focusing the textarea would raise the keyboard over
        // the form (the same call as the sheets' autoFocusFilter/autoFocusType).
        const active = document.activeElement
        const waiting = !active || active === document.body || active.dataset?.dictateStep === String(index)
        if (!isPhone && waiting) {
            pendingFocusRef.current = `step:${index}`
            pendingCaretEndRef.current = true
        }
    }

    // The mic is a toggle: tap to listen, tap the listening mic to stop and
    // keep what was heard. Tapping another step's mic starts over there and
    // drops the first step's unfinished words.
    const toggleDictation = (index) => {
        if (dictation.activeKey === index) {
            dictation.stop()
            return
        }
        setDictationStatus('')
        dictation.start(index, text => commitDictation(index, text))
    }

    // Stage 19 Phase 2 — raw timer string per step; parsed to seconds on save.
    const handleStepDurationChange = (index, value) => {
        const newSteps = [...steps]
        newSteps[index] = { ...newSteps[index], durationInput: value }
        setSteps(newSteps)
    }

    // Stage 23a — the form as a backup snapshot (handlers only; the effects
    // below build theirs from their own dependency values).
    const currentSnapshot = () => buildSnapshot({
        title, description, servings, isPublic, tagsInput, allergens, dietary,
        ingredientLayout, rows, steps, imageFile, imagePreview,
    })
    const hasUnsavedChanges = () =>
        !!baselineRef.current && !sameSnapshotContent(currentSnapshot(), baselineRef.current)

    // Once the form is comparable (mount on /new, after fetchExistingDetails in
    // edit mode), record the baseline and look for a backup to offer. A backup
    // that can't be trusted, or that matches what's already on screen, is
    // dropped rather than offered.
    useEffect(() => {
        if (!detailsReady || baselineRef.current) return
        const baseline = buildSnapshot({
            title, description, servings, isPublic, tagsInput, allergens, dietary,
            ingredientLayout, rows, steps, imageFile, imagePreview,
        })
        baselineRef.current = baseline
        if (!backupKey) return
        const stored = readBackup(backupKey)
        if (!stored || sameSnapshotContent(stored, baseline)) {
            removeBackup(backupKey)
            return
        }
        restoreOfferRef.current = stored
        setRestoreOffer(stored)
        // Runs once, when the form first becomes comparable: later edits must
        // not move the baseline, so the form values are read but not deps.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [detailsReady, backupKey])

    // Debounced write. Back at the baseline means nothing is worth keeping —
    // unless an undecided offer is on screen, in which case storage goes back
    // to holding that offer. Typing while the banner is up does back up the new
    // work (it's what the author is doing now); the offer stays in memory until
    // Restore or Discard.
    useEffect(() => {
        const baseline = baselineRef.current
        if (!backupKey || !baseline || leavingRef.current) return
        if (backupTimer.current) {
            clearTimeout(backupTimer.current)
            backupTimer.current = null
        }
        const snap = buildSnapshot({
            title, description, servings, isPublic, tagsInput, allergens, dietary,
            ingredientLayout, rows, steps, imageFile, imagePreview,
        })
        if (sameSnapshotContent(snap, baseline)) {
            pendingBackup.current = null
            if (restoreOfferRef.current) writeBackup(backupKey, restoreOfferRef.current)
            else removeBackup(backupKey)
            return
        }
        pendingBackup.current = { key: backupKey, snap }
        backupTimer.current = setTimeout(() => {
            backupTimer.current = null
            const pending = pendingBackup.current
            pendingBackup.current = null
            if (pending) writeBackup(pending.key, pending.snap)
        }, BACKUP_DEBOUNCE_MS)
    }, [backupKey, detailsReady, restoreOffer, title, description, servings, isPublic, tagsInput,
        allergens, dietary, ingredientLayout, rows, steps, imageFile, imagePreview])

    // Write anything still pending the moment the page hides (a phone may
    // discard a backgrounded tab — e.g. behind the camera picker — without
    // another chance) and when the editor unmounts (logo tap, back-swipe).
    useEffect(() => {
        const flush = () => {
            if (backupTimer.current) {
                clearTimeout(backupTimer.current)
                backupTimer.current = null
            }
            const pending = pendingBackup.current
            pendingBackup.current = null
            if (pending && !leavingRef.current) writeBackup(pending.key, pending.snap)
        }
        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') flush()
        }
        document.addEventListener('visibilitychange', onVisibilityChange)
        window.addEventListener('pagehide', flush)
        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange)
            window.removeEventListener('pagehide', flush)
            flush()
        }
    }, [])

    // Forget what's pending. Called before anything that ends the edit on
    // purpose (save, a confirmed Cancel, Discard), so the unmount flush has
    // nothing left to write back.
    const cancelPendingBackup = () => {
        if (backupTimer.current) {
            clearTimeout(backupTimer.current)
            backupTimer.current = null
        }
        pendingBackup.current = null
    }

    const restoreBackup = () => {
        const snap = restoreOfferRef.current
        if (!snap) return
        if (hasUnsavedChanges() && !window.confirm(`Replace what you've entered with the backup from ${describeSnapshotAge(snap.savedAt)}?`)) return
        const form = snapshotToForm(snap, { photoUrl: stepPhotoUrl })
        setTitle(form.title)
        setDescription(form.description)
        setServings(form.servings)
        setIsPublic(form.isPublic)
        setTagsInput(form.tagsInput)
        setAllergens(form.allergens)
        setDietary(form.dietary)
        setIngredientLayout(form.ingredientLayout)
        setRows(form.rows)
        setSteps(form.steps)
        setImageFile(null)
        // A cover that was a pending pick comes back as null: show what Save
        // would keep instead — the recipe's stored cover, if it has one.
        setImagePreview(form.imagePreview ?? (snap.pendingCover ? (recipeToEdit?.image_url || null) : null))
        restoreOfferRef.current = null
        setRestoreOffer(null)
        toast.success('Unsaved changes restored.')
        const photoNote = describePendingPhotos(snap)
        if (photoNote) toast(photoNote, { duration: 8000 })
    }

    const discardRestoreOffer = () => {
        restoreOfferRef.current = null
        setRestoreOffer(null)   // the write effect re-runs: clears storage, or backs up current work
    }

    // Cancel on a changed form asks first — one stray tap would otherwise lose
    // the form *and* its backup. An offer the author never answered survives.
    const handleCancel = () => {
        if (hasUnsavedChanges() && !window.confirm(
            isDraft ? 'Discard your unsaved changes to this draft? (Save draft keeps them.)'
            : isEditMode ? 'Discard your unsaved changes to this recipe?'
            : 'Discard this recipe? What you\'ve entered so far will be lost. (Save draft keeps it for later.)')) return
        leavingRef.current = true
        cancelPendingBackup()
        if (backupKey) {
            if (restoreOfferRef.current) writeBackup(backupKey, restoreOfferRef.current)
            else removeBackup(backupKey)
        }
        // A draft goes back to the Drafts tab it was most likely opened from;
        // the grid never shows it, so it needn't reload. Anything else goes
        // home to a reloaded grid as before, since a batch may have saved
        // recipes before this Cancel.
        onComplete({ toDrafts: isDraft, refreshGrid: !isDraft })
    }

    // Stage 22 — anything already typed anywhere in the form. Gates the
    // import-overwrite confirm so a blank form fills silently but real work
    // never vanishes without a yes.
    const formIsDirty = () =>
        title.trim() !== '' || description.trim() !== '' || tagsInput.trim() !== '' ||
        allergens.length > 0 || dietary.length > 0 ||
        imageFile !== null ||
        rows.some(r => r.type === 'section'
            ? (r.name || '').trim() !== ''
            : ((r.name || '').trim() !== '' || String(r.quantity ?? '').trim() !== '' ||
                (r.unit || '').trim() !== '' || (r.notes || '').trim() !== '')) ||
        steps.some(s => s.instruction.trim() !== '' || s.photoFile || (s.durationInput || '').trim() !== '')

    // Overwrite every form field from a parsed import — the pure fill, with no
    // confirm and no toast, so the batch advance can reuse it between items.
    // Routes through the same state the author would type into (the form is the
    // preview/correction surface; Save runs the unchanged Stage 21 pipeline).
    // Clears the cover image too — imports carry none, and in a batch a prior
    // item's pick must not bleed into the next. Flips to private: republishing
    // someone else's prose should be an explicit choice, not a default.
    const applyRecipe = (recipe, warnings = []) => {
        // Every step is about to be replaced; drop any dictation in flight.
        dictation.abort()
        setTitle(recipe.title)
        setDescription(recipe.description)
        setServings(recipe.servings || 1)
        setTagsInput(recipe.tags.join(', '))
        // Imports never carry allergens/dietary — the author must declare them
        // deliberately (inferring safety data from prose is the antipattern this
        // stage exists to avoid). Reset so a prior batch item can't bleed in.
        setAllergens([])
        setDietary([])
        const importedRows = ingredientsToRows(recipe.ingredients.map(i => ({
            name: i.name,
            quantity: i.quantity,
            unit: i.unit,
            notes: i.notes || '',
            section: i.section ?? null,
        })))
        setRows(importedRows.length > 0 ? importedRows : [emptyIngredientRow()])
        setSteps(recipe.steps.length > 0
            ? recipe.steps.map((s, i) => ({ instruction: s.instruction, step_number: i + 1, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' }))
            : [{ instruction: '', step_number: 1, photoFile: null, photoPreview: null, photoPath: null, durationInput: '' }])
        setImageFile(null)
        setImagePreview(null)
        setIsPublic(false)
        // multi-recipe is informational and already acted on — don't nag in the form.
        setImportWarnings(warnings.filter(w => w.code !== 'multi-recipe'))
        setSkippedOpen(false)
    }

    // Single import (paste or one file): confirm over a dirty form, fill, close.
    const applyImport = (recipe, warnings) => {
        if (formIsDirty() && !window.confirm('Replace the current form contents with the imported recipe?')) return
        applyRecipe(recipe, warnings)
        setShowImport(false)
        toast.success('Recipe imported and set to private. Switch it to Public when you\'re ready.')
    }

    // Multi-file batch (INPUT.md §2.2): load the first recipe now, queue the
    // rest. Each is reviewed and saved (or skipped) through the normal flow;
    // save-and-advance lives in handleSubmit, skip/exit below. A one-item
    // "batch" degrades to a plain import (no banner).
    const startBatch = (items) => {
        if (!items || items.length === 0) return
        if (formIsDirty() && !window.confirm('Replace the current form contents with the imported recipes?')) return
        applyRecipe(items[0].recipe, items[0].warnings)
        setCurrentBatchName(items[0].fileName || null)
        setShowImport(false)
        if (items.length === 1) {
            toast.success('Recipe imported and set to private. Switch it to Public when you\'re ready.')
            return
        }
        setImportQueue(items.slice(1))
        setBatchTotal(items.length)
        setBatchSaved(0)
        toast.success(`Batch import — ${items.length} recipes. Review and save each, or skip.`)
    }

    // Load the next queued recipe; returns false when the queue is empty.
    const advanceBatch = () => {
        if (importQueue.length === 0) return false
        const [next, ...rest] = importQueue
        applyRecipe(next.recipe, next.warnings)
        setCurrentBatchName(next.fileName || null)
        setImportQueue(rest)
        return true
    }

    const clearBatch = () => {
        setBatchTotal(0)
        setImportQueue([])
        setBatchSaved(0)
        setBatchDrafted(0)
        setCurrentBatchName(null)
    }

    // Skip the current item without saving it: advance, or finish if it was last.
    const skipBatchItem = () => {
        if (!advanceBatch()) {
            const saved = batchSaved
            const drafted = batchDrafted
            clearBatch()
            // Skipping the last item ends the edit: the skipped recipe was
            // deliberately not saved, so it isn't kept either.
            leavingRef.current = true
            cancelPendingBackup()
            if (backupKey) removeBackup(backupKey)
            toast.success(`Batch import done — ${describeBatchResult(saved, drafted)}.`)
            onComplete({ toDrafts: drafted > 0, refreshGrid: saved > 0 })
        }
    }

    // Bail out of the batch but keep the current form (still savable by hand).
    const exitBatch = () => {
        clearBatch()
        toast('Exited batch import — the current recipe is still here to save or clear.')
    }

    // Save Recipe: the form's submit, so the browser checks the required
    // fields first. On a draft it also publishes it.
    const handleSubmit = (e) => {
        e.preventDefault()
        saveRecipe({ asDraft: false })
    }

    // Stage 23b — Save draft (Draft & next in a batch). A plain button rather
    // than a submit, so the form's validation is skipped: a draft can be saved
    // before it has a title.
    const handleSaveDraft = () => saveRecipe({ asDraft: true })

    const saveRecipe = async ({ asDraft }) => {
        // Save what's in the fields now. Words still being recognized would
        // arrive after the steps below were read, so drop them rather than
        // let them land in a form that has already been saved.
        dictation.abort()
        setLoading(true)
        setSavingAs(asDraft ? 'draft' : 'publish')

        try {
            let imageUrl = imagePreview
            if (imageFile) {
                imageUrl = await uploadImage(imageFile)
            }

            let recipeId = recipeToEdit?.id

            if (isEditMode) {
                // Update Recipe
                const { error: recipeError } = await supabase
                    .from('recipes')
                    .update({
                        title,
                        description,
                        servings,
                        is_public: isPublic,
                        image_url: imageUrl,
                        tags: parsedTags,
                        allergens,
                        dietary
                    })
                    .eq('id', recipeId)

                if (recipeError) throw recipeError

                // Delete old ingredients and steps to replace them
                await supabase.from('ingredients').delete().eq('recipe_id', recipeId)
                await supabase.from('steps').delete().eq('recipe_id', recipeId)
            } else {
                // Insert Recipe
                const { data: recipe, error: recipeError } = await supabase
                    .from('recipes')
                    .insert([{
                        author_id: userId,
                        title,
                        description,
                        servings,
                        is_public: isPublic,
                        image_url: imageUrl,
                        tags: parsedTags,
                        allergens,
                        dietary,
                        // NULL keeps it a draft. Leaving the column out lets
                        // the database stamp it as published now (029).
                        ...(asDraft ? { published_at: null } : {}),
                    }])
                    .select()
                    .single()

                if (recipeError) throw recipeError
                recipeId = recipe.id
            }

            // Insert Ingredients. Section rows collapse into a `section` label
            // on each ingredient (nearest section row above; null when
            // unsectioned) — see src/lib/ingredientSections.js.
            const ingredientsToInsert = rowsToIngredients(stripLeadingEmptySection(rows))
                .filter(i => i.name.trim() !== '')
                .map((ing, index) => ({
                    recipe_id: recipeId,
                    name: ing.name,
                    // Fractions/mixed numbers ("1 1/2", "½") parse to a number
                    // for the NUMERIC column; empty/unparseable falls back to 0
                    // (preserving the prior `ing.quantity || 0` behavior).
                    quantity: parseQuantity(ing.quantity) ?? 0,
                    unit: ing.unit,
                    notes: ing.notes?.trim() || null,
                    section: ing.section,
                    order_index: index
                }))

            if (ingredientsToInsert.length > 0) {
                const { error: ingError } = await supabase
                    .from('ingredients')
                    .insert(ingredientsToInsert)
                if (ingError) throw ingError
            }

            // Insert Steps. Carry forward existing photo_path values from
            // edit mode so unchanged photos stay attached after the
            // delete-then-reinsert cycle above. New file picks go through
            // a second pass after IDs are minted, since the storage path
            // includes the step.id.
            const nonEmptySteps = steps.filter(s => s.instruction.trim() !== '')
            const stepsToInsert = nonEmptySteps.map((step, index) => {
                // Parse the author's timer string (bare-minutes / mm:ss) to whole
                // seconds; blank or unparseable collapses to NULL so the column
                // stays clean and the step just shows no preset chip.
                const durMs = parseDurationToMs(step.durationInput)
                return {
                    recipe_id: recipeId,
                    step_number: index + 1,
                    instruction: step.instruction,
                    photo_path: step.photoFile ? null : (step.photoPath || null),
                    duration_seconds: durMs ? Math.round(durMs / 1000) : null,
                }
            })

            let insertedSteps = []
            if (stepsToInsert.length > 0) {
                const { data: stepRows, error: stepError } = await supabase
                    .from('steps')
                    .insert(stepsToInsert)
                    .select('id, step_number')
                    .order('step_number', { ascending: true })
                if (stepError) throw stepError
                insertedSteps = stepRows
            }

            // Stage 15 item 1 — Option A: upload pending step photos now
            // that step IDs exist, then patch photo_path on each row.
            // Failures here leave the recipe saved with a missing photo;
            // surface a toast but don't roll back the recipe itself —
            // the user can re-edit and re-attach.
            const photoUpdatePromises = []
            for (let i = 0; i < nonEmptySteps.length; i++) {
                const step = nonEmptySteps[i]
                if (!step.photoFile) continue
                const inserted = insertedSteps[i]
                if (!inserted) continue
                photoUpdatePromises.push((async () => {
                    // Stage 20 §1.3 — downscale before upload (same resizeImage
                    // cap as comment photos). The result is a JPEG Blob when
                    // resized, else the original File; derive ext + contentType
                    // from the result's `.type` rather than the picked filename.
                    const resized = await resizeImage(step.photoFile)
                    const ext = resized.type === 'image/png' ? 'png'
                        : resized.type === 'image/webp' ? 'webp'
                        : 'jpg'
                    const path = `${recipeId}/${inserted.id}.${ext}`
                    const { error: uploadError } = await supabase.storage
                        .from('recipe-steps')
                        .upload(path, resized, { upsert: true, contentType: resized.type || 'image/jpeg' })
                    if (uploadError) throw uploadError
                    const { error: updateError } = await supabase
                        .from('steps')
                        .update({ photo_path: path })
                        .eq('id', inserted.id)
                    if (updateError) throw updateError
                })())
            }

            if (photoUpdatePromises.length > 0) {
                const results = await Promise.allSettled(photoUpdatePromises)
                const failed = results.filter(r => r.status === 'rejected').length
                if (failed > 0) {
                    toast.error(`Recipe saved, but ${failed} step photo${failed === 1 ? '' : 's'} failed to upload. Edit the recipe to retry.`)
                }
            }

            // Stage 23b — publishing a draft comes last, once everything above
            // has saved: a save that fails halfway leaves a draft rather than a
            // half-saved published recipe, and followers (notified by the
            // database, migration 029) only hear about it once it's complete.
            // The server stamps the time; the value sent only has to be set.
            const publishing = isDraft && !asDraft
            if (publishing) {
                const { error: publishError } = await supabase
                    .from('recipes')
                    .update({ published_at: new Date().toISOString() })
                    .eq('id', recipeId)
                if (publishError) throw publishError
            }

            toast.success(asDraft ? 'Draft saved. It\'s under Drafts on your profile.'
                : publishing ? 'Recipe published!'
                : isEditMode ? 'Recipe updated successfully!' : 'Recipe created successfully!')

            // Saved: the backup has done its job (a batch's next item starts
            // its own once it differs from the pristine form). A failed save
            // throws above and keeps it.
            cancelPendingBackup()
            restoreOfferRef.current = null
            setRestoreOffer(null)
            if (backupKey) removeBackup(backupKey)

            // Batch mode: stay on the form and load the next queued recipe
            // instead of navigating away. onComplete (→ home) fires only once
            // the queue is drained. A failed save throws above, so it never
            // reaches here — the current item stays loaded for a retry.
            if (batchTotal > 0) {
                const saved = batchSaved + (asDraft ? 0 : 1)
                const drafted = batchDrafted + (asDraft ? 1 : 0)
                setBatchSaved(saved)
                setBatchDrafted(drafted)
                if (!advanceBatch()) {
                    clearBatch()
                    toast.success(`Batch import complete — ${describeBatchResult(saved, drafted)}.`)
                    leavingRef.current = true
                    onComplete({ toDrafts: drafted > 0, refreshGrid: saved > 0 })
                }
            } else {
                leavingRef.current = true
                // A draft lands on the Drafts tab and changes nothing on the
                // grid; a saved or published recipe goes home to a fresh grid.
                onComplete(asDraft ? { toDrafts: true, refreshGrid: false } : {})
            }
        } catch (error) {
            toast.error(error.message)
        } finally {
            setLoading(false)
            setSavingAs(null)
        }
    }

    // Import-notes banner: the no-* structural warnings live-hide once their
    // field is filled (hybrid staleness); placement/recovery ones stay until
    // dismissed or actioned.
    const visibleWarnings = importWarnings.filter(w => {
        if (w.code === 'no-title') return title.trim() === ''
        if (w.code === 'no-ingredients') return !rows.some(r => r.type === 'ingredient' && (r.name || '').trim() !== '')
        if (w.code === 'no-steps') return !steps.some(s => s.instruction.trim() !== '')
        return true
    })

    const dismissWarning = (target) => setImportWarnings(ws => ws.filter(w => w !== target))

    // Recover skipped Notes/Nutrition text into the description (append, never
    // overwrite), then drop the warning.
    const recoverToDescription = (w) => {
        setDescription(d => (d.trim() ? `${d.trim()}\n\n${w.text}` : w.text))
        dismissWarning(w)
        toast.success('Skipped text added to the description.')
    }

    return (
        <div className="create-recipe-container">
            <div className="form-card">
                {restoreOffer && (
                    <div className="mb-4 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm" role="region" aria-label="Unsaved changes">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                            <span className="text-sky-900 font-medium min-w-0">
                                Unsaved changes from {describeSnapshotAge(restoreOffer.savedAt)} on this device
                            </span>
                            <div className="flex items-center gap-2 flex-shrink-0">
                                <button
                                    type="button"
                                    onClick={restoreBackup}
                                    className="min-h-11 sm:min-h-0 px-3 py-1.5 bg-sky-700 hover:bg-sky-800 text-white font-medium rounded-md transition-colors"
                                >
                                    Restore
                                </button>
                                <button
                                    type="button"
                                    onClick={discardRestoreOffer}
                                    className="min-h-11 sm:min-h-0 px-3 py-1.5 bg-white border border-sky-200 hover:bg-sky-100 text-sky-800 rounded-md transition-colors"
                                >
                                    Discard
                                </button>
                            </div>
                        </div>
                        {describePendingPhotos(restoreOffer) && (
                            <p className="mt-1.5 text-sky-800">{describePendingPhotos(restoreOffer)}</p>
                        )}
                    </div>
                )}
                {batchTotal > 0 && (
                    <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm">
                        <span className="text-indigo-900 font-medium min-w-0">
                            Batch import — reviewing {batchTotal - importQueue.length} of {batchTotal}
                            {currentBatchName ? <span className="text-indigo-700 font-normal break-words"> · {currentBatchName}</span> : null}
                        </span>
                        <div className="flex items-center gap-2 flex-shrink-0">
                            <button
                                type="button"
                                onClick={skipBatchItem}
                                className="px-3 py-1.5 bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-800 rounded-md transition-colors"
                            >
                                Skip
                            </button>
                            <button
                                type="button"
                                onClick={exitBatch}
                                className="px-3 py-1.5 text-indigo-700 hover:text-indigo-900 rounded-md transition-colors"
                            >
                                Exit batch
                            </button>
                        </div>
                    </div>
                )}
                {visibleWarnings.length > 0 && (
                    <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm" role="region" aria-label="Import notes">
                        <div className="flex items-center justify-between gap-3 mb-1.5">
                            <span className="font-medium text-amber-900">Import notes</span>
                            <button type="button" onClick={() => setImportWarnings([])} className="text-xs text-amber-700 hover:text-amber-900">Dismiss all ✕</button>
                        </div>
                        <ul className="space-y-1.5">
                            {visibleWarnings.map((w, i) => (
                                <li key={i} className="text-amber-800">
                                    <div className="flex items-start justify-between gap-3">
                                        <span>⚠ {w.message}</span>
                                        {w.code === 'skipped-notes' && (
                                            <span className="flex-shrink-0 flex gap-3 whitespace-nowrap">
                                                <button type="button" onClick={() => setSkippedOpen(o => !o)} className="text-amber-700 hover:text-amber-900 underline decoration-dotted">{skippedOpen ? 'Hide' : 'View'}</button>
                                                <button type="button" onClick={() => recoverToDescription(w)} className="text-amber-700 hover:text-amber-900 underline decoration-dotted">Add to description</button>
                                            </span>
                                        )}
                                    </div>
                                    {w.code === 'skipped-notes' && skippedOpen && (
                                        <pre className="mt-1 whitespace-pre-wrap break-words rounded border border-amber-200 bg-white/60 px-2 py-1.5 text-xs text-amber-900">{w.text}</pre>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {/* Stage 23b — point to drafts already in progress before the
                    author starts another copy of one. Not during a batch,
                    which has its own banner. */}
                {!isEditMode && draftCount > 0 && batchTotal === 0 && (
                    <p className="mb-4 text-sm text-gray-600">
                        {describeDraftsInProgress(draftCount)}{' '}
                        <Link to="/profile?tab=drafts" className="font-medium text-indigo-700 hover:text-indigo-900 underline underline-offset-2">
                            See your drafts
                        </Link>
                    </p>
                )}
                <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                        <h2>{isDraft ? 'Edit Draft' : isEditMode ? 'Edit Recipe' : 'Create New Recipe'}</h2>
                        {isDraft && (
                            <span className="draft-chip" title="Only you can see a draft. Save Recipe publishes it.">Draft</span>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        {/* Visibility toggle — shown in both create and edit mode (an
                            author must always be able to flip a recipe public/private).
                            Eye paths must stay in sync with the private badge on RecipeCard. */}
                        <button
                            type="button"
                            onClick={() => setIsPublic(v => !v)}
                            aria-pressed={isPublic}
                            title={isPublic ? 'Anyone can view this recipe' : 'Only you can view this recipe'}
                            className={`visibility-toggle${isPublic ? '' : ' is-private'}`}
                        >
                            {isPublic ? (
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
                                    <circle cx="12" cy="12" r="3" />
                                </svg>
                            ) : (
                                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                                    <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                                    <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                                    <path d="m2 2 20 20" />
                                </svg>
                            )}
                            {isPublic ? 'Public' : 'Private'}
                        </button>
                        {!isEditMode && (
                            <button
                                type="button"
                                onClick={() => setShowImport(true)}
                                title="Prefill the form by pasting a recipe"
                                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-md transition-colors"
                            >
                                Import…
                            </button>
                        )}
                    </div>
                </div>
                <form onSubmit={handleSubmit}>
                    <section className="form-section">
                        <h3>Basic Info</h3>
                        <div className="form-group image-upload">
                            <label>Cover Image</label>
                            <div className="image-preview-container">
                                {imagePreview ? (
                                    <img src={imagePreview} alt="Preview" className="preview-img" />
                                ) : (
                                    <div className="placeholder-preview">No image selected</div>
                                )}
                                <input type="file" accept="image/*" onChange={handleImageChange} />
                            </div>
                        </div>
                        <div className="form-group">
                            <label>Title</label>
                            <input type="text" value={title} onChange={e => setTitle(e.target.value)} required />
                        </div>
                        <div className="form-group">
                            <label>Description</label>
                            <textarea value={description} onChange={e => setDescription(e.target.value)} />
                        </div>
                        <div className="form-row">
                            <div className="form-group">
                                <label>Servings</label>
                                <input type="number" value={servings} onChange={e => setServings(e.target.value)} min="1" />
                            </div>
                        </div>
                        <div className="form-group">
                            <label>Tags <span className="text-sm text-gray-500 font-normal">(comma-separated)</span></label>
                            <input
                                type="text"
                                value={tagsInput}
                                onChange={e => setTagsInput(e.target.value)}
                                placeholder="vegan, weeknight, asian"
                            />
                            {parsedTags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mt-2">
                                    {parsedTags.map(tag => (
                                        <span key={tag} className="px-2.5 py-1 bg-indigo-50 text-indigo-700 text-xs font-medium rounded-full">
                                            {tag}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                        {/* Stage N — author-declared allergens (safety-critical,
                            never inferred). Fixed canonical list; toggle chips.
                            State colors are inline: this component's buttons are
                            zeroed by Tailwind Preflight and the palette utilities
                            aren't reliably JIT-emitted here, so a safety toggle
                            can't depend on a utility class resolving. Selected =
                            danger red (contains), unselected = quiet outline. */}
                        <div className="form-group">
                            <label>Allergens <span className="text-sm" style={CHIP_HINT}>(this recipe contains)</span></label>
                            <div className="flex flex-wrap gap-2 mt-1">
                                {ALLERGENS.map(a => {
                                    const on = allergens.includes(a.value)
                                    return (
                                        <button
                                            key={a.value}
                                            type="button"
                                            aria-pressed={on}
                                            onClick={() => toggleSlug(setAllergens, a.value)}
                                            className="px-3 py-1.5 rounded-full text-sm font-medium border transition-colors"
                                            style={on ? CHIP_ON_ALLERGEN : CHIP_OFF}
                                        >
                                            {a.label}
                                        </button>
                                    )
                                })}
                            </div>
                            <p className="text-xs mt-1.5 italic" style={CHIP_HINT}>
                                You declare these — they are never guessed from your ingredients. Cooks filter on what you flag here.
                            </p>
                        </div>
                        <div className="form-group">
                            <label>Dietary <span className="text-sm" style={CHIP_HINT}>(this recipe is)</span></label>
                            <div className="flex flex-wrap gap-2 mt-1">
                                {DIETARY.map(d => {
                                    const on = dietary.includes(d.value)
                                    return (
                                        <button
                                            key={d.value}
                                            type="button"
                                            aria-pressed={on}
                                            onClick={() => toggleSlug(setDietary, d.value)}
                                            className="px-3 py-1.5 rounded-full text-sm font-medium border transition-colors"
                                            style={on ? CHIP_ON_DIETARY : CHIP_OFF}
                                        >
                                            {d.label}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    </section>

                    <section className="form-section">
                        <div className="form-section-head">
                            <h3>Ingredients</h3>
                            {/* The three presets assume one line; the phone layout
                                stacks Name over Qty+Unit, so the toggle has nothing
                                meaningful to cycle there. */}
                            {!isPhone && (
                                <button
                                    type="button"
                                    onClick={cycleLayout}
                                    className="column-layout-toggle"
                                    title="Change the column order of each ingredient row"
                                >
                                    ⇄ {ingredientLayout.map(f => FIELD_LABELS[f]).join(' · ')}
                                </button>
                            )}
                        </div>
                        <div ref={rowSort.listRef}>
                            {rows.map((row, index) => {
                                const dragging = rowSort.dragIndex === index
                                const grip = (
                                    <button
                                        type="button"
                                        {...rowSort.handleProps(index)}
                                        aria-label={row.type === 'section'
                                            ? `Drag to reorder section ${row.name || index + 1}`
                                            : `Drag to reorder ingredient ${index + 1}`}
                                        title="Drag to reorder"
                                        className="row-grip"
                                    >
                                        <DragHandleIcon />
                                    </button>
                                )
                                // Stage 21 — a section row: single name input
                                // reading as an authored sub-heading. Always
                                // removable (its ingredients just fall to the
                                // section above).
                                if (row.type === 'section') {
                                    return (
                                        <div key={index} data-sort-row className={`form-row ${dragging ? 'opacity-60' : ''}`}>
                                            {grip}
                                            <input
                                                className="section-name"
                                                placeholder='Section name (e.g. "For the sauce")'
                                                type="text"
                                                value={row.name}
                                                ref={el => { inputRefs.current[`${index}:section`] = el }}
                                                onChange={e => handleRowFieldChange(index, 'name', e.target.value)}
                                                onKeyDown={e => handleSectionKeyDown(index, e)}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => removeRow(index)}
                                                className="ingredient-remove"
                                                aria-label={`Remove section ${row.name || index + 1}`}
                                                title="Remove this section (its ingredients stay)"
                                            >
                                                ×
                                            </button>
                                        </div>
                                    )
                                }
                                return (
                                    <div key={index} data-sort-row className={`mb-3 ${dragging ? 'opacity-60' : ''}`}>
                                        <div className="form-row">
                                            {grip}
                                            {ingredientLayout.map(field => {
                                                if (field === 'unit') {
                                                    // One control at every width — the sheet replaced
                                                    // the old <UnitCombobox> on desktop too, so
                                                    // authoring a recipe is the same act on a phone
                                                    // and a laptop. Enter opens it, matching the
                                                    // combobox's old Enter-to-open-the-list.
                                                    return (
                                                        <button
                                                            key="unit"
                                                            type="button"
                                                            ref={el => { inputRefs.current[`${index}:unit`] = el }}
                                                            onClick={() => setUnitSheetRow(index)}
                                                            onKeyDown={e => handleUnitTriggerKeyDown(index, e)}
                                                            className={`unit-trigger${row.unit ? '' : ' is-empty'}`}
                                                            aria-haspopup="dialog"
                                                            aria-expanded={unitSheetRow === index}
                                                        >
                                                            <span className="unit-trigger-label">{row.unit || 'Unit'}</span>
                                                            <span aria-hidden="true">▾</span>
                                                        </button>
                                                    )
                                                }
                                                const isQty = field === 'quantity'
                                                return (
                                                    <input
                                                        key={field}
                                                        className={isQty ? 'ingredient-qty' : undefined}
                                                        // On a phone the long hint is what blew the
                                                        // row past the viewport: `min-width: auto`
                                                        // made its 199px min-content width beat the
                                                        // 120px flex basis. The fraction chips below
                                                        // teach the same thing by example.
                                                        placeholder={isQty ? (isPhone ? 'Qty' : 'Qty (e.g. 1 1/2)') : 'Name'}
                                                        type="text"
                                                        // decimal gives phones a number pad instead
                                                        // of QWERTY; fractions come from the chips,
                                                        // so nothing is lost. Desktop keeps text.
                                                        inputMode={isQty ? (isPhone ? 'decimal' : 'text') : undefined}
                                                        // Qty is "1 1/2"-style free text, never a
                                                        // sentence, so auto-capitalise/auto-correct
                                                        // only corrupt it. Names stay capitalisable.
                                                        autoCapitalize={isQty ? 'none' : undefined}
                                                        autoCorrect={isQty ? 'off' : undefined}
                                                        enterKeyHint="next"
                                                        onFocus={isQty && isPhone ? () => handleQtyFocus(index) : undefined}
                                                        onBlur={isQty && isPhone ? handleQtyBlur : undefined}
                                                        value={isQty ? row.quantity : row.name}
                                                        ref={el => { inputRefs.current[`${index}:${field}`] = el }}
                                                        onChange={e => handleRowFieldChange(index, field, e.target.value)}
                                                        onKeyDown={e => handleIngredientKeyDown(index, field, e)}
                                                    />
                                                )
                                            })}
                                            {ingredientCount > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeRow(index)}
                                                    className="ingredient-remove"
                                                    aria-label={`Remove ingredient ${index + 1}`}
                                                    title="Remove this ingredient"
                                                >
                                                    ×
                                                </button>
                                            )}
                                        </div>
                                        {/* Phone-only fraction chips: the Qty field runs a
                                            number pad here, so these are how "1 1/2" gets
                                            entered. parseQuantity already reads "1½". */}
                                        {isPhone && qtyFocusRow === index && (
                                            <div className="qty-fractions" role="group" aria-label="Insert a fraction">
                                                {FRACTION_GLYPHS.map(glyph => (
                                                    <button
                                                        key={glyph}
                                                        type="button"
                                                        // onMouseDown/onTouchStart preventDefault keeps
                                                        // focus in the Qty input so the keyboard and the
                                                        // chips both stay up across a tap.
                                                        onMouseDown={e => e.preventDefault()}
                                                        onClick={() => applyFraction(index, glyph)}
                                                        className="qty-fraction"
                                                        aria-label={`Add ${glyph}`}
                                                    >
                                                        {glyph}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                        <input
                                            placeholder="Notes (optional — e.g. or any neutral oil)"
                                            value={row.notes || ''}
                                            onChange={e => handleRowFieldChange(index, 'notes', e.target.value)}
                                            className="mt-1.5 w-full italic text-sm"
                                        />
                                    </div>
                                )
                            })}
                        </div>
                        <div className="ingredient-tools">
                            <button type="button" onClick={addIngredient} className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-md transition-colors">Add Ingredient</button>
                            <button type="button" onClick={addSection} className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-md transition-colors">Add Section</button>
                            <span className="ingredient-hint">Tip: press <kbd>Enter</kbd> on the last field to add a row, <kbd>Tab</kbd> to step across, or drag ⠿ to reorder.</span>
                        </div>
                    </section>

                    <section className="form-section">
                        <h3>Steps</h3>
                        {/* Dictation's screen-reader channel: when listening starts
                            and where the words landed, not every interim word
                            (the visible preview is aria-hidden). */}
                        <p className="sr-only" role="status">
                            {dictation.activeKey !== null ? `Listening for step ${dictation.activeKey + 1}.` : dictationStatus}
                        </p>
                        {steps.map((step, index) => (
                            <div key={index} className="form-group">
                                <div className="step-head">
                                    <label>Step {index + 1}</label>
                                    {/* Mic, then remove. Wrapped because .step-head
                                        spaces its children apart — a third child
                                        would float the mic mid-row. The mic skips
                                        the remove button's one-step rule: dictating
                                        the only step is the normal case. */}
                                    <div className="step-head-actions">
                                        {dictation.supported && (
                                            <button
                                                type="button"
                                                onClick={() => toggleDictation(index)}
                                                className={dictation.activeKey === index
                                                    ? 'step-dictate is-listening motion-safe:animate-pulse'
                                                    : 'step-dictate'}
                                                data-dictate-step={index}
                                                aria-pressed={dictation.activeKey === index}
                                                aria-label={`Dictate step ${index + 1}`}
                                                title={dictation.activeKey === index
                                                    ? 'Listening — tap to stop and keep what was heard'
                                                    : 'Dictate this step. Your browser’s speech service (Google’s in Chrome, Apple’s in Safari) turns what you say into text.'}
                                            >
                                                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                    <rect x="9" y="2" width="6" height="12" rx="3" />
                                                    <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
                                                    <path d="M12 18v4" />
                                                </svg>
                                            </button>
                                        )}
                                        {steps.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => removeStep(index)}
                                                className="ingredient-remove"
                                                aria-label={`Remove step ${index + 1}`}
                                                title="Remove this step"
                                            >
                                                ×
                                            </button>
                                        )}
                                    </div>
                                </div>
                                {dictation.activeKey === index && (
                                    <p className="step-dictation-preview" aria-hidden="true">
                                        Listening…{dictation.interim ? ` “${dictation.interim}”` : ''}
                                    </p>
                                )}
                                <textarea
                                    value={step.instruction}
                                    ref={el => { inputRefs.current[`step:${index}`] = el }}
                                    onChange={e => handleStepChange(index, e.target.value)}
                                    onKeyDown={e => handleStepKeyDown(index, e)}
                                />
                                <div className="mt-2 flex items-start gap-3">
                                    {step.photoPreview ? (
                                        <div className="relative">
                                            <img
                                                src={step.photoPreview}
                                                alt={`Step ${index + 1} preview`}
                                                className="w-24 h-24 object-cover rounded-md border border-gray-300"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => handleStepPhotoRemove(index)}
                                                aria-label={`Remove photo for step ${index + 1}`}
                                                className="absolute -top-2 -right-2 w-6 h-6 flex items-center justify-center rounded-full bg-gray-700 hover:bg-gray-900 text-white text-xs"
                                            >
                                                ×
                                            </button>
                                        </div>
                                    ) : (
                                        <label className="w-24 h-24 flex flex-col items-center justify-center text-xs text-gray-500 border border-dashed border-gray-300 rounded-md cursor-pointer hover:bg-gray-50">
                                            <span className="text-xl leading-none">+</span>
                                            <span className="mt-1">Add photo</span>
                                            <input
                                                type="file"
                                                accept="image/jpeg,image/png,image/webp"
                                                className="hidden"
                                                onChange={e => handleStepPhotoChange(index, e.target.files?.[0])}
                                            />
                                        </label>
                                    )}
                                    <p className="text-xs text-gray-500 italic mt-1">
                                        Optional. One photo per step, ≤ 5 MB. JPG, PNG, or WebP.
                                    </p>
                                </div>
                                <div className="mt-2 flex items-center gap-2 flex-wrap">
                                    {/* The clock paradigm from cooking mode, reused for
                                        authoring — drag a hand instead of typing. */}
                                    <button
                                        type="button"
                                        onClick={() => setDurationSheetStep(index)}
                                        className="step-duration-dial"
                                        aria-haspopup="dialog"
                                        aria-expanded={durationSheetStep === index}
                                        title="Set the timer on a clock dial"
                                    >
                                        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <circle cx="12" cy="13" r="8" />
                                            <path d="M12 9v4l2 2" />
                                            <path d="M9 2h6" />
                                        </svg>
                                        Dial
                                    </button>
                                    <input
                                        id={`step-duration-${index}`}
                                        type="text"
                                        // text, NOT numeric. A numeric pad has no ":" key, so
                                        // on a phone the placeholder was asking for a format
                                        // the keyboard could not produce. The digits and the
                                        // colon share one layer on both iOS and Gboard.
                                        inputMode="text"
                                        value={step.durationInput}
                                        onChange={e => handleStepDurationChange(index, e.target.value)}
                                        placeholder={isPhone ? '10 or 5:30' : 'e.g. 10, 5:30, or 2:00:00 (HH:MM:SS)'}
                                        className="w-32 px-2 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200"
                                    />
                                    {/* Echo what a bare number means, which is the one
                                        genuinely surprising part of the format. */}
                                    {previewDuration(step.durationInput) && previewDuration(step.durationInput) !== step.durationInput.trim() ? (
                                        <span className="text-xs text-gray-500 italic">= {previewDuration(step.durationInput)}</span>
                                    ) : (
                                        <span className="text-xs text-gray-500 italic">optional — offers a one-tap timer while cooking</span>
                                    )}
                                </div>
                            </div>
                        ))}
                        <div className="ingredient-tools">
                            <button type="button" onClick={addStep} className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-md transition-colors">Add Step</button>
                            <span className="ingredient-hint">Tip: <kbd>Ctrl</kbd>+<kbd>Enter</kbd> (<kbd>⌘</kbd>+<kbd>Enter</kbd> on Mac) adds the next step.</span>
                        </div>
                    </section>

                    <div className={offersDraft ? 'form-actions has-draft-action' : 'form-actions'}>
                        <button type="button" onClick={handleCancel} className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium rounded-md transition-colors">Cancel</button>
                        {/* Stage 23b — keep it as a draft: only its author can see
                            it, and it's finished later from the Drafts tab.
                            Needs something to keep: off on an untouched form. */}
                        {offersDraft && (
                            <button
                                type="button"
                                onClick={handleSaveDraft}
                                disabled={loading || !(isEditMode ? hasUnsavedChanges() : formIsDirty())}
                                title="Only you can see a draft. Finish it later from your profile."
                                className="px-4 py-2 bg-white border border-dashed border-gray-400 hover:bg-gray-50 text-gray-700 font-medium rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {savingAs === 'draft'
                                    ? 'Saving…'
                                    : (batchTotal > 0 && importQueue.length > 0 ? 'Draft & next' : 'Save draft')}
                            </button>
                        )}
                        <button type="submit" disabled={loading} className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                            {savingAs === 'publish' || (loading && !savingAs)
                                ? (isDraft ? 'Publishing...' : isEditMode ? 'Updating...' : 'Creating...')
                                : (batchTotal > 0 && importQueue.length > 0 ? 'Save & next' : 'Save Recipe')}
                        </button>
                    </div>
                </form>
            </div>
            {showImport && (
                <ImportRecipeModal onClose={() => setShowImport(false)} onApply={applyImport} onApplyBatch={startBatch} />
            )}
            {/* One sheet for the whole editor, keyed to the row that opened it —
                mounted outside the row map so it overlays the form rather than
                being clipped inside a row. */}
            {durationSheetStep !== null && steps[durationSheetStep] && (
                <StepDurationSheet
                    value={steps[durationSheetStep].durationInput || ''}
                    onCommit={v => handleDurationCommit(durationSheetStep, v)}
                    onClose={() => setDurationSheetStep(null)}
                    autoFocusType={!isPhone}
                />
            )}
            {unitSheetRow !== null && rows[unitSheetRow] && (
                <UnitPickerSheet
                    value={rows[unitSheetRow].unit || ''}
                    onSelect={unit => handleUnitSheetSelect(unitSheetRow, unit)}
                    onClose={() => closeUnitSheet(unitSheetRow)}
                    autoFocusFilter={!isPhone}
                />
            )}
        </div>
    )
}
