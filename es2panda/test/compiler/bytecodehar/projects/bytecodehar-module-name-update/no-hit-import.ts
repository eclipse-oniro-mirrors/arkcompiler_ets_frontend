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

// No-effect: package names are not in deduplicateHarList, all ohmurls keep the original values.
import * as a from "@normalized:N&&&lib2/importfile3&";
import * as b from "@normalized:N&keepmod&bundle&lib2/importfile3&";
// No-effect: the abc package itself is the deduplicatedHarInfo key but not in deduplicateHarList.
import * as c from "@normalized:N&&&@ohos/lib2/importfile4&";

function foo() {
    print([a, b, c]);
}
