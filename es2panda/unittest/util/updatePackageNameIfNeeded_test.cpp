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

namespace panda::es2panda::util {

// ohmurl format: @normalized:{N|Y}&[module name]&[bundle name]&{<package name>}/{import_path}&[version]

// Hit case: the package name prefix of the normalized import segment is renamed.
TEST(UpdatePackageNameIfNeededTest, ReplacePkgNameWhenHit)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:N&&&lib/path&", "lib:newlib"),
              "@normalized:N&&&newlib/path&");
}

// The module name segment that starts with the package name must not be touched: the old
// first-'&'+packageName search corrupted it when both were present.
TEST(UpdatePackageNameIfNeededTest, KeepModuleNameSegmentWhenItStartsWithPkgName)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:N&lib&bundle&lib/path&", "lib:newlib"),
              "@normalized:N&lib&bundle&newlib/path&");
}

// The bundle name segment that starts with the package name must not be touched either.
TEST(UpdatePackageNameIfNeededTest, KeepBundleNameSegmentWhenItStartsWithPkgName)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:N&mod&lib&lib/path&", "lib:newlib"),
              "@normalized:N&mod&lib&newlib/path&");
}

// Scoped package names keep their scope prefix.
TEST(UpdatePackageNameIfNeededTest, ReplaceScopedPkgName)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:N&&&@ohos/lib/path&", "@ohos/lib:@o/lib"),
              "@normalized:N&&&@o/lib/path&");
}

// Package not matched: keep the ohmurl byte-for-byte.
TEST(UpdatePackageNameIfNeededTest, KeepOhmurlWhenPkgNameNotHit)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:N&&&lib2/path&", "lib:newlib"),
              "@normalized:N&&&lib2/path&");
}

// SO ohmurls are out of scope.
TEST(UpdatePackageNameIfNeededTest, KeepOhmurlForSoPrefix)
{
    EXPECT_EQ(UpdatePackageNameIfNeeded("@normalized:Y&&&lib/path&", "lib:newlib"),
              "@normalized:Y&&&lib/path&");
}

}  // namespace panda::es2panda::util
