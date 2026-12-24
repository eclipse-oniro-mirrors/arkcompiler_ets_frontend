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

#include "lsp/include/services/import_utils.h"

#include <algorithm>
#include <sstream>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

#include "ir/astNode.h"
#include "ir/ets/etsImportDeclaration.h"
#include "ir/expressions/identifier.h"
#include "ir/module/importDefaultSpecifier.h"
#include "ir/module/importNamespaceSpecifier.h"
#include "ir/module/importSpecifier.h"
#include "lsp/include/internal_api.h"
#include "parser/program/program.h"
#include "util/helpers.h"
#if __has_include(<filesystem>)
#include <filesystem>
namespace fs = std::filesystem;
#elif __has_include(<experimental/filesystem>)
#include <experimental/filesystem>
namespace fs = std::experimental::filesystem;
#endif

namespace ark::es2panda::lsp {
namespace {

std::vector<std::string> SplitPathSegments(const std::string &dir)
{
    std::vector<std::string> segments;
    std::istringstream stream(dir);
    std::string segment;
    while (std::getline(stream, segment, '/')) {
        if (!segment.empty()) {
            segments.push_back(segment);
        }
    }
    return segments;
}

// The module root directory of a dynamic source file: the source path with the dependency
// key's file part removed, the hvigor source root ('src/main/') included when the key is
// the stripped form. Empty when the source path does not end with the file part.
std::string FindModuleRootBeforeFilePart(const std::string &sourceWithoutExtension, const std::string &filePart)
{
    constexpr std::string_view SOURCE_ROOT = "src/main/";
    for (const auto &suffix : {"/" + std::string(SOURCE_ROOT) + filePart, "/" + filePart}) {
        if (util::Helpers::EndsWith(sourceWithoutExtension, suffix)) {
            return sourceWithoutExtension.substr(0U, sourceWithoutExtension.size() - suffix.size());
        }
    }
    return "";
}

bool IsUseStaticDirectiveAtFileTop(std::string_view source, size_t firstNonWhitespace)
{
    constexpr std::string_view SINGLE_QUOTE_USE_STATIC = "'use static'";
    constexpr std::string_view DOUBLE_QUOTE_USE_STATIC = "\"use static\"";

    auto remains = source.substr(firstNonWhitespace);
    if (remains.rfind(SINGLE_QUOTE_USE_STATIC, 0) != 0 && remains.rfind(DOUBLE_QUOTE_USE_STATIC, 0) != 0) {
        return false;
    }

    const size_t directiveLength = remains.rfind(SINGLE_QUOTE_USE_STATIC, 0) == 0 ? SINGLE_QUOTE_USE_STATIC.size()
                                                                                  : DOUBLE_QUOTE_USE_STATIC.size();
    size_t pos = firstNonWhitespace + directiveLength;
    while (pos < source.size() && (source[pos] == ' ' || source[pos] == '\t')) {
        ++pos;
    }
    return pos == source.size() || source[pos] == ';' || source[pos] == '\r' || source[pos] == '\n';
}

}  // namespace

size_t AdjustInsertPositionForUseStaticDirective(size_t insertPos, std::string_view source)
{
    const size_t firstNonWhitespace = source.find_first_not_of(" \t\r\n");
    if (firstNonWhitespace == std::string_view::npos || insertPos > firstNonWhitespace ||
        !IsUseStaticDirectiveAtFileTop(source, firstNonWhitespace)) {
        return insertPos;
    }

    const size_t lineBreakPos = source.find_first_of("\r\n", firstNonWhitespace);
    if (lineBreakPos == std::string_view::npos) {
        return source.size();
    }
    if (source[lineBreakPos] == '\r' && lineBreakPos + 1U < source.size() && source[lineBreakPos + 1U] == '\n') {
        return lineBreakPos + 2U;
    }
    return lineBreakPos + 1U;
}

bool IsLineBreak(char ch)
{
    return ch == '\n' || ch == '\r';
}

bool IsIdentifierNameEqual(const ir::Identifier *identifier, const std::string &symbolName)
{
    return identifier != nullptr && std::string(identifier->Name()) == symbolName;
}

bool DoesImportSpecifierMatchSymbol(const ir::AstNode *specifier, const std::string &symbolName)
{
    if (specifier == nullptr) {
        return false;
    }

    if (specifier->IsImportSpecifier()) {
        auto *importSpecifier = specifier->AsImportSpecifier();
        return IsIdentifierNameEqual(importSpecifier->Local(), symbolName) ||
               IsIdentifierNameEqual(importSpecifier->Imported(), symbolName);
    }

    if (specifier->IsImportDefaultSpecifier()) {
        return IsIdentifierNameEqual(specifier->AsImportDefaultSpecifier()->Local(), symbolName);
    }

    if (specifier->IsImportNamespaceSpecifier()) {
        return IsIdentifierNameEqual(specifier->AsImportNamespaceSpecifier()->Local(), symbolName);
    }

    return false;
}

bool IsSymbolAlreadyImported(const parser::Program *program, const std::string &symbolName)
{
    if (program == nullptr || program->Ast() == nullptr) {
        return false;
    }

    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }

