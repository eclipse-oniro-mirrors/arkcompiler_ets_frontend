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

// Hit: package name in deduplicateHarList, empty module name is replaced with the target module name.
import * as a from "@normalized:N&&&lib/importfile1&";
import * as b from "@normalized:N&&bundle&lib/importfile1&";
// Hit: existing module name and version segments are replaced, other segments kept.
import * as c from "@normalized:N&oldmod&bundle&lib/importfile1&1.0.0";
// Hit: scoped package name.
import * as d from "@normalized:N&module&&@ohos/lib/importfile2&1.0.0";
import * as e from "@normalized:N&&&@ohos/lib/importfile2&";

// No-effect since package name is not in deduplicateHarList.
import * as f from "@normalized:N&&&lib2/importfile3&";
import * as g from "@normalized:N&&&@ohos/lib2/importfile4&";

function foo() {
    print([a, b, c, d, e, f, g]);
}
