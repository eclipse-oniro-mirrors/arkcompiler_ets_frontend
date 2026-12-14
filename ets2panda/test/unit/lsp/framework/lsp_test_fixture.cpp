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

#include "lsp_test_fixture.h"

#include <utility>
#include "lsp_assertions.h"
#include "marker_parser.h"
#include "test_project.h"

namespace ark::es2panda::lsp::test {
void LspTestFixture::VerifyDefinition(std::string_view input, const std::string &use, const std::string &declaration,
                                      std::string_view identifier)
{
    auto source = MarkerParser::Parse(input);
    ASSERT_TRUE(source.has_value()) << "Invalid or duplicate marker in " << input;
    auto query = source->byteOffsets.find(use);
    auto target = source->byteOffsets.find(declaration);
    ASSERT_NE(query, source->byteOffsets.end()) << use;
    ASSERT_NE(target, source->byteOffsets.end()) << declaration;
    ASSERT_FALSE(identifier.empty());
    ASSERT_EQ(source->text.substr(target->second, identifier.size()), identifier);

    SCOPED_TRACE(use + " -> " + declaration + " (code points): " + source->text);
    TestProject project(testing::TempDir() + "main.ets", std::move(source->text));
    ASSERT_NE(project.Context(), nullptr);
    ASSERT_EQ(project.State(), ES2PANDA_STATE_CHECKED);
    auto position = project.CodePointOffset(query->second);
    auto result = GetImpl()->getDefinitionAtPosition(project.Context(), position);
    auto start = project.CodePointOffset(target->second);
    auto end = project.CodePointOffset(target->second + identifier.size());
    LspAssertions::ExpectDefinition(result, project.FileName(), start, end - start);
}
}  // namespace ark::es2panda::lsp::test