        for (auto *specifier : statement->AsETSImportDeclaration()->Specifiers()) {
            if (DoesImportSpecifierMatchSymbol(specifier, symbolName)) {
                return true;
            }
        }
    }
    return false;
}

std::string NormalizeImportModulePath(const std::string &rawPath)
{
    if (rawPath.empty()) {
        return "";
    }

    std::string modulePath = rawPath;
    auto splitPos = modulePath.find_last_of("/\\");
    if (splitPos != std::string::npos) {
        modulePath = modulePath.substr(splitPos + 1);
    }

    if (util::Helpers::EndsWith(modulePath, ".d.ets")) {
        modulePath.resize(modulePath.size() - std::string(".d.ets").size());
    } else if (util::Helpers::EndsWith(modulePath, ".d.ats")) {
        modulePath.resize(modulePath.size() - std::string(".d.ats").size());
    } else if (util::Helpers::EndsWith(modulePath, ".ets")) {
        modulePath.resize(modulePath.size() - std::string(".ets").size());
    } else if (util::Helpers::EndsWith(modulePath, ".ats")) {
        modulePath.resize(modulePath.size() - std::string(".ats").size());
    }

    return modulePath;
}

bool IsImportDeclarationFromModule(const ir::ETSImportDeclaration *importDecl, const std::string &moduleName)
{
    if (importDecl == nullptr || importDecl->Source() == nullptr) {
        return false;
    }

    auto importModule = std::string(importDecl->Source()->Str());
    return importModule == moduleName || NormalizeImportModulePath(importModule) == moduleName;
}

ImportDeclarationShape GetImportDeclarationShape(const ir::ETSImportDeclaration *importDecl)
{
    ImportDeclarationShape shape;
    if (importDecl == nullptr) {
        return shape;
    }

    for (auto *specifier : importDecl->Specifiers()) {
        if (specifier == nullptr) {
            continue;
        }

        if (specifier->IsImportNamespaceSpecifier()) {
            shape.hasNamespace = true;
            return shape;
        }

        if (specifier->IsImportDefaultSpecifier()) {
            auto *local = specifier->AsImportDefaultSpecifier()->Local();
            if (local != nullptr) {
                shape.defaultImport = std::string(local->Name());
            }
            continue;
        }

        if (specifier->IsImportSpecifier()) {
            auto *importSpecifier = specifier->AsImportSpecifier();
            if (importSpecifier->Imported() == nullptr || importSpecifier->Local() == nullptr) {
                continue;
            }
            shape.namedImports.emplace_back(std::string(importSpecifier->Imported()->Name()),
                                            std::string(importSpecifier->Local()->Name()));
        }
    }

    return shape;
}

std::string FormatImportSpecifier(const std::pair<std::string, std::string> &specifier)
{
    if (specifier.first == specifier.second) {
        return specifier.first;
    }
    return specifier.first + " as " + specifier.second;
}

bool TryApplySymbolToImportShape(ImportDeclarationShape *shape, const std::string &symbolName, bool isDefaultImport)
{
    if (shape == nullptr || shape->hasNamespace) {
        return false;
    }

    if (isDefaultImport) {
        if (shape->defaultImport.has_value()) {
            return false;
        }
        shape->defaultImport = symbolName;
        return true;
    }

    shape->namedImports.emplace_back(symbolName, symbolName);
    return true;
}

std::vector<std::pair<std::string, std::string>> DeduplicateNamedImports(
    const std::vector<std::pair<std::string, std::string>> &namedImports)
{
    std::unordered_set<std::string> dedupNamed;
    std::vector<std::pair<std::string, std::string>> normalizedNamedImports;
    normalizedNamedImports.reserve(namedImports.size());
    for (const auto &named : namedImports) {
        auto key = named.first + "#" + named.second;
        if (!dedupNamed.insert(key).second) {
            continue;
        }
        normalizedNamedImports.push_back(named);
    }
    return normalizedNamedImports;
}

std::string BuildImportDeclarationText(const std::optional<std::string> &defaultImport,
                                       const std::vector<std::pair<std::string, std::string>> &namedImports,
                                       const std::string &sourceModule)
{
    if (!defaultImport.has_value() && namedImports.empty()) {
        return "";
    }

    std::string text = "import ";
    if (defaultImport.has_value()) {
        text.append(defaultImport.value());
        if (!namedImports.empty()) {
            text.append(", ");
        }
    }
    if (!namedImports.empty()) {
        text.append("{ ");
        for (size_t i = 0; i < namedImports.size(); ++i) {
            if (i != 0) {
                text.append(", ");
            }
            text.append(FormatImportSpecifier(namedImports[i]));
        }
        text.append(" }");
    }

    text.append(" from '");
    text.append(sourceModule);
    text.append("';");
    return text;
}

