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

#include "cases.h"

#include <array>
#include <iterator>

namespace ark::es2panda::test::graph_corpus {

namespace {

struct CaseGroup {
    const GraphCase *cases;
    std::size_t size;
};

constexpr std::array CASE_GROUPS {
    CaseGroup {ENTRY_WITHOUT_IMPORTS, std::size(ENTRY_WITHOUT_IMPORTS)},
    CaseGroup {ENTRY_IMPORTS_3, std::size(ENTRY_IMPORTS_3)},
    CaseGroup {ENTRY_IMPORTS_2, std::size(ENTRY_IMPORTS_2)},
    CaseGroup {ENTRY_IMPORTS_2_3, std::size(ENTRY_IMPORTS_2_3)},
    CaseGroup {ENTRY_IMPORTS_1, std::size(ENTRY_IMPORTS_1)},
    CaseGroup {ENTRY_IMPORTS_1_3, std::size(ENTRY_IMPORTS_1_3)},
    CaseGroup {ENTRY_IMPORTS_1_2, std::size(ENTRY_IMPORTS_1_2)},
    CaseGroup {ENTRY_IMPORTS_1_2_3, std::size(ENTRY_IMPORTS_1_2_3)},
};

}  // namespace

const GraphCase *CaseAt(std::size_t index)
{
    for (const auto &group : CASE_GROUPS) {
        if (index < group.size) {
            return &group.cases[index];
        }
        index -= group.size;
    }
    return nullptr;
}

std::size_t CaseCount()
{
    std::size_t total = 0;
    for (const auto &group : CASE_GROUPS) {
        total += group.size;
    }
    return total;
}

}  // namespace ark::es2panda::test::graph_corpus
