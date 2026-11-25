/**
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

// With --cache-file, the module name update runs on both the cache-building pass and the
// cache-reading pass of the abc input; the cached program must keep the replaced ohmurls.
import * as staticImport from "@normalized:N&oldmod&&lib/sourcehar-file1&1.0.0";

export let test: string = "test";

function dynamicImport() {
    import("@normalized:N&oldmod&&lib/sourcehar-file1&1.0.0");
}

function foo() {
    print([staticImport, dynamicImport]);
}