std::string BuildImportDeclarationTextWithAddedSymbol(const ir::ETSImportDeclaration *importDecl,
                                                      const std::string &symbolName, bool isDefaultImport)
{
    if (importDecl == nullptr || importDecl->Source() == nullptr) {
        return "";
    }

    auto shape = GetImportDeclarationShape(importDecl);
    if (!TryApplySymbolToImportShape(&shape, symbolName, isDefaultImport)) {
        return "";
    }

    auto normalizedNamedImports = DeduplicateNamedImports(shape.namedImports);
    return BuildImportDeclarationText(shape.defaultImport, normalizedNamedImports,
                                      std::string(importDecl->Source()->Str()));
}

ImportMergePriority GetImportMergePriority(const ImportDeclarationShape &shape, bool isDefaultImport)
{
    if (shape.hasNamespace) {
        return ImportMergePriority::NOT_MERGEABLE;
    }
    if (isDefaultImport) {
        if (shape.defaultImport.has_value()) {
            return ImportMergePriority::NOT_MERGEABLE;
        }
        return !shape.namedImports.empty() ? ImportMergePriority::HAS_NAMED_IMPORT : ImportMergePriority::EMPTY_IMPORT;
    }

    if (shape.defaultImport.has_value()) {
        return ImportMergePriority::HAS_DEFAULT_IMPORT;
    }
    if (!shape.namedImports.empty()) {
        return ImportMergePriority::HAS_NAMED_IMPORT;
    }
    return ImportMergePriority::EMPTY_IMPORT;
}

ir::ETSImportDeclaration *FindMergeableImportDeclarationForModule(parser::Program *program,
                                                                  const std::string &moduleName, bool isDefaultImport)
{
    if (program == nullptr || program->Ast() == nullptr) {
        return nullptr;
    }

    ir::ETSImportDeclaration *best = nullptr;
    auto bestPriority = ImportMergePriority::NOT_MERGEABLE;
    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }

        auto *importDecl = statement->AsETSImportDeclaration();
        if (!IsImportDeclarationFromModule(importDecl, moduleName)) {
            continue;
        }

        auto shape = GetImportDeclarationShape(importDecl);
        auto priority = GetImportMergePriority(shape, isDefaultImport);
        if (static_cast<int>(priority) > static_cast<int>(bestPriority)) {
            bestPriority = priority;
            best = importDecl;
        }
    }

    return best;
}

size_t GetImportInsertPosition(const parser::Program *program)
{
    if (program->Ast() == nullptr) {
        return 0;
    }

    size_t firstStatementPos = 0;
    bool hasFirstStatement = false;
    size_t lastImportEndPos = 0;
    bool hasImport = false;

    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr) {
            continue;
        }
        if (!hasFirstStatement) {
            firstStatementPos = statement->Start().index;
            hasFirstStatement = true;
        }

        if (statement->IsETSImportDeclaration()) {
            lastImportEndPos = statement->End().index;
            hasImport = true;
            continue;
        }

        break;
    }

    return hasImport ? lastImportEndPos : (hasFirstStatement ? firstStatementPos : 0);
}

std::string BuildImportInsertText(std::string_view source, size_t insertPos, const std::string &symbolName,
                                  const std::string &moduleName, bool isDefaultImport)
{
    std::string text;

    if (insertPos > 0 && insertPos <= source.size() && !IsLineBreak(source[insertPos - 1U])) {
        text.push_back('\n');
    }

    text.append("import ");
    if (isDefaultImport) {
        text.append(symbolName);
    } else {
        text.append("{ ");
        text.append(symbolName);
        text.append(" }");
    }
    text.append(" from '");
    text.append(moduleName);
    text.push_back('\'');
    text.push_back(';');

    if (insertPos < source.size() && !IsLineBreak(source[insertPos])) {
        text.push_back('\n');
    }

    return text;
}

