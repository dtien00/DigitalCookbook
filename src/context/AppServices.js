import { createContext, useContext } from 'react'

// App-wide services for the pages that read them here rather than through
// props: the recipe page (RecipeDetailRoute and RecipeDetail) and the edit
// page. App builds the value and provides it around its <Routes>.
//
// Why: RecipeDetailRoute used to take some 27 of these as props and pass each
// one on to RecipeDetail by name. A service App added but the route didn't
// pass on arrived as undefined, with no error anywhere, and two shipped bugs
// were exactly that: the admin panel's `mfa`, then the timer button's
// `onOpenTimerSheet`. Read from here, a service goes straight from App to the
// component that uses it, with no list in between to fall out of. The tools
// that depend on them are pinned by e2e/recipe-tools.spec.js.
//
// The value is rebuilt on every App render, deliberately not memoized: the
// props it replaces were rebuilt the same way, so consumers re-render exactly
// when they did before. Memoizing would first need every function in it to be
// stable, and buys nothing while App re-renders these pages anyway.
const AppServicesContext = createContext(null)

export const AppServicesProvider = AppServicesContext.Provider

export function useAppServices() {
    const services = useContext(AppServicesContext)
    if (!services) throw new Error('useAppServices() must be called inside <AppServicesProvider>')
    return services
}
