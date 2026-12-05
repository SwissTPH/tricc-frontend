// One flat config for the whole workspace (fix/20261204-eslint.md). ESLint finds it from any
// package folder, so each package's `eslint .` uses it. No stylistic rules: Prettier formats.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'packages/core/src/lang/generated/**',
      'packages/core/src/**/__fixtures__/**/*.cjs',
      'docs/.vitepress/cache/**',
      'docs/.vitepress/dist/**',
      'playwright-report/**',
      'test-results/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // A leading underscore marks a value dropped on purpose (`const { a: _a, ...rest } = x`).
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    files: ['packages/editor/**/*.{ts,tsx}', 'apps/local/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat['recommended-latest'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['packages/editor/**/*.{ts,tsx}', 'apps/local/**/*.{ts,tsx}'],
    rules: { 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    files: [
      'scripts/**',
      '.github/scripts/**',
      '**/*.config.{ts,js,mjs}',
      'apps/local/bin/**',
      'e2e/**',
    ],
    languageOptions: { globals: globals.node },
  },
)
