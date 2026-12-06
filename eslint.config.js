import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['**/dist/**', '**/node_modules/**', 'apps/playground/dist/**', '**/.venv/**', '**/__pycache__/**', '**/bin/**', '**/obj/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node, ...globals.es2021 },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-constant-condition': ['error', { checkLoops: false }],
    },
  },
  {
    // the FastAPI and Blazor examples load the IIFE bundle, which defines a global
    files: ['examples/**/static/**/*.js', 'examples/advancedsample/**/*.razor.js'],
    languageOptions: { globals: { SystemViz: 'readonly' } },
  },
  {
    // Blazor's collocated .razor.js modules see the Blazor global from blazor.web.js
    files: ['examples/advancedsample/**/*.razor.js'],
    languageOptions: { globals: { Blazor: 'readonly' } },
  },
];
