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

#ifndef ETS2PANDA_TEST_TYPE_CORPUS_CASES_H
#define ETS2PANDA_TEST_TYPE_CORPUS_CASES_H

#include <cstddef>

namespace ark::es2panda::test::type_corpus {

struct TypeProjection {
    const char *source;
    const char *expected;
};

extern const TypeProjection SINGLE_WRAPPER[86];
extern const TypeProjection TWO_NESTED_WRAPPERS[688];
extern const TypeProjection ARRAY_ELEMENT_DEPTH_THREE[688];
extern const TypeProjection SET_ELEMENT_DEPTH_THREE[688];
extern const TypeProjection PROMISE_RESULT_DEPTH_THREE[688];
extern const TypeProjection BOX_ARGUMENT_DEPTH_THREE[688];
extern const TypeProjection MAP_VALUE_DEPTH_THREE[688];
extern const TypeProjection MAP_KEY_DEPTH_THREE[688];
extern const TypeProjection PAIR_SECOND_DEPTH_THREE[688];
extern const TypeProjection PAIR_FIRST_DEPTH_THREE[688];

const TypeProjection *CaseAt(std::size_t index);
std::size_t CaseCount();

}  // namespace ark::es2panda::test::type_corpus

#endif  // ETS2PANDA_TEST_TYPE_CORPUS_CASES_H
