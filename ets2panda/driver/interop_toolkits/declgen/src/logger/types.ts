/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * The logging facade. Pure text, four levels, no structured payloads.
 *
 * Division of labour (see README.md):
 * - This interface carries operational logging: progress, lifecycle,
 *   cache hits — messages a human reads while the tool works.
 * - Structured diagnostics (source positions, error codes, suggestions)
 *   belong to the diagnostic engine and are rendered by its emitters;
 *   they never travel through this interface.
 */

export interface ILogger {
  info(message: string): void;
  debug(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/**
 * Channel shape every backend implements. Category is routing metadata:
 * the hvigor binding ignores it, the log4js binding uses it for routing.
 * Declared here (not in router.ts) so backends can depend on it without a
 * circular import.
 */
export interface Backend {
  info(category: string, message: string): void;
  debug(category: string, message: string): void;
  warn(category: string, message: string): void;
  error(category: string, message: string): void;
  shutdown?(): Promise<void>;
  /**
   * Appends every event (debug and up) to one file per run. Backends
   * without files (the hvigor binding logs through hvigor) leave it out;
   * the facade reports that as `false`.
   */
  setRunLogFile?(file: string): boolean;
}
