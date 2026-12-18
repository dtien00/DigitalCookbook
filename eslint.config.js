// ESLint 10 flat config. It replaces .eslintrc.cjs, since ESLint 10 removed
// the eslintrc system, and keeps the same rules: eslint:recommended
// everywhere, plus React's recommended rules for the automatic JSX runtime,
// the two classic hooks rules and react-refresh's export check on the app's
// own code in src/. prop-types is off because this project doesn't use
// runtime PropTypes.
import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

// The React rules stop at src/: e2e/ (Playwright) and the config files are
// plain modules, and Playwright's fixture callback is named `use`, which
// react-hooks v7 reads as React 19's use() hook.
const app = ['src/**/*.{js,jsx}']

export default [
    { ignores: ['dist', 'dist-e2e', 'coverage', 'playwright-report', 'test-results'] },
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, ...globals.node },
        },
        rules: {
            // Honor the conventional underscore-prefix for deliberately-unused bindings.
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
        },
    },
    { files: app, ...react.configs.flat.recommended },
    { files: app, ...react.configs.flat['jsx-runtime'] },
    {
        files: app,
        settings: { react: { version: '18.2' } },
        plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
        rules: {
            // The two rules plugin:react-hooks/recommended meant before v7. v7's
            // preset adds the React Compiler rules (purity, refs,
            // set-state-in-effect, …) as errors; they stay off until the
            // React 19 upgrade, where they belong.
            'react-hooks/rules-of-hooks': 'error',
            // A (non-blocking) warning, not an error: this codebase
            // deliberately controls effect dependencies (documented
            // stale-closure discipline in refs/TECHNICAL_CONCEPTS.md §5) and
            // carries inline disable directives at the intentional sites. CI
            // gates on errors, so these surface as advisory debt without
            // blocking the build.
            'react-hooks/exhaustive-deps': 'warn',
            'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
            'react/prop-types': 'off',
            // Cosmetic only — the UI copy intentionally contains apostrophes/quotes.
            'react/no-unescaped-entities': 'off',
        },
    },
]
