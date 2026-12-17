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

#include "lsp/include/internal_api.h"

#include <algorithm>
#include <cctype>
#include <string>

namespace ark::es2panda::lsp {

// True when one specifier of an 'export { ... }' clause exports 'name': the bare
// specifier itself or the exported alias after a trailing ' as '.
static bool ExportSpecifierMatchesName(const std::string &part, const std::string &name)
{
    auto trim = [](std::string &value) {
        value.erase(value.begin(),
                    std::find_if(value.begin(), value.end(), [](unsigned char c) { return std::isspace(c) == 0; }));
        value.erase(
            std::find_if(value.rbegin(), value.rend(), [](unsigned char c) { return std::isspace(c) == 0; }).base(),
            value.end());
    };
    auto trimmedPart = part;
    trim(trimmedPart);
    if (trimmedPart == name) {
        return true;
    }
    const auto asPos = trimmedPart.rfind(" as ");
    if (asPos == std::string::npos) {
        return false;
    }
    auto exportedName = trimmedPart.substr(asPos + 4U);
    trim(exportedName);
    return exportedName == name;
}

// True when the '{ a, b as c }' body of one 'export' clause contains a specifier
// exporting 'name'.
static bool ExportClauseBodyHasName(const std::string &body, const std::string &name)
{
    size_t partStart = 0;
    while (partStart < body.size()) {
        const auto comma = body.find(',', partStart);
        const auto partEnd = comma == std::string::npos ? body.size() : comma;
        if (ExportSpecifierMatchesName(body.substr(partStart, partEnd - partStart), name)) {
            return true;
        }
        if (comma == std::string::npos) {
            break;
        }
        partStart = comma + 1U;
    }
    return false;
}

bool HasReExportOfName(const std::string &source, const std::string &name)
{
    const auto live = ark::es2panda::lsp::BuildLiveCodeMask(source);
    constexpr std::string_view EXPORT_KEYWORD = "export";
    auto exportPos = source.find(EXPORT_KEYWORD);
    while (exportPos != std::string::npos) {
        if (exportPos >= live.size() || !live[exportPos]) {
            exportPos = source.find(EXPORT_KEYWORD, exportPos + 1U);
            continue;
        }
        auto openBrace = exportPos + EXPORT_KEYWORD.size();
        while (openBrace < source.size() && (std::isspace(static_cast<unsigned char>(source[openBrace])) != 0 ||
                                             (openBrace < live.size() && !live[openBrace]))) {
            ++openBrace;
        }
        if (openBrace >= source.size() || source[openBrace] != '{' || openBrace >= live.size() || !live[openBrace]) {
            exportPos = source.find(EXPORT_KEYWORD, exportPos + 1U);
            continue;
        }
        size_t closeBrace = openBrace + 1U;
        while (closeBrace < source.size() &&
               (closeBrace >= live.size() || !live[closeBrace] || source[closeBrace] != '}')) {
            ++closeBrace;
        }
        if (closeBrace >= source.size()) {
            return false;
        }
        const auto body = source.substr(openBrace + 1U, closeBrace - openBrace - 1U);
        if (ExportClauseBodyHasName(body, name)) {
            return true;
        }
        exportPos = source.find(EXPORT_KEYWORD, closeBrace + 1U);
    }
    return false;
}

// True when the source contains the reference form of a default export ('export default
// <name>'; the name must be a whole word): the referenced declaration node carries no
// default-export flag, so the definition text is the authoritative signal. The scan skips
// comments and strings (see BuildLiveCodeMask), so a commented-out default export does not
// turn a named-only export into a default one.
bool HasDefaultExportReference(const std::string &source, const std::string &name)
{
    constexpr std::string_view KEYWORD = "export default ";
    const auto live = ark::es2panda::lsp::BuildLiveCodeMask(source);
    auto pos = source.find(KEYWORD);
    while (pos != std::string::npos) {
        const auto namePos = pos + KEYWORD.size();
        const bool startsInCode = pos < live.size() && live[pos] && namePos < live.size() && live[namePos];
        if (startsInCode && source.compare(namePos, name.size(), name) == 0) {
            const auto after = namePos + name.size();
            if (after >= source.size() ||
                (std::isalnum(static_cast<unsigned char>(source[after])) == 0 && source[after] != '_')) {
                return true;
            }
        }
        pos = source.find(KEYWORD, pos + 1U);
    }
    return false;
}

}  // namespace ark::es2panda::lsp
