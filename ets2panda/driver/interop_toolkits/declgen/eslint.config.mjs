/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

const boundary = (pattern, message) => ({
  selector: `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=/${pattern.replaceAll('/', '\\x2f')}/]`,
  message,
});
const cacheBoundary = boundary('/infrastructure/cache(/|$)', 'Use the cache-management ability for cache access.');
const businessBoundaries = [
  boundary('(^|/)(entrypoints|composition|modules)(/|$)', 'Keep CLI and composition outside abilities and workflows.'),
  boundary('(^|/)abilities/[^/]+/', 'Import the public ability entry point.'),
];

export default tseslint.config(
  {
    ignores: [
      'coverage/**',
      'lib/**',
      'dist/**',
      'node_modules/**',
      'test/spec/framework/dist/**',
      'test/dynamic/cookbook_tests/**',
    ],
  },
  {
    // Spec fixture/sample files are generator inputs (test data); they
    // intentionally contain constructs the linter forbids (namespaces,
    // `let` without reassignment, ...).
    ignores: ['test/spec/sections/**'],
  },
  {
    files: ['src/**/*.ts', 'legacy/**/*.ts', 'test/**/*.ts'],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      'max-depth': ['error', 5],
      'max-lines-per-function': [
        'error',
        {
          max: 50,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          fixStyle: 'inline-type-imports',
          prefer: 'type-imports',
        },
      ],
      // The pipeline's type-state uses `{}` to represent an empty set of
      // available named properties, rather than an arbitrary object value.
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    files: ['src/abilities/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...businessBoundaries,
        boundary('(^|/)workflows(/|$)', 'Abilities must not depend on workflows.'),
      ],
    },
  },
  {
    files: ['src/entrypoints/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', cacheBoundary],
    },
  },
  {
    files: ['src/workflows/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...businessBoundaries,
        cacheBoundary,
        boundary('^(node:)?fs(/|$)|/engines/', 'Use abilities for file operations and engine execution.'),
      ],
    },
  },
);
