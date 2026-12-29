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
 * The emitter contract: consume a drained batch, exactly once. Hvigor treats
 * it as a batch flush; the CLI renders line by line. Neither knows about the
 * other, and neither is allowed to exit the process.
 */
export interface DiagnosticEmitter {
  emit(diagnostics: readonly unknown[]): void;
}
