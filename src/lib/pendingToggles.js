// Optimistic toggles (bookmark, like, follow) flip local state the moment
// they're tapped, before the server answers. The hooks that own that state
// (useFavorites, useLikes, useFollowing) also fetch the signed-in user's
// current set once, on sign-in. A tap that lands while that first fetch is
// still in flight used to be undone on screen: the fetch's answer was read
// before the tap's write, and the hook replaced its state with it. The write
// itself still went through, so the button showed the old state over a saved
// row, and tapping again tried to insert a duplicate.
//
// So each hook records the taps made during the first fetch, as the state
// each one left behind, and lays them over the fetch's answer. These are the
// pure halves of that: no React, no Supabase.

// Record a tap in a hook's pending map, which lives in `ref.current` while the
// first fetch is in flight and is null otherwise. Returns an undo for when the
// tap's write fails: it takes the record back out (restoring an earlier tap's
// record for the same key, if there was one), so the fetch's answer decides
// again. Deliberately not "record the old state": a tap on stale state can fail
// because the server already holds it (a like that was already there), and the
// answer is then the truth. The undo does nothing once the fetch has answered,
// after a newer tap on the same key, or once a later fetch has started.
export function recordPending(ref, key, value) {
    const pending = ref.current
    if (!pending) return () => {}
    const had = pending.has(key)
    const before = pending.get(key)
    pending.set(key, value)
    return () => {
        if (ref.current !== pending || pending.get(key) !== value) return
        if (had) pending.set(key, before)
        else pending.delete(key)
    }
}

// For a Set of ids (bookmarks, likes). `pending` maps an id to true when the
// last tap added it, false when the last tap removed it.
export function overlayPendingIds(fetchedIds, pending) {
    const next = new Set(fetchedIds)
    if (!pending) return next
    for (const [id, present] of pending) {
        if (present) next.add(id)
        else next.delete(id)
    }
    return next
}

// For a Map of entries (follows: authorId → { notify }). `pending` maps a key
// to the entry the last tap left behind, or null when the last tap removed it.
export function overlayPendingEntries(fetchedEntries, pending) {
    const next = new Map(fetchedEntries)
    if (!pending) return next
    for (const [key, entry] of pending) {
        if (entry === null) next.delete(key)
        else next.set(key, entry)
    }
    return next
}
