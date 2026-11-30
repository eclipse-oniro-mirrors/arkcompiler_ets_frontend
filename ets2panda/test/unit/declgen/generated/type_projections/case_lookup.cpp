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

namespace ark::es2panda::test::type_corpus {

namespace {

struct CaseGroup {
    const TypeProjection *cases;
    std::size_t size;
};

constexpr std::array CASE_GROUPS {
    CaseGroup {SINGLE_WRAPPER, std::size(SINGLE_WRAPPER)},
    CaseGroup {TWO_NESTED_WRAPPERS, std::size(TWO_NESTED_WRAPPERS)},
    CaseGroup {ARRAY_ELEMENT_DEPTH_THREE, std::size(ARRAY_ELEMENT_DEPTH_THREE)},
    CaseGroup {SET_ELEMENT_DEPTH_THREE, std::size(SET_ELEMENT_DEPTH_THREE)},
    CaseGroup {PROMISE_RESULT_DEPTH_THREE, std::size(PROMISE_RESULT_DEPTH_THREE)},
    CaseGroup {BOX_ARGUMENT_DEPTH_THREE, std::size(BOX_ARGUMENT_DEPTH_THREE)},
    CaseGroup {MAP_VALUE_DEPTH_THREE, std::size(MAP_VALUE_DEPTH_THREE)},
    CaseGroup {MAP_KEY_DEPTH_THREE, std::size(MAP_KEY_DEPTH_THREE)},
    CaseGroup {PAIR_SECOND_DEPTH_THREE, std::size(PAIR_SECOND_DEPTH_THREE)},
    CaseGroup {PAIR_FIRST_DEPTH_THREE, std::size(PAIR_FIRST_DEPTH_THREE)},
};

}  // namespace

const TypeProjection *CaseAt(std::size_t index)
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

}  // namespace ark::es2panda::test::type_corpus
