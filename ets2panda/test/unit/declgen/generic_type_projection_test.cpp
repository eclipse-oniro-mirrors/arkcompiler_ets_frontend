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

#include "declgen_project_fixture.h"
#include "generated/type_projections/cases.h"

#include <sstream>
#include <unordered_map>

namespace ark::es2panda::test {
namespace {

constexpr size_t BATCH_SIZE = 128;

class DeclgenTypeCorpusTest : public DeclgenProjectTest, public testing::WithParamInterface<size_t> {};

TEST_P(DeclgenTypeCorpusTest, ProjectsEachTypeArgumentInItsOriginalPosition)
{
    // Compile batches in separate contexts to bound checker memory. Keep the field identifier
    // in the comparison so that skipped, duplicated, and reordered type arguments are visible.
    const auto first = GetParam();
    const auto last = std::min(type_corpus::CaseCount(), first + BATCH_SIZE);
    std::string source = R"(
        export class Payload {}
        export enum Level { Low, High }
        export class ProjectionBox<T> {}
        export class Pair<L, R> {}
        export interface Contract {
    )";
    std::unordered_map<std::string, std::string> expected;
    for (size_t i = first; i < last; ++i) {
        const std::string field = "field" + std::to_string(i);
        const auto *projection = type_corpus::CaseAt(i);
        ASSERT_NE(projection, nullptr) << "Missing corpus case at index " << i;
        source += field + ": " + projection->source + ";\n";
        expected.emplace(field, projection->expected);
    }
    source += "}\n";
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", source));
    const auto output = Output("Api.ats", "projection");
    ASSERT_NO_FATAL_FAILURE(Parse({output.source}));
    Create({output});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    std::istringstream declarations(Read(output.declaration));
    std::string line;
    while (std::getline(declarations, line) && line != "export declare interface Contract {") {
    }
    ASSERT_TRUE(declarations) << "Contract declaration missing";
    while (std::getline(declarations, line) && line != "}") {
        const auto start = line.find_first_not_of(' ');
        ASSERT_NE(start, std::string::npos);
        const auto separator = line.find(": ", start);
        ASSERT_NE(separator, std::string::npos) << line;
        ASSERT_EQ(line.back(), ';') << line;
        const auto field = line.substr(start, separator - start);
        const auto it = expected.find(field);
        ASSERT_NE(it, expected.end()) << line;
        EXPECT_EQ(line.substr(separator + 2, line.size() - separator - 3), it->second) << field;
        expected.erase(it);
    }
    EXPECT_EQ(line, "}");
    EXPECT_TRUE(expected.empty()) << testing::PrintToString(expected);
}

INSTANTIATE_TEST_SUITE_P(NestedTypeArguments, DeclgenTypeCorpusTest,
                         testing::Range(size_t {0}, type_corpus::CaseCount(), BATCH_SIZE));

}  // namespace
}  // namespace ark::es2panda::test
