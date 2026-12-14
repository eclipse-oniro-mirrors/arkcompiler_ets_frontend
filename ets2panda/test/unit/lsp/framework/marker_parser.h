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

#ifndef ES2PANDA_TEST_UNIT_LSP_FRAMEWORK_MARKER_PARSER_H
#define ES2PANDA_TEST_UNIT_LSP_FRAMEWORK_MARKER_PARSER_H

#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>

namespace ark::es2panda::lsp::test {
struct MarkerSource {
    std::string text;
    std::unordered_map<std::string, size_t> byteOffsets;
};

namespace MarkerParser {
std::optional<MarkerSource> Parse(std::string_view input);
}
}  // namespace ark::es2panda::lsp::test

#endif
