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

#include "marker_parser.h"

namespace ark::es2panda::lsp::test::MarkerParser {
std::optional<MarkerSource> Parse(std::string_view input)
{
    constexpr std::string_view OPEN = "/*@";
    constexpr std::string_view CLOSE = "*/";
    constexpr std::string_view NAME_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";
    MarkerSource source;
    while (!input.empty()) {
        auto start = input.find(OPEN);
        source.text.append(input.substr(0, start));
        if (start == std::string_view::npos) {
            break;
        }
        input.remove_prefix(start + OPEN.size());
        auto end = input.find(CLOSE);
        auto name = input.substr(0, end);
        if (end == std::string_view::npos || name.empty() ||
            name.find_first_not_of(NAME_CHARS) != std::string_view::npos) {
            return std::nullopt;
        }
        if (!source.byteOffsets.emplace(std::string(name), source.text.size()).second) {
            return std::nullopt;
        }
        input.remove_prefix(end + CLOSE.size());
    }
    return source;
}
}  // namespace ark::es2panda::lsp::test::MarkerParser
