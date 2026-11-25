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

// This abc input has no deduplicatedHarInfo entry ("noentry" package): the module name segment keeps
// the original value, while the version segment is still aligned by the pkgContextInfo update.
import * as a from "@normalized:N&keepmod&&lib/importfile1&1.0.0";
import * as b from "@normalized:N&&bundle&lib/importfile1&";
import * as c from "@normalized:N&&&@ohos/lib/importfile2&";

function foo() {
    print([a, b, c]);
}
