import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', '.wyze-tokens/**', '**/._*'] },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    rules: {
      /** Unused values are usually a leftover or a bug, but _-prefixed args are deliberate. */
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      /** Upstream JSON is untyped, so casts through unknown are normal here; require intent. */
      '@typescript-eslint/no-explicit-any': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': 'off',
    },
  },

  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  {
    files: ['server/**/*.ts', 'scripts/*.mjs', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },

  /** Runs inside the Scriptable iOS app, whose API is these globals. */
  {
    files: ['public/scriptable/**/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          'Color',
          'config',
          'DateFormatter',
          'FileManager',
          'Font',
          'ListWidget',
          'Request',
          'Script',
          'SFSymbol',
          'Size',
        ].map((name) => [name, 'readonly'])
      ),
    },
  },

  /** Last, so formatting-related rules cannot fight Prettier. */
  prettier
)
