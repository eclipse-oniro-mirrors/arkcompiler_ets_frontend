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

#ifndef ETS2PANDA_TEST_GRAPH_CORPUS_CASES_H
#define ETS2PANDA_TEST_GRAPH_CORPUS_CASES_H

#include <array>
#include <cstddef>

namespace ark::es2panda::test::graph_corpus {

inline constexpr std::size_t NODE_COUNT = 4;

struct GraphCase {
    // One mask per file. Bit n denotes an edge to file n.
    std::array<unsigned, NODE_COUNT> imports;
    unsigned reached;
    // Incoming edges of reachable files only, in the same notation.
    std::array<unsigned, NODE_COUNT> importers;
};

extern const GraphCase ENTRY_WITHOUT_IMPORTS[512];
extern const GraphCase ENTRY_IMPORTS_3[512];
extern const GraphCase ENTRY_IMPORTS_2[512];
extern const GraphCase ENTRY_IMPORTS_2_3[512];
extern const GraphCase ENTRY_IMPORTS_1[512];
extern const GraphCase ENTRY_IMPORTS_1_3[512];
extern const GraphCase ENTRY_IMPORTS_1_2[512];
extern const GraphCase ENTRY_IMPORTS_1_2_3[512];

const GraphCase *CaseAt(std::size_t index);
std::size_t CaseCount();

}  // namespace ark::es2panda::test::graph_corpus

#endif  // ETS2PANDA_TEST_GRAPH_CORPUS_CASES_H
