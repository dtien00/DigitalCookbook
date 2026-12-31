// Suspense fallback for lazy routes — mirrors the RecipeDetailRoute
// loading treatment so a chunk fetch reads as a normal page load.
export default function RouteLoading() {
    return (
        <div className="paper-grain min-h-screen flex items-center justify-center">
            <p className="font-display italic text-rose" role="status">Loading…</p>
        </div>
    )
}
