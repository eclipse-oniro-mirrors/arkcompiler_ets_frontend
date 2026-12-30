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

#include <gtest/gtest.h>

#include <util/commonUtil.h>

#include <set>
#include <string>
#include <string_view>

namespace panda::es2panda::util {

namespace {
// The pointed-to strings must outlive the returned set; call sites pass string literals, whose
// storage has static duration, so the views never dangle.
std::set<std::string_view> MakePkgNames(std::initializer_list<std::string_view> names)
{
    return std::set<std::string_view>(names.begin(), names.end());
}
}  // namespace

// ohmurl format: @normalized:{N|Y}&[module name]&[bundle name]&{<package name>}/{import_path}&[version]

// Hit case: the empty module name segment is replaced with the target module name.
TEST(UpdateModuleNameIfNeededTest, ReplaceModuleNameWhenPkgNameHit)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&&&lib/path&", "entry", pkgNames),
              "@normalized:N&entry&&lib/path&");
}

// Only the module name segment changes, all other segments keep byte-for-byte.
TEST(UpdateModuleNameIfNeededTest, ReplaceOnlyModuleNameSegment)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&oldmod&bundle&lib/path&1.0.0", "entry", pkgNames),
              "@normalized:N&entry&bundle&lib/path&1.0.0");
}

// Scoped package name (@ohos/lib) extraction and hit.
TEST(UpdateModuleNameIfNeededTest, ReplaceModuleNameForScopedPkg)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"@ohos/lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&oldmod&&@ohos/lib/path&", "entry", pkgNames),
              "@normalized:N&entry&&@ohos/lib/path&");
}

// Package name not in the update set, keep the original ohmurl.
TEST(UpdateModuleNameIfNeededTest, KeepOhmurlWhenPkgNameNotHit)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"other"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&oldmod&bundle&lib/path&1.0.0", "entry", pkgNames),
              "@normalized:N&oldmod&bundle&lib/path&1.0.0");
}

// SO ohmurl prefix @normalized:Y is out of scope: native modules do not involve ohmurl rewriting.
TEST(UpdateModuleNameIfNeededTest, KeepOhmurlForSoPrefix)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:Y&oldmod&bundle&lib/path&1.0.0", "entry", pkgNames),
              "@normalized:Y&oldmod&bundle&lib/path&1.0.0");
}

// Non-@normalized record names are untouched.
TEST(UpdateModuleNameIfNeededTest, KeepOhmurlForNonNormalizedRecord)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("&myapp/hap-file-exec&", "entry", pkgNames), "&myapp/hap-file-exec&");
}

// Incomplete segment layout, keep the original ohmurl.
TEST(UpdateModuleNameIfNeededTest, KeepOhmurlForIncompleteSegments)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&mod", "entry", pkgNames), "@normalized:N&mod");
}

// Idempotency, module name already equals the target.
TEST(UpdateModuleNameIfNeededTest, IdempotentWhenModuleAlreadyTarget)
{
    std::set<std::string_view> pkgNames = MakePkgNames({"lib"});
    EXPECT_EQ(UpdateModuleNameIfNeeded("@normalized:N&entry&&lib/path&", "entry", pkgNames),
              "@normalized:N&entry&&lib/path&");
}

}  // namespace panda::es2panda::util