std::string ComputeFileRelativeImportPath(const std::string &fromFile, const std::string &toFile)
{
    const auto normalizedFrom = NormalizeLspFilePath(fromFile);
    const auto normalizedTo = NormalizeLspFilePath(toFile);
    const auto fromSegs = SplitPathSegments(fs::path(normalizedFrom).parent_path().generic_string());
    const auto toSegs = SplitPathSegments(fs::path(normalizedTo).parent_path().generic_string());
    const auto mismatched = std::mismatch(fromSegs.begin(), fromSegs.end(), toSegs.begin(), toSegs.end());
    std::string relative;
    for (auto it = mismatched.first; it != fromSegs.end(); ++it) {
        relative += "../";
    }
    for (auto it = mismatched.second; it != toSegs.end(); ++it) {
        relative += *it + "/";
    }
    relative += fs::path(normalizedTo).filename().generic_string();
    if (!relative.empty() && relative[0] != '.') {
        relative = "./" + relative;
    }
    return StripModuleFileExtension(relative);
}

std::optional<std::string> FindSameModuleDynamicSourceFile(const std::string &fromFile,
                                                           const std::string &dependencyKey,
                                                           const std::string &sourceFilePath)
{
    const auto separatorPos = dependencyKey.find('/');
    const bool isDynamicSdkKey = dependencyKey.rfind("dynamic@", 0U) == 0U || dependencyKey.rfind("dynamic/", 0U) == 0U;
    if (sourceFilePath.empty() || separatorPos == std::string::npos || isDynamicSdkKey) {
        return std::nullopt;
    }
    const auto source = NormalizeLspFilePath(sourceFilePath);
    const auto sourceWithoutExtension = StripModuleFileExtension(source);
    const auto filePart = dependencyKey.substr(separatorPos + 1U);
    const auto moduleRoot = FindModuleRootBeforeFilePart(sourceWithoutExtension, filePart);
    const auto from = NormalizeLspFilePath(fromFile);
    if (moduleRoot.empty() || from.size() <= moduleRoot.size() || from[moduleRoot.size()] != '/' ||
        from.compare(0U, moduleRoot.size(), moduleRoot) != 0) {
        return std::nullopt;
    }
    return source;
}

std::optional<std::string> FindSameModuleDynamicSourceFromConfig(const std::string &fromFile,
                                                                 const std::string &dependencyKey,
                                                                 const std::string &configPackage,
                                                                 const std::string &configBaseUrl)
{
    if (configPackage.empty() || configBaseUrl.empty() || dependencyKey.size() <= configPackage.size() + 1U ||
        dependencyKey[configPackage.size()] != '/' ||
        dependencyKey.compare(0U, configPackage.size(), configPackage) != 0) {
        return std::nullopt;
    }
    const auto baseRoot = TrimTrailingSlashes(NormalizeLspFilePath(configBaseUrl));
    const auto from = NormalizeLspFilePath(fromFile);
    if (baseRoot.empty() || from.size() <= baseRoot.size() || from[baseRoot.size()] != '/' ||
        from.compare(0U, baseRoot.size(), baseRoot) != 0) {
        return std::nullopt;
    }
    const auto filePart = dependencyKey.substr(configPackage.size() + 1U);
    constexpr std::string_view SOURCE_ROOT = "src/main/";
    if (filePart.rfind(SOURCE_ROOT, 0U) != 0U && from.rfind(baseRoot + "/" + std::string(SOURCE_ROOT), 0U) == 0U) {
        return baseRoot + "/" + std::string(SOURCE_ROOT) + filePart;
    }
    return baseRoot + "/" + filePart;
}

std::string StripModuleFileExtension(std::string path)
{
    // Declaration suffixes first so '.d.ats'/'.d.ets' are not truncated to '.d' by the
    // plain source suffixes; both the current '.ats' and the legacy '.ets' namings match.
    for (const std::string_view extension : {".d.ats", ".d.ets", ".ats", ".ets", ".ts"}) {
        if (util::Helpers::EndsWith(path, extension)) {
            path.resize(path.size() - extension.size());
            break;
        }
    }
    return path;
}

std::string TrimTrailingSlashes(std::string path)
{
    while (!path.empty() && path.back() == '/') {
        path.pop_back();
    }
    return path;
}

std::string TrimIndexSegment(std::string moduleSpecifier)
{
    constexpr std::string_view moduleEntrySegment = "Index";
    if (moduleSpecifier.size() < moduleEntrySegment.size() + 2U) {
        return moduleSpecifier;
    }
    const auto segmentPos = moduleSpecifier.size() - moduleEntrySegment.size();
    if (moduleSpecifier[segmentPos - 1U] != '/' ||
        moduleSpecifier.compare(segmentPos, moduleEntrySegment.size(), moduleEntrySegment) != 0) {
        return moduleSpecifier;
    }
    moduleSpecifier.resize(segmentPos - 1U);
    return moduleSpecifier;
}

std::string FirstModuleSegment(const std::string &moduleSpecifier)
{
    const auto separatorPos = moduleSpecifier.find('/');
    return separatorPos == std::string::npos ? moduleSpecifier : moduleSpecifier.substr(0U, separatorPos);
}

}  // namespace ark::es2panda::lsp
