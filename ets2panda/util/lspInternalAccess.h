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

#ifndef ES2PANDA_UTIL_LSP_INTERNAL_ACCESS_H
#define ES2PANDA_UTIL_LSP_INTERNAL_ACCESS_H

#include "util/importPathManager.h"
#include "util/options.h"

#include <functional>
#include <string_view>
#include <vector>

namespace ark::es2panda::util {

// Internal friend accessor kept in util/ (rather than adding public methods on Options, which would expose
// LSP-only state mutation through gen_yamls into public C-API headers). Switch is LSP-only and non-thread-safe.
class OptionsArkTsConfigAccess {
public:
    static const ArkTsConfig *Current(const Options &options)
    {
        return options.ActiveArkTsConfigPtr();
    }

    static bool Switch(Options &options, std::string_view configPath)
    {
        return options.SwitchArkTsConfig(configPath);
    }
};

class ImportPathManagerLspAccess {
public:
    static std::vector<parser::Program *> EvictResolvedPrograms(
        ImportPathManager &ipm, const std::function<bool(const parser::Program *)> &shouldEvict)
    {
        return ipm.EvictResolvedPrograms(shouldEvict);
    }
};

}  // namespace ark::es2panda::util

#endif  // ES2PANDA_UTIL_LSP_INTERNAL_ACCESS_H
