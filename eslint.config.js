import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

/**
 * Flat config. `client.js` is a classic script loaded by the module loader in
 * the browser; `index.js` is the Host half (Node ESM); the tests run in Node.
 * Prettier owns formatting, so `eslint-config-prettier` comes last.
 */
export default [
  { ignores: ['node_modules/**', '.cache/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['client.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser },
    },
  },
  {
    files: ['index.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    files: ['test/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      'no-console': 'off',
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': 'error',
      'object-shorthand': 'warn',
      'prefer-template': 'warn',
      curly: ['error', 'multi-line'],
    },
  },
  prettier,
]
