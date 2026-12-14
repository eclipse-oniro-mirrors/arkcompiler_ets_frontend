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

#include <string_view>
#include "framework/lsp_test_fixture.h"

namespace ark::es2panda::lsp::test {
TEST_F(LspTestFixture, DefinitionSelectsParameterFromEnclosingFunction)
{
    constexpr std::string_view SOURCE = R"ETS(
        function first(value: int): int {
            return value;
        }

        function second(/*@declaration*/value: int): int {
            return /*@usage*/value;
        }
    )ETS";

    VerifyDefinition(SOURCE, "usage", "declaration", "value");
}
}  // namespace ark::es2panda::lsp::test
