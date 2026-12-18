# Testing impure functions — stubbing ambient globals with Vitest

*Taught: 2026-08-05 · Source: coverage-gap survey after the shopping-list share work; exercise `src/lib/authRedirect.test.js` · Patterns: test doubles (stub vs. mock) · setup/teardown symmetry · Sequel to [testing-pure-functions.md](./testing-pure-functions.md)*

## The problem

The pure-function lesson ended on a deliberate line: *"The moment a function reads the clock or the network, you owe a mock; these don't, so you don't."* This lesson is what you owe. Of the `src/lib/` files still without specs, the cleanest — [`authRedirect.js`](../../src/lib/authRedirect.js) — is **not** pure: it reads two inputs the caller never passes. Testing it is the same branches → representatives → boundaries method, plus one new move up front: **put the ambient inputs under your control.**

## How it works — the two ambient inputs, and why they need stubbing

[`getAuthRedirectURL(path)`](../../src/lib/authRedirect.js:18) is three lines, but two of them read **ambient state**:

- [authRedirect.js:19](../../src/lib/authRedirect.js) — `import.meta.env.VITE_SITE_URL || window.location.origin`. The base is a build-time env var, falling back to the browser's origin.
- [authRedirect.js:20](../../src/lib/authRedirect.js) — `path ?? window.location.pathname`. The path defaults to the current URL.

Neither is an argument, so a test can't set them by calling differently. And this project's Vitest runs in a **bare Node environment — there is no jsdom** (check `package.json`: no `jsdom`, and every existing spec is pure). So `window` is simply `undefined` at test time, and `VITE_SITE_URL` is unset. If you call the function as-is, it throws on `window.location`.

The fix is a **seam**: replace the ambient value with a test-controlled one for the duration of the test. Vitest gives you two purpose-built stubbers:

- `vi.stubEnv('VITE_SITE_URL', 'https://kitchi.app')` — overrides one key on `import.meta.env`.
- `vi.stubGlobal('window', { location: { origin, pathname } })` — defines a global `window` shaped just enough for the code under test. You only stub the surface the function touches (`.location.origin` / `.location.pathname`), not a whole browser.

Then the crucial half people forget: **undo the stubs after every test**, or test #1's `window` leaks into test #2 and you get spooky order-dependent passes. `afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })` restores the world. See the provided `stubEnv()` helper + `afterEach` at the top of [`authRedirect.test.js`](../../src/lib/authRedirect.test.js) — that scaffolding is done for you; the assertions are the exercise.

## Dependencies, and what each is doing for you

- **Vitest `vi.stubEnv` / `vi.stubGlobal`** — install a temporary override on `import.meta.env` / `globalThis`, and `vi.unstubAll*` snap them back. *Without them:* you'd save the original (`const real = globalThis.window`), reassign it, and restore in a `try/finally` by hand in every test — easy to forget the restore, and forgetting is exactly what makes one test poison the next.
- **The absence of jsdom** (a non-dependency, on purpose) — jsdom would give you a real `window`, but it's a heavy dep and every current spec is happy without it. Stubbing the 2-field slice the function actually reads keeps the suite in fast bare-Node. *Without that choice:* add `jsdom` + `environment: 'jsdom'` and you're booting a fake DOM for a function that needs two strings.

## Pattern: Test doubles — stub vs. mock

