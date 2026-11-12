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

module.exports = {
  testEnvironment: 'node',
  verbose: true,
  clearMocks: true,
  collectCoverage: false,
  coverageDirectory: '<rootDir>/lib/coverage',
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.test.json',
      },
    ],
  },
  coveragePathIgnorePatterns: ['<rootDir>/test/'],
  // Legacy source tests use the same engine and contracts as production. The
  // compiled dist files instead resolve these relative imports to lib/.
  moduleNameMapper: {
    '^(?:\\.\\./)+lib/engines/(.*)$': '<rootDir>/src/engines/$1',
    '^(?:\\.\\./)+lib/diagnostics/(.*)$': '<rootDir>/src/diagnostics/$1',
    '^(?:\\.\\./)+lib/logger$': '<rootDir>/src/logger',
  },
  testMatch: ['<rootDir>/test/**/*.test.ts'],
};
