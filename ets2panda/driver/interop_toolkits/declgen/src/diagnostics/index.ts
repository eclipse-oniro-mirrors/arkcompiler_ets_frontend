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

/*
 * Public surface of the diagnostics module. Import from '.../diagnostics'
 * only; everything below this directory is an implementation detail.
 *
 * The pure core (model/registry/engine/policy/outcome/CLI emitter) has no
 * dependency on @interop-toolkits/common. The two heavy pieces — the error
 * bridge (fromError) and the hvigor sink — pull it in, so they are exposed
 * through lazy getters: importing this module stays cheap and the standalone
 * CLI never loads the common tree unless it actually bridges errors.
 *
 * See DIAGNOSTICS_DESIGN.md (package root) for the full design.
 */

export type {
  Diagnostic,
  DiagnosticClass,
  DiagnosticRange,
  DiagnosticRelatedInformation,
  DiagnosticSeverity,
  EffectiveDiagnostic,
} from './diagnostic';

export {
  GRAVEYARD,
  UnknownSpecError,
  categories,
  classOf,
  def,
  entries,
  entryByCode,
  entryByName,
  parseSpec,
} from './codes';
export type { CodeEntry, GraveyardEntry, ParsedSpec } from './codes';

export { DiagnosticEngine } from './engine';
export type { DiagnosticCheckpoint } from './engine';

export { SeverityPolicy } from './policy';
export type { DiagnosticLevel, SeverityRule } from './policy';

export { deriveOutcome } from './outcome';
export type { Outcome } from './outcome';

export type { DiagnosticEmitter } from './emitters/emitter';
export { createCliEmitter } from './emitters/cli';

// Heavy (→ @interop-toolkits/common): lazy getters keep the module light.
import type * as fromErrorModule from './fromError';
import type * as hvigorModule from './emitters/hvigor';

let fromErrorCache: typeof fromErrorModule | undefined;
let hvigorCache: typeof hvigorModule | undefined;

export const fromError: typeof fromErrorModule = new Proxy({} as typeof fromErrorModule, {
  get(_target, property, receiver): unknown {
    // Intentional lazy require: keeps the common tree out of the import graph.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    fromErrorCache ??= require('./fromError') as typeof fromErrorModule;
    return Reflect.get(fromErrorCache, property, receiver);
  },
});

export const hvigor: typeof hvigorModule = new Proxy({} as typeof hvigorModule, {
  get(_target, property, receiver): unknown {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    hvigorCache ??= require('./emitters/hvigor') as typeof hvigorModule;
    return Reflect.get(hvigorCache, property, receiver);
  },
});