**Also known as:** test doubles (Gerard Meszaros, *xUnit Test Patterns*); "seams" (Michael Feathers). A **stub** feeds canned input *into* the code; a **mock** also asserts the code *called out* a certain way. `authRedirect` only reads ambient values, so you want **stubs**, not mocks.
**Problem it solves:** the code under test depends on state it doesn't receive as arguments (env, globals, clock, network), so you can't vary that state to exercise its branches.
**The recipe:**
1. Identify each ambient input the function reads (not its parameters — its *free variables*).
2. Before the call, install a controlled value at that seam (stub the global / env / clock).
3. Call the function and assert on its return (a stub) — or, if the behaviour *is* the outbound call, assert the call happened (a mock).
4. After the call, restore the real world so tests stay independent.
**Here:** [authRedirect.test.js `stubEnv()`](../../src/lib/authRedirect.test.js) installs `VITE_SITE_URL` + `window.location` (step 2); each `it` asserts the returned URL (step 3, pure stub — no mock needed); `afterEach` unstubs (step 4).
**Reach for it again when:** a function reads `window`, `document`, `navigator`, `import.meta.env`, `process.env`, `Date.now()`, `Math.random`, or a module singleton. (`copyText.js` — `navigator.clipboard` + `document.execCommand` — is the next one up, and there you'll want a real **mock** to assert *which* clipboard path ran.) **Not when:** you can refactor the ambient read into a parameter instead — a passed-in value needs no stub at all, and that's usually the better design.

## Pattern: Setup/teardown symmetry

**Also known as:** the "balanced" fixture; resource acquisition-is-initialization applied to tests.
**Problem it solves:** shared/global state mutated by one test bleeds into the next, producing order-dependent, flaky results that pass alone and fail in the suite.
**The recipe:**
1. For every piece of global state a test mutates, register its restore in the *same scope* (`afterEach` for per-test, `afterAll` for per-file).
2. Prefer framework "unstub everything" helpers over hand-tracking each override.
3. Never rely on the next test to reset for you.
**Here:** the single `afterEach` in [`authRedirect.test.js`](../../src/lib/authRedirect.test.js) unstubs both env and globals, so the empty-`VITE_SITE_URL` fallback test can't be secretly rescued by a previous test's stub.
**Reach for it again when:** any test touches globals, env, timers (`vi.useFakeTimers`/`useRealTimers`), or the DOM. **Not when:** the test is pure (nothing to restore) — don't add ceremony a pure function doesn't need.

## The exercise

[`src/lib/authRedirect.test.js`](../../src/lib/authRedirect.test.js) is scaffolded: the `stubEnv()` helper and `afterEach` are written, one **worked example** shows the shape (`stubEnv → call → assert`), and five cases are `it.todo(...)` for you to complete (plus a stretch). Convert each `it.todo('x')` to `it('x', () => { ... })`, choose the stub inputs, **predict the output by reading [authRedirect.js:18-22](../../src/lib/authRedirect.js) first**, then assert. Verify with:

```bash
npx vitest run src/lib/authRedirect.test.js
```

`it.todo` shows as *todo* (not fake-green), so the runner tells you how many are left. When all convert to green, `npm test` should still pass the whole suite. Then ping me to review.

### Exercise review (2026-12-18)

All nine cases are green and the full suite still passes. Four of the five drafts were green before review, but three of those four passed without testing the branch their name promised. The stub never varied the input that branch reads:

| Draft | What it actually did | Fix |
|---|---|---|
| falls back to `window.location.origin` | stubbed `siteUrl`, so the `\|\|` never reached `origin` | stub only `origin` (a Preview URL) and assert it comes back |
| defaults the path to `pathname` | called `getAuthRedirectURL('')`, and `''` is not nullish, so `??` never fell back | call with **no argument** and stub a non-root `pathname` (`/recipe/42`) |
| explicit path overrides `pathname` | left `pathname` at its default `/`, so "override" was indistinguishable from "default" | stub `pathname: '/recipe/42'`, pass `/auth/update-password`, assert the argument wins |
| strips a trailing slash on the base | put the extra slash on the **path** (`//recipe/5`); the code only trims the **base** | stub `siteUrl: 'https://kitchi.app/'` with `/recipe/5` (that was the one red test, and it was right to be red) |

The proof: against a broken copy of `authRedirect.js` where `path ?? window.location.pathname` became `path || ...`, or ignored `pathname` entirely, the original drafts stayed 4/4 green. The finished file fails on each of those, and on dropping the slash trim, the leading-slash fix, or swapping the base precedence. That is the general lesson, and it is the idea behind **mutation testing**: *a passing test is only evidence if it would fail when the branch it names is broken.* So before trusting green, ask "which input did my stub change, and does the branch I named read that input?"

Two cases were added beyond the brief. The **stretch**: `VITE_SITE_URL` beats a different `origin`, which is the Preview-deploy case the module exists for. The **`''` boundary**: the empty-string path is treated as explicit, which pins `??` vs `||`, the exact confusion in the second draft. `//recipe/5` → `…//recipe/5` is real behaviour but not a real input (a pathname never starts with `//`), so it is left unpinned.

## Do it yourself next time — for an *impure* function

1. **Read the source and list its FREE variables** — the values it reads that aren't parameters (`window`, `import.meta.env`, `Date.now`, a singleton). Each is a seam you must control.
2. **Decide stub vs. mock per seam:** are you feeding input (stub) or verifying an outbound call (mock)?
3. **Write the setup helper once** — install the controlled values; keep the shape minimal (only the fields the code reads).
4. **Register the teardown in the same scope** (`afterEach` + `vi.unstubAll*`) before you write assertions.
5. **Now run the pure-function loop** ([testing-pure-functions.md](./testing-pure-functions.md)): branches → representatives → boundaries → Arrange-Act-Assert.
6. **Run the file, reconcile red → green, then `npm test`.**

## Further reading
- [Vitest — `vi` utilities](https://vitest.dev/api/vi.html): `stubEnv`, `stubGlobal`, `unstubAllEnvs`, `unstubAllGlobals`, `fn`, `spyOn`
- Martin Fowler, [*Mocks Aren't Stubs*](https://martinfowler.com/articles/mocksArentStubs.html) — the stub/mock distinction, precisely
- Michael Feathers, *Working Effectively with Legacy Code* — **seams** (the general idea of a place to substitute behaviour without editing the code under test)
