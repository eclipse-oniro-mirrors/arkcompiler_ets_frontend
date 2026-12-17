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

#include <algorithm>
#include <cctype>
#include <cstddef>
#include <optional>
#include <sstream>
#include <string>
#include <utility>
#include <vector>
#include "api.h"
#include "checker/types/ets/etsFunctionType.h"
#include "checker/types/signature.h"
#include "classifier.h"
#include "internal_api.h"
#include "checker/types/type.h"
#include "code_fixes/code_fix_types.h"
#include "compiler/lowering/util.h"
#include "ir/astNode.h"
#include "ir/ets/etsReExportDeclaration.h"
#include "ir/expressions/callExpression.h"
#include "ir/expressions/memberExpression.h"
#include "ir/ts/tsArrayType.h"
#include "lexer/token/sourceLocation.h"
#include "libarkbase/macros.h"
#include "public/es2panda_lib.h"
#include "public/public.h"
#include "formatting/formatting.h"
#include "code_fix_provider.h"
#include "get_class_property_info.h"
#include "generated/code_fix_register.h"
#include "quick_info.h"
#include "symbol_reference_index.h"
#include "util/arktsconfig.h"
#include "util/eheap.h"
#include "util/helpers.h"
#include "services/import_utils.h"

#if __has_include(<filesystem>)
#include <filesystem>
// NOLINTNEXTLINE(misc-unused-alias-decls)
namespace fs = std::filesystem;
#elif __has_include(<experimental/filesystem>)
#include <experimental/filesystem>
// NOLINTNEXTLINE(misc-unused-alias-decls)
namespace fs = std::experimental::filesystem;
#endif

namespace ark::es2panda::lsp {

namespace {

// The entry segment of an ArkTS module, without file extension.
constexpr std::string_view MODULE_ENTRY_SEGMENT = "Index";

// The source root of an ArkTS module, by hvigor convention: build-system dependency keys
// carry it, the canonical importable form strips it ('dynlib/src/main/ets/A' and
// 'dynlib/ets/A' name the same file).
constexpr std::string_view MODULE_SOURCE_ROOT_PREFIX = "src/main/";

// Both dependency entries describe the same module file: declaration ('path') and source
// file ('sourceFilePath') match after normalization. The several keys of one file (legacy
// full form, transformed form and the bare package name of the module entry) share them.
bool IsSameDependencyFile(const ArkTsConfig::ExternalModuleData &left, const ArkTsConfig::ExternalModuleData &right)
{
    const auto sameDeclaration = StripModuleFileExtension(NormalizeLspFilePath(left.Path())) ==
                                 StripModuleFileExtension(NormalizeLspFilePath(right.Path()));
    const auto sameSource = StripModuleFileExtension(NormalizeLspFilePath(std::string(left.SourceFilePath()))) ==
                            StripModuleFileExtension(NormalizeLspFilePath(std::string(right.SourceFilePath())));
    return sameDeclaration && sameSource;
}

// Finds the arktsconfig 'paths' entry covering the file: either a per-file alias whose target
// is the file itself, or a module-directory alias whose target contains the file. Longer
// aliases are preferred because 'Paths()' is ordered by descending key length.
std::optional<PathsMatch> FindPathsMatch(const std::string &file, const ArkTsConfig &config)
{
    const auto normalizedFile = NormalizeLspFilePath(file);
    if (normalizedFile.empty()) {
        return std::nullopt;
    }
    const auto fileWithoutExtension = StripModuleFileExtension(normalizedFile);
    for (const auto &[alias, targets] : config.Paths()) {
        for (const auto &target : targets) {
            const auto normalizedTarget = TrimTrailingSlashes(NormalizeLspFilePath(target));
            if (normalizedTarget.empty()) {
                continue;
            }
            // The file either is the target itself (a per-file alias), or lives inside a
            // directory target (a module root mapped to its package name).
            const bool isTargetFile = fileWithoutExtension == StripModuleFileExtension(normalizedTarget);
            const bool isUnderTargetDirectory = normalizedFile.size() > normalizedTarget.size() &&
                                                normalizedFile[normalizedTarget.size()] == '/' &&
                                                util::Helpers::StartsWith(normalizedFile, normalizedTarget);
            if (isTargetFile || isUnderTargetDirectory) {
                return PathsMatch {StripModuleFileExtension(alias), normalizedTarget};
            }
        }
    }
    return std::nullopt;
}

// The import specifier of a 'paths' match: a per-file alias (or the alias target file
// itself) is imported through its key unchanged - its file name alone (e.g. 'Index') does
// not prove that the parent alias names the same file, since a custom entry may be mapped
// separately; a module-directory alias keeps the file's path under the module root
// ('library/utils/Foo'), and a trailing entry segment is dropped because directory imports
// fall back to 'Index.ets'. The resolver maps the bare alias onto the entry file only and
// does not aggregate the inner files' exports, so a symbol exported only by an inner file
// needs the sub-path form to stay importable.
std::string ImportSpecifierForPathsMatch(const std::string &toFile, const PathsMatch &match)
{
    const auto normalizedFile = StripModuleFileExtension(NormalizeLspFilePath(toFile));
    if (normalizedFile == StripModuleFileExtension(match.target)) {
        return std::move(match.alias);
    }
    // A directory target: append the file's path relative to the module root.
    return TrimIndexSegment(match.alias + normalizedFile.substr(match.target.size()));
}

// The dynamic module name that owns the file through the arktsconfig 'dependencies'
// section: the file is either the module source recorded as 'sourceFilePath', or the module
// declaration recorded as 'path'. Dependencies without a source file (interop SDK
// declarations) are skipped. See ArkTsConfigLookupCache::FindDynamicDependencyModuleName
// for the accelerated twin.

// The dependency entry whose source file ('sourceFilePath') or declaration ('path') is the
// given file, if any. Unlike FindDynamicDependencyModuleName this also matches entries
// without a source file, so interop SDK declarations resolve to their dependency too.
std::pair<const std::string *, const ArkTsConfig::ExternalModuleData *> FindDependencyEntryForFile(
    const std::string &file, const ArkTsConfig &config)
{
    const auto normalizedFile = NormalizeLspFilePath(file);
    if (normalizedFile.empty()) {
        return {nullptr, nullptr};
    }
    const auto fileWithoutExtension = StripModuleFileExtension(normalizedFile);
    for (const auto &[dependencyKey, moduleData] : config.Dependencies()) {
        if (!moduleData.SourceFilePath().empty()) {
            const auto sourcePath =
                StripModuleFileExtension(NormalizeLspFilePath(std::string(moduleData.SourceFilePath())));
            if (sourcePath == fileWithoutExtension) {
                return {&dependencyKey, &moduleData};
            }
        }
        const auto declPath = NormalizeLspFilePath(moduleData.Path());
        if (!declPath.empty() && StripModuleFileExtension(declPath) == fileWithoutExtension) {
            return {&dependencyKey, &moduleData};
        }
    }
    return {nullptr, nullptr};
}

// The module a file belongs to: dynamic dependency declarations resolve to their dynamic
// module first (the 'dependencies' entry is the authoritative dynamic classification, and
// the same declaration file can also be aliased by a 'paths' entry; the module name is
// the first segment of the file-level key, so sibling files of one dynamic package stay in the
// same module), static files (including the per-file aliases of hybrid modules) resolve
// through the 'paths' section, and dynamic files of hybrid modules through the
// 'dependencies' section. See ArkTsConfigLookupCache::FindModuleName for the accelerated
// twin.

}  // namespace

std::string NormalizeLspFilePath(std::string filePath)
{
    std::replace(filePath.begin(), filePath.end(), '\\', '/');
    if (filePath.size() >= 2U && filePath[1] == ':' && std::isalpha(static_cast<unsigned char>(filePath[0])) != 0) {
        filePath[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(filePath[0])));
    }
    return filePath;
}

// The dynamic import form of a dependency key (see internal_api.h for the format rules);
// completions.cpp and the module-name resolution share this single implementation.
std::optional<std::string> GetDynamicImportSpecifierOrNull(std::string_view dependencyKey,
                                                           const ArkTsConfig::ExternalModuleData &moduleData)
{
    if (dependencyKey.rfind("dynamic@", 0) == 0) {
        return std::string(dependencyKey);
    }
    if (dependencyKey.rfind("dynamic/", 0) == 0) {
        for (const auto &alias : moduleData.Alias()) {
            if (alias.rfind("dynamic@", 0) == 0) {
                return alias;
            }
        }
    }
    return std::nullopt;
}

std::string GetDependencyImportSpecifier(std::string_view dependencyKey,
                                         const ArkTsConfig::ExternalModuleData &moduleData)
{
    auto dynamicSpecifier = GetDynamicImportSpecifierOrNull(dependencyKey, moduleData);
    if (dynamicSpecifier.has_value()) {
        return std::move(*dynamicSpecifier);
    }
    return FirstModuleSegment(std::string(dependencyKey));
}

// The canonical file-level import form of a dynamic dependency key. The SDK dynamic form
// ('dynamic@xxx', see GetDynamicImportSpecifierOrNull) is canonical already. Build-system
// keys ('<package>/<file>') keep the module relative file path and are also registered with
// the hvigor source root stripped ('dynlib/src/main/ets/A' and 'dynlib/ets/A' name the same
// file); the canonical form is the stripped one. A file normalizes to the bare package name
// only when the 'dependencies' section records the bare package as an alias of that same
// entry file - an independent 'Index.ets' is not the entry when a custom entry ('Main.ets')
// exists, so the file name alone must not normalize it. Every other file of the package
// keeps its file-level identity, so same-name exports of sibling files ('dynlib/A',
// 'dynlib/B') stay separate symbols instead of being merged under the package name.
std::string CanonicalizeDynamicDependencyKey(std::string_view dependencyKey,
                                             const ArkTsConfig::ExternalModuleData &moduleData,
                                             const ArkTsConfig &config)
{
    auto dynamicSpecifier = GetDynamicImportSpecifierOrNull(dependencyKey, moduleData);
    if (dynamicSpecifier.has_value()) {
        return std::move(*dynamicSpecifier);
    }
    std::string key {dependencyKey};
    const auto package = FirstModuleSegment(key);
    if (key == package) {
        return key;
    }
    auto filePart = key.substr(package.size() + 1U);
    // The legacy full form carries the hvigor source root; the canonical form strips it.
    if (filePart.rfind(MODULE_SOURCE_ROOT_PREFIX, 0U) == 0U) {
        filePart = filePart.substr(MODULE_SOURCE_ROOT_PREFIX.size());
    }
    // The module entry is additionally registered under the bare package name; an entry
    // key normalizes to the package name only when it names the same entry file.
    const auto &dependencies = config.Dependencies();
    const auto entryIt = dependencies.find(package);
    if (entryIt != dependencies.cend() && IsSameDependencyFile(entryIt->second, moduleData)) {
        return package;
    }
    return package + "/" + filePart;
}

// The dynamic module key ('dynamic@xxx', see GetDynamicImportSpecifierOrNull) when the file
// is the declaration ('path') or source file ('sourceFilePath') of a dynamic dependency;
// nullopt for files of static dependencies and files no dependency records. The
// 'dependencies' section is the single source of truth for the dynamic classification, as
// the build system records it - SDK directory layouts are not consulted here. The key keeps
// the canonical file-level import form (see CanonicalizeDynamicDependencyKey): the module
// entry normalizes to the package name, sibling files keep their file identity.
std::optional<std::string> FindDynamicDeclModuleKey(const std::string &file, const ArkTsConfig &config)
{
    const auto entry = FindDependencyEntryForFile(file, config);
    if (entry.first == nullptr) {
        return std::nullopt;
    }
    if (entry.second->GetLanguage().IsDynamic()) {
        return CanonicalizeDynamicDependencyKey(*entry.first, *entry.second, config);
    }
    return std::nullopt;
}

// See internal_api.h. The language of the dependency entry decides: the generated arktsconfig
// records dynamic dependencies (and every declaration of a hybrid module) with a dynamic
// language, while static modules either carry no entry or a static one.
bool IsDynamicDependencyFile(const std::string &file, const ArkTsConfig &config)
{
    const auto entry = FindDependencyEntryForFile(file, config);
    return entry.first != nullptr && entry.second->GetLanguage().IsDynamic();
}

// The canonical file-level import form (see CanonicalizeDynamicDependencyKey) of a resolved
// import source: a dependency key of a dynamic module canonicalizes like the declaration
// side, so both sides of a module symbol key match regardless of the key form written - the
// legacy full form ('dynlib/src/main/ets/A') resolves to the transformed form, and an entry
// alias ('dynlib/ets/Index') to the bare package name. Sources that are no dependency keys
// (relative paths, unresolved specifiers) stay as they are.
std::string CanonicalizeDynamicImportSource(const std::string &source, const ArkTsConfig &config)
{
    const auto &dependencies = config.Dependencies();
    const auto entryIt = dependencies.find(source);
    if (entryIt == dependencies.cend()) {
        return source;
    }
    if (!GetDynamicImportSpecifierOrNull(entryIt->first, entryIt->second).has_value() &&
        !entryIt->second.GetLanguage().IsDynamic()) {
        return source;
    }
    return CanonicalizeDynamicDependencyKey(entryIt->first, entryIt->second, config);
}

// Computes the import module path between two files. When an arktsconfig is provided and the
// definition file belongs to another module mapped by its 'paths' or 'dependencies' section,
// the module import form is returned instead of a relative file path; declaration files of
// dynamic dependencies (interop SDK declarations included) resolve to their canonical
// file-level dynamic module key even when a 'paths' entry aliases the same file, and a
// module-directory alias of the 'paths' section keeps the file's path under the module root
// so symbols exported only by inner files stay importable. Definitions from the module of
// the importing file keep the relative form. The single lookup builds the whole lookup
// cache - request flows that resolve many files hold an ArkTsConfigLookupCache instead.
std::string ComputeRelativeImportPath(const std::string &fromFile, const std::string &toFile, const ArkTsConfig *config)
{
    return ArkTsConfigLookupCache(config).ComputeRelativeImportPath(fromFile, toFile);
}

// See internal_api.h: the entry-level import form of a module file. Dynamic modules use the
// canonical dependency key's package segment, 'paths' modules use the alias key (the
// directory alias for a module root, the per-file key otherwise).
std::string ComputeModuleImportPath(const std::string &toFile, const ArkTsConfig *config)
{
    return ArkTsConfigLookupCache(config).ComputeModuleImportPath(toFile);
}

// See internal_api.h: the entry file of the module that owns 'file'.
std::string FindModuleEntryFile(const std::string &file, const ArkTsConfig &config)
{
    if (auto dynamicKey = FindDynamicDeclModuleKey(file, config)) {
        if (dynamicKey->find('/') == std::string::npos) {
            return StripModuleFileExtension(NormalizeLspFilePath(file));
        }
        const auto package = FirstModuleSegment(*dynamicKey);
        const auto &dependencies = config.Dependencies();
        const auto entryIt = dependencies.find(package);
        if (entryIt == dependencies.cend()) {
            return "";
        }
        const auto &moduleData = entryIt->second;
        const auto entryFile = !moduleData.SourceFilePath().empty() ? std::string(moduleData.SourceFilePath())
                                                                    : std::string(moduleData.Path());
        if (entryFile.empty()) {
            return "";
        }
        return StripModuleFileExtension(NormalizeLspFilePath(entryFile));
    }
    auto match = FindPathsMatch(file, config);
    if (!match.has_value()) {
        return "";
    }
    const auto normalizedFile = StripModuleFileExtension(NormalizeLspFilePath(file));
    const auto normalizedTarget = StripModuleFileExtension(NormalizeLspFilePath(match->target));
    if (normalizedFile == normalizedTarget) {
        return normalizedTarget;
    }
    return normalizedTarget + "/" + std::string(MODULE_ENTRY_SEGMENT);
}

// See internal_api.h. The comparison forms below mirror the anonymous-namespace helpers and
// the free lookup functions: the caches built from them must stay byte-identical with the
// linear scans they replace.
ArkTsConfigLookupCache::ArkTsConfigLookupCache(const ArkTsConfig *config) : config_(config)
{
    if (config_ == nullptr) {
        return;
    }
    // First entry wins per slot, matching the linear 'Dependencies()' scans.
    for (const auto &[key, moduleData] : config_->Dependencies()) {
        const auto hasSourceFile = !moduleData.SourceFilePath().empty();
        if (hasSourceFile) {
            auto &matches = dependencyByFile_[StripModuleFileExtension(
                NormalizeLspFilePath(std::string(moduleData.SourceFilePath())))];
            if (matches.keyWithSource == nullptr) {
                matches.keyWithSource = &key;
                matches.dataWithSource = &moduleData;
            }
            if (matches.key == nullptr) {
                matches.key = &key;
                matches.data = &moduleData;
            }
        }
        if (!moduleData.Path().empty()) {
            auto &matches = dependencyByFile_[StripModuleFileExtension(NormalizeLspFilePath(moduleData.Path()))];
            if (matches.key == nullptr) {
                matches.key = &key;
                matches.data = &moduleData;
            }
            if (matches.keyWithSource == nullptr && hasSourceFile) {
                matches.keyWithSource = &key;
                matches.dataWithSource = &moduleData;
            }
        }
    }
    // 'Paths()' is ordered by descending alias length; the vector preserves the order the
    // prefix matching relies on.
    for (const auto &[alias, targets] : config_->Paths()) {
        for (const auto &target : targets) {
            auto normalizedTarget = TrimTrailingSlashes(NormalizeLspFilePath(target));
            if (normalizedTarget.empty()) {
                continue;
            }
            auto targetWithoutExtension = StripModuleFileExtension(normalizedTarget);
            normalizedPathsTargets_.emplace_back(NormalizedPathsTarget {
                StripModuleFileExtension(alias), std::move(normalizedTarget), std::move(targetWithoutExtension)});
        }
    }
}

DependencyEntry ArkTsConfigLookupCache::FindDependencyEntryForFile(const std::string &file) const
{
    if (config_ == nullptr) {
        return {nullptr, nullptr};
    }
    const auto normalizedFile = NormalizeLspFilePath(file);
    if (normalizedFile.empty()) {
        return {nullptr, nullptr};
    }
    const auto entryIt = dependencyByFile_.find(StripModuleFileExtension(normalizedFile));
    if (entryIt == dependencyByFile_.cend() || entryIt->second.key == nullptr) {
        return {nullptr, nullptr};
    }
    return {entryIt->second.key, entryIt->second.data};
}

std::optional<std::string> ArkTsConfigLookupCache::FindDynamicDependencyModuleName(const std::string &file) const
{
    if (config_ == nullptr) {
        return std::nullopt;
    }
    const auto normalizedFile = NormalizeLspFilePath(file);
    if (normalizedFile.empty()) {
        return std::nullopt;
    }
    const auto entryIt = dependencyByFile_.find(StripModuleFileExtension(normalizedFile));
    if (entryIt == dependencyByFile_.cend() || entryIt->second.keyWithSource == nullptr) {
        return std::nullopt;
    }
    return GetDependencyImportSpecifier(*entryIt->second.keyWithSource, *entryIt->second.dataWithSource);
}

std::optional<std::string> ArkTsConfigLookupCache::FindDynamicDeclModuleKey(const std::string &file) const
{
    if (config_ == nullptr) {
        return std::nullopt;
    }
    const auto entry = FindDependencyEntryForFile(file);
    if (entry.second == nullptr) {
        return std::nullopt;
    }
    if (entry.second->GetLanguage().IsDynamic()) {
        return CanonicalizeDynamicDependencyKey(*entry.first, *entry.second, *config_);
    }
    return std::nullopt;
}

std::optional<PathsMatch> ArkTsConfigLookupCache::FindPathsMatch(const std::string &file) const
{
    if (config_ == nullptr) {
        return std::nullopt;
    }
    const auto normalizedFile = NormalizeLspFilePath(file);
    if (normalizedFile.empty()) {
        return std::nullopt;
    }
    const auto fileWithoutExtension = StripModuleFileExtension(normalizedFile);
    for (const auto &candidate : normalizedPathsTargets_) {
        const bool isTargetFile = fileWithoutExtension == candidate.targetWithoutExtension;
        const bool isUnderTargetDirectory = normalizedFile.size() > candidate.target.size() &&
                                            normalizedFile[candidate.target.size()] == '/' &&
                                            util::Helpers::StartsWith(normalizedFile, candidate.target);
        if (isTargetFile || isUnderTargetDirectory) {
            return PathsMatch {candidate.alias, candidate.target};
        }
    }
    return std::nullopt;
}

std::string ArkTsConfigLookupCache::FindModuleEntryFile(const std::string &file) const
{
    if (config_ == nullptr) {
        return "";
    }
    if (auto dynamicKey = FindDynamicDeclModuleKey(file)) {
        if (dynamicKey->find('/') == std::string::npos) {
            return StripModuleFileExtension(NormalizeLspFilePath(file));
        }
        const auto package = FirstModuleSegment(*dynamicKey);
        const auto &dependencies = config_->Dependencies();
        const auto entryIt = dependencies.find(package);
        if (entryIt == dependencies.cend()) {
            return "";
        }
        const auto &moduleData = entryIt->second;
        const auto entryFile = !moduleData.SourceFilePath().empty() ? std::string(moduleData.SourceFilePath())
                                                                    : std::string(moduleData.Path());
        if (entryFile.empty()) {
            return "";
        }
        return StripModuleFileExtension(NormalizeLspFilePath(entryFile));
    }
    auto match = FindPathsMatch(file);
    if (!match.has_value()) {
        return "";
    }
    const auto normalizedFile = StripModuleFileExtension(NormalizeLspFilePath(file));
    const auto normalizedTarget = StripModuleFileExtension(NormalizeLspFilePath(match->target));
    if (normalizedFile == normalizedTarget) {
        return normalizedTarget;
    }
    return normalizedTarget + "/" + std::string(MODULE_ENTRY_SEGMENT);
}

std::optional<std::string> ArkTsConfigLookupCache::FindModuleName(const std::string &file) const
{
    if (auto dynamicKey = FindDynamicDeclModuleKey(file)) {
        return FirstModuleSegment(*dynamicKey);
    }
    auto pathsMatch = FindPathsMatch(file);
    if (pathsMatch.has_value()) {
        return FirstModuleSegment(pathsMatch->alias);
    }
    return FindDynamicDependencyModuleName(file);
}

bool ArkTsConfigLookupCache::IsSameModule(const std::string &fromFile, const std::string &toFile) const
{
    auto fromModule = FindModuleName(fromFile);
    if (!fromModule.has_value()) {
        return false;
    }
    auto toModule = FindModuleName(toFile);
    return toModule.has_value() && *fromModule == *toModule;
}

std::string ArkTsConfigLookupCache::ComputeRelativeImportPath(const std::string &fromFile,
                                                              const std::string &toFile) const
{
    if (config_ == nullptr) {
        return ComputeFileRelativeImportPath(fromFile, toFile);
    }
    // A dynamic file of the importing file's own module is imported relative to its source
    // file; the dependency key ('entry/ets/A') is an internal module key, not an import path.
    const auto entry = FindDependencyEntryForFile(toFile);
    const bool isDynamicDep = entry.second != nullptr && entry.second->GetLanguage().IsDynamic();
    const std::string sourceFilePath = isDynamicDep ? std::string(entry.second->SourceFilePath()) : "";
    if (isDynamicDep && !sourceFilePath.empty() &&
        (IsSameModule(fromFile, toFile) ||
         FindSameModuleDynamicSourceFile(fromFile, *entry.first, sourceFilePath).has_value())) {
        return ComputeFileRelativeImportPath(fromFile, sourceFilePath);
    }
    if (isDynamicDep && sourceFilePath.empty()) {
        auto fallback =
            FindSameModuleDynamicSourceFromConfig(fromFile, *entry.first, config_->Package(), config_->BaseUrl());
        if (fallback.has_value()) {
            return ComputeFileRelativeImportPath(fromFile, *fallback);
        }
    }
    auto dynamicDeclModule = FindDynamicDeclModuleKey(toFile);
    if (dynamicDeclModule.has_value() && !IsSameModule(fromFile, toFile)) {
        return std::move(*dynamicDeclModule);
    }
    auto match = FindPathsMatch(toFile);
    if (match.has_value() && !IsSameModule(fromFile, toFile)) {
        return ImportSpecifierForPathsMatch(toFile, *match);
    }
    auto dynamicModule = FindDynamicDependencyModuleName(toFile);
    if (dynamicModule.has_value() && !IsSameModule(fromFile, toFile)) {
        return std::move(*dynamicModule);
    }
    return ComputeFileRelativeImportPath(fromFile, toFile);
}

std::string ArkTsConfigLookupCache::ComputeModuleImportPath(const std::string &toFile) const
{
    if (config_ == nullptr || toFile.empty()) {
        return "";
    }
    if (auto dynamicKey = FindDynamicDeclModuleKey(toFile)) {
        return FirstModuleSegment(*dynamicKey);
    }
    auto match = FindPathsMatch(toFile);
    if (!match.has_value()) {
        return "";
    }
    return TrimIndexSegment(match->alias);
}

const ArkTsConfig *GetArkTsConfigOrNull(const public_lib::Context *ctx)
{
    if (ctx == nullptr || ctx->config == nullptr || ctx->config->options == nullptr) {
        return nullptr;
    }
    return &ctx->config->options->ArkTSConfig();
}

// The live-code mask of a source: true where the byte belongs to code, false inside line
// comments, block comments and string literals. Template literals count as strings in full.
// Regex literals are not distinguished from division: '/'-delimited patterns are
// indistinguishable without parsing context (an accepted limitation of a text scan).
std::vector<bool> BuildLiveCodeMask(const std::string &source)
{
    std::vector<bool> live(source.size(), true);
    const auto markDead = [&live, &source](size_t from, size_t to) {
        std::fill(live.begin() + static_cast<std::ptrdiff_t>(from),
                  live.begin() + static_cast<std::ptrdiff_t>(std::min(to, source.size())), false);
    };
    size_t pos = 0;
    while (pos < source.size()) {
        const char c = source[pos];
        if (c == '/' && pos + 1 < source.size() && source[pos + 1] == '/') {
            const auto newline = source.find('\n', pos);
            const auto end = newline == std::string::npos ? source.size() : newline;
            markDead(pos, end);
            pos = end;
        } else if (c == '/' && pos + 1 < source.size() && source[pos + 1] == '*') {
            const auto close = source.find("*/", pos + 2);
            const auto end = close == std::string::npos ? source.size() : close + 2;
            markDead(pos, end);
            pos = end;
        } else if (c == '\'' || c == '"' || c == '`') {
            // Single- and double-quoted strings end at their quote or the line end
            // (an unterminated literal recovers at the newline); templates span lines.
            const bool endsAtLine = c != '`';
            size_t end = pos + 1;
            while (end < source.size() && source[end] != c && (!endsAtLine || source[end] != '\n')) {
                end += source[end] == '\\' ? 2U : 1U;
            }
            markDead(pos, std::min(end + 1U, source.size()));
            pos = std::min(end + 1U, source.size());
        } else {
            ++pos;
        }
    }
    return live;
}

static bool IsBetterTouchingToken(const ir::AstNode *candidate, const ir::AstNode *current)
{
    if (candidate == nullptr) {
        return false;
    }
    if (current == nullptr) {
        return true;
    }

    return candidate->End().index - candidate->Start().index < current->End().index - current->Start().index;
}

// CC-OFFNXT(G.NAM.03-CPP) project code style
Initializer::Initializer(bool isLogAwaible)
{
    logFlag_ = isLogAwaible;
    impl_ = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    std::string buildDir;
#ifdef BUILD_FOLDER
    buildDir = std::string(BUILD_FOLDER) + util::PATH_DELIMITER + "bin" + util::PATH_DELIMITER;
#endif
    const char *path = std::getenv("BUILD_FOLDER");
    if (path != nullptr) {
        buildDir = std::string(path);
    }
    std::array<const char *, 2> argv = {buildDir.c_str(), "--unused-vars-analyzer"};
    cfg_ = impl_->CreateConfig(argv.size(), argv.data());
}

Initializer::~Initializer()
{
    if (logFlag_) {
        impl_->DestroyConfig(cfg_);
    } else {
        impl_->DestroyConfigWithoutLog(cfg_);
    }
}

ir::AstNode *GetTouchingToken(es2panda_Context *context, size_t pos, bool flagFindFirstMatch)
{
    if (context == nullptr) {
        return nullptr;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return nullptr;
    }
    auto ast = reinterpret_cast<ir::AstNode *>(ctx->parserProgram->Ast());
    auto checkFunc = [&pos, &ctx](ir::AstNode *node) {
        auto program = node->Range().start.Program();
        if (program == nullptr || program != ctx->parserProgram) {
            return false;
        }
        return pos >= node->Start().index && pos < node->End().index;
    };
    ir::AstNode *bestMatch = ast->FindChild(checkFunc);

    for (auto *stmt : ast->AsETSModule()->Statements()) {
        ir::AstNode *stmtMatch = stmt->FindChild(checkFunc);
        if (stmtMatch != nullptr && stmtMatch->Start().index <= pos && stmtMatch->End().index >= pos &&
            !flagFindFirstMatch && IsBetterTouchingToken(stmtMatch, bestMatch)) {
            bestMatch = stmtMatch;
        }
    }

    while (bestMatch != nullptr && !flagFindFirstMatch) {
        ir::AstNode *nestedMatch = bestMatch->FindChild(checkFunc);
        if (nestedMatch == nullptr) {
            break;
        }
        bestMatch = nestedMatch;
    }

    return bestMatch;
}

// temp solution: support right match
ir::AstNode *GetTouchingTokenRightMatch(es2panda_Context *context, size_t pos, parser::Program *program)
{
    if (context == nullptr) {
        return nullptr;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *targetProgram = program != nullptr ? program : ctx->parserProgram;
    if (targetProgram == nullptr || targetProgram->Ast() == nullptr) {
        return nullptr;
    }
    auto ast = reinterpret_cast<ir::AstNode *>(targetProgram->Ast());
    auto checkFunc = [&pos, targetProgram](ir::AstNode *node) {
        auto nodeProgram = node->Range().start.Program();
        if (nodeProgram == nullptr || nodeProgram != targetProgram) {
            return false;
        }
        return pos >= node->Start().index && pos <= node->End().index;
    };
    ir::AstNode *bestMatch = ast->FindChild(checkFunc);

    for (auto *stmt : ast->AsETSModule()->Statements()) {
        ir::AstNode *stmtMatch = stmt->FindChild(checkFunc);
        if (stmtMatch == nullptr ||
            (stmtMatch->Start().index < bestMatch->Start().index && stmtMatch->End().index > bestMatch->End().index)) {
            continue;
        }
        bestMatch = stmtMatch;
    }

    while (bestMatch != nullptr) {
        ir::AstNode *nestedMatch = bestMatch->FindChild(checkFunc);
        if (nestedMatch == nullptr) {
            break;
        }
        bestMatch = nestedMatch;
    }

    return bestMatch;
}

ir::AstNode *GetTouchingTokenByRange(es2panda_Context *context, const TextRange &span, bool flagFindFirstMatch)
{
    if (context == nullptr) {
        return nullptr;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return nullptr;
    }
    auto ast = reinterpret_cast<ir::AstNode *>(ctx->parserProgram->Ast());
    auto checkFunc = [&span, &ctx](ir::AstNode *node) {
        auto program = node->Range().start.Program();
        if (program == nullptr || program != ctx->parserProgram) {
            return false;
        }
        return node->Start().index <= span.pos && node->End().index >= span.end;
    };
    auto found = ast->FindChild(checkFunc);
    while (found != nullptr && !flagFindFirstMatch) {
        auto *nestedFound = found->FindChild(checkFunc);
        if (nestedFound == nullptr) {
            break;
        }
        found = nestedFound;
    }
    return found;
}

bool IsRangeInNode(const ir::AstNode *node, const TextRange &span)
{
    if (node == nullptr) {
        return false;
    }
    return node->Start().index <= span.pos && node->End().index >= span.end;
}

bool IsSyntheticNode(const ir::AstNode *node)
{
    return node->Start().index == 0 && node->End().index == 0;
}

bool IsExactMatch(const ir::AstNode *node, const TextRange &span)
{
    return (node != nullptr) && node->Start().index == span.pos && node->End().index == span.end;
}

bool IsOverlapping(const ir::AstNode *child, const TextRange &span)
{
    return (child != nullptr) && child->Start().index <= span.end && child->End().index >= span.pos;
}

bool IsContained(const ir::AstNode *child, const TextRange &span)
{
    return (child != nullptr) && child->Start().index >= span.pos && child->End().index <= span.end;
}

ir::AstNode *FindDeepestContainingNode(ir::AstNode *node, const TextRange &span)
{
    ir::AstNode *current = node;
    while (current != nullptr) {
        ir::AstNode *next = nullptr;
        ir::AstNode *synthetic = nullptr;
        current = current->OriginalNode() != nullptr ? current->OriginalNode() : current;
        current->Iterate([&](ir::AstNode *child) {
            if (IsRangeInNode(child, span)) {
                next = child;
            } else if (IsSyntheticNode(child)) {
                synthetic = child;
            }
        });

        if ((next == nullptr) && (synthetic == nullptr)) {
            break;
        }
        current = next != nullptr ? next : synthetic;
    }
    return current;
}

ir::AstNode *ResolveAmbiguousChildren(ir::AstNode *parent, const std::vector<ir::AstNode *> &contained,
                                      const std::vector<ir::AstNode *> &overlapping, size_t totalChildren)
{
    if (totalChildren == 0) {
        return parent;
    }
    if (totalChildren == 1) {
        return contained.empty() ? nullptr : contained[0];
    }

    if (contained.size() == totalChildren) {
        return parent;
    }
    if (overlapping.size() == 1) {
        return overlapping[0];
    }
    return nullptr;
}
ir::AstNode *GetOptimumNodeByRange(const ir::AstNode *node, const TextRange &span)
{
    if ((node == nullptr) || !IsRangeInNode(node, span)) {
        return nullptr;
    }

    ir::AstNode *candidate = FindDeepestContainingNode(const_cast<ir::AstNode *>(node), span);

    if (IsExactMatch(candidate, span)) {
        return candidate;
    }

    std::vector<ir::AstNode *> contained;
    std::vector<ir::AstNode *> overlapping;
    size_t total = 0;

    candidate->Iterate([&](ir::AstNode *child) {
        if (child == nullptr) {
            return;
        }
        total++;
        if (IsOverlapping(child, span)) {
            overlapping.push_back(child);
        }
        if (IsContained(child, span)) {
            contained.push_back(child->OriginalNode() != nullptr ? child->OriginalNode() : child);
        }
    });

    return ResolveAmbiguousChildren(candidate, contained, overlapping, total);
}

ir::AstNode *GetTouchingTokenForIdentifier(es2panda_Context *context, size_t pos, bool flagFindFirstMatch)
{
    if (context == nullptr) {
        return nullptr;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return nullptr;
    }
    auto ast = reinterpret_cast<ir::AstNode *>(ctx->parserProgram->Ast());
    auto checkFunc = [&pos](ir::AstNode *node) { return pos >= node->Start().index && pos < node->End().index; };

    auto found = ast->FindChild(checkFunc);
    for (auto *stmt : ast->AsETSModule()->Statements()) {
        found = stmt->FindChild(checkFunc);
        while (found != nullptr && !flagFindFirstMatch) {
            auto *nestedFound = found->FindChild(checkFunc);
            auto *origin = found->OriginalNode() != nullptr ? found->OriginalNode() : found;
            if (nestedFound == nullptr && origin->IsIdentifier()) {
                return found;
            }
            found = nestedFound;
        }
    }
    return found;
}

Position TransSourcePositionToPosition(lexer::SourcePosition sourcePos)
{
    return Position(sourcePos.line, sourcePos.index);
}

std::string FormatStringFromArgs(const std::string &textStr,
                                 const std::vector<std::string> &args = std::vector<std::string>())
{
    std::stringstream ss;
    size_t pos = 0;
    size_t start = 0;
    while ((pos = textStr.find_first_of('{', start)) != std::string::npos) {
        ss << textStr.substr(start, pos - start);
        size_t end = textStr.find('}', pos);
        if (end == std::string::npos) {
            ss << textStr.substr(pos);
            break;
        }
        std::string placeholder = textStr.substr(pos, end - pos + 1);
        std::string indexStr = placeholder.substr(1, placeholder.length() - 2);
        try {
            int index = std::stoi(indexStr);
            if (index >= 0 && index < static_cast<int>(args.size())) {
                ss << args.at(index);
            } else {
                ss << placeholder;
            }
        } catch (const std::out_of_range &e) {
            ss << placeholder;
        } catch (const std::invalid_argument &e) {
            ss << placeholder;
        }
        start = end + 1;
    }
    ss << textStr.substr(start);

    return ss.str();
}

FileDiagnostic CreateFileDiagnostic(es2panda_AstNode *node, Range span, Diagnostic diagnostic,
                                    const std::vector<std::string> &args = std::vector<std::string>())
{
    if (!args.empty()) {
        std::string newMessageStr = FormatStringFromArgs(diagnostic.message_, args);
        diagnostic.message_ = newMessageStr;
    }
    FileDiagnostic fileDiagnostic(node, diagnostic, span.start, span.end);
    return fileDiagnostic;
}

Range GetErrorRangeForNode(ir::AstNode *node, es2panda_Context *context)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    // The line and col should start from 1 istead of 0
    auto index = lexer::LineIndex(ctx->parserProgram->SourceCode());
    auto sourceStartLocation = index.GetLocation(node->Range().start);
    auto sourceEndLocation = index.GetLocation(node->Range().end);
    Position posStart(sourceStartLocation.line, sourceStartLocation.col);
    Position posEnd(sourceEndLocation.line, sourceEndLocation.col);
    return Range(posStart, posEnd);
}

FileDiagnostic CreateDiagnosticForNode(es2panda_AstNode *node, Diagnostic diagnostic, es2panda_Context *context,
                                       const std::vector<std::string> &args)
{
    auto span = diagnostic.range_;
    // Only genereate range when original range is invalid
    if (span.start.character_ <= 0 || span.end.character_ <= 0 || span.start.line_ <= 0 || span.end.line_ <= 0) {
        span = GetErrorRangeForNode(reinterpret_cast<ir::AstNode *>(node), context);
    }
    auto res = CreateFileDiagnostic(node, span, std::move(diagnostic), args);
    return res;
}

bool IsToken(const ir::AstNode *node)
{
    /**
     * True if node is of some token node.
     * For example, this is true for an IDENTIFIER or NUMBER_LITERAL but not for BLOCK_STATEMENT or CallExpression.
     * Keywords like "if" and "of" exist as TOKEN_TYPE and cannot be recognized as AstNode, so returning nodes like
     * IfKeyword or OfKeyword is not supported.
     */
    return node->Type() == ir::AstNodeType::BIGINT_LITERAL || node->Type() == ir::AstNodeType::BOOLEAN_LITERAL ||
           node->Type() == ir::AstNodeType::CHAR_LITERAL || node->Type() == ir::AstNodeType::IDENTIFIER ||
           node->Type() == ir::AstNodeType::NULL_LITERAL || node->Type() == ir::AstNodeType::UNDEFINED_LITERAL ||
           node->Type() == ir::AstNodeType::NUMBER_LITERAL || node->Type() == ir::AstNodeType::REGEXP_LITERAL ||
           node->Type() == ir::AstNodeType::STRING_LITERAL || node->Type() == ir::AstNodeType::TS_NUMBER_KEYWORD ||
           node->Type() == ir::AstNodeType::TS_ANY_KEYWORD || node->Type() == ir::AstNodeType::TS_BOOLEAN_KEYWORD ||
           node->Type() == ir::AstNodeType::TS_VOID_KEYWORD || node->Type() == ir::AstNodeType::TS_UNDEFINED_KEYWORD ||
           node->Type() == ir::AstNodeType::TS_UNKNOWN_KEYWORD || node->Type() == ir::AstNodeType::TS_OBJECT_KEYWORD ||
           node->Type() == ir::AstNodeType::TS_BIGINT_KEYWORD || node->Type() == ir::AstNodeType::TS_NEVER_KEYWORD ||
           node->Type() == ir::AstNodeType::TS_NULL_KEYWORD || node->Type() == ir::AstNodeType::TEMPLATE_ELEMENT ||
           node->Type() == ir::AstNodeType::EMPTY_STATEMENT;
}

bool IsNonWhitespaceToken(const ir::AstNode *node)
{
    return IsToken(node);
}

bool NodeHasTokens(const ir::AstNode *node)
{
    return node->Start().index != node->End().index;
}

bool IsTokenRangeValid(const ir::AstNode *node)
{
    return node->Start().index != 0 || node->End().index != 0;
}

bool IsETSImportClause(const ir::AstNode *node)
{
    if (!node->IsETSImportDeclaration()) {
        return false;
    }
    auto import = node->AsETSImportDeclaration();
    // Because after parser, the code "import" will be transformed into "import "ERROR_LITERAL" from "ERROR_LITERAL"".
    // To avoid only entering "import" leads to the completion of the "from" keyword.
    if (import->Specifiers().size() == 1) {
        auto specifier = import->Specifiers()[0];
        if (specifier->IsImportDefaultSpecifier() &&
            specifier->AsImportDefaultSpecifier()->Local()->Name().Is(ERROR_LITERAL)) {
            return false;
        }
    }
    return true;
}

ir::AstNode *FindRightmostChildNodeWithTokens(const std::vector<ir::AstNode *> &nodes, int exclusiveStartPosition)
{
    for (int i = exclusiveStartPosition - 1; i >= 0; --i) {
        if (NodeHasTokens(nodes[i])) {
            return nodes[i];
        }
    }
    return nullptr;
}

std::vector<ir::AstNode *> GetChildren(const ir::AstNode *node)
{
    std::vector<ir::AstNode *> children {};
    if (node->Type() == ir::AstNodeType::ETS_MODULE) {
        // ETS_MODULE is the root node, need to get the definition of global class
        auto classNode = node->FindChild([](ir::AstNode *child) { return child->IsClassDeclaration(); });
        if (classNode != nullptr) {
            auto globalClass = classNode->AsClassDeclaration();
            node = globalClass->Definition();
        }
    }
    node->Iterate([&children](ir::AstNode *child) { children.push_back(child); });
    return children;
}

ir::AstNode *FindRightmostToken(const ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }
    if (IsNonWhitespaceToken(node)) {
        return const_cast<ir::AstNode *>(node);
    }
    auto children = GetChildren(node);
    if (children.empty()) {
        return const_cast<ir::AstNode *>(node);
    }
    auto candidate = FindRightmostChildNodeWithTokens(children, children.size());
    return FindRightmostToken(candidate);
}

ir::AstNode *FindNodeBeforePosition(const std::vector<ir::AstNode *> &children, size_t pos)
{
    if (children.empty()) {
        return nullptr;
    }
    size_t left = 0;
    size_t right = children.size() - 1;
    size_t mid = 0;
    while (left <= right) {
        mid = left + ((right - left) >> 1U);
        if (pos < children[mid]->End().index) {
            if (mid == 0 || pos >= children[mid - 1]->End().index) {
                break;
            }
            right = mid - 1;
        } else {
            left = mid + 1;
        }
    }
    return FindRightmostChildNodeWithTokens(children, mid);
}

static ir::AstNode *RefineFoundByModuleStatements(const ir::AstNode *startNode, size_t pos,
                                                  const ir::NodePredicate &checkFunc, ir::AstNode *found)
{
    if (!startNode->IsETSModule()) {
        return found;
    }
    for (auto *stmt : startNode->AsETSModule()->Statements()) {
        auto *stmtMatch = stmt->FindChild(checkFunc);
        if (stmtMatch == nullptr || stmtMatch->Start().index > pos || stmtMatch->End().index < pos) {
            continue;
        }
        if (found == nullptr) {
            found = stmtMatch;
            continue;
        }
        auto foundWidth = found->End().index - found->Start().index;
        auto stmtWidth = stmtMatch->End().index - stmtMatch->Start().index;
        if (stmtWidth < foundWidth) {
            found = stmtMatch;
        }
    }
    return found;
}

ir::AstNode *FindPrecedingToken(const size_t pos, const ir::AstNode *startNode)
{
    auto *startProgram = startNode->Range().start.Program();
    auto checkFunc = [&pos, &startProgram](ir::AstNode *node) {
        auto *program = node->Range().start.Program();
        if (startProgram != nullptr && (program == nullptr || program != startProgram)) {
            return false;
        }
        // Use half-open interval for non-token nodes; allow token end-boundary hit.
        if (IsToken(node)) {
            return node->Start().index <= pos && pos <= node->End().index;
        }
        return node->Start().index <= pos && pos < node->End().index;
    };
    auto found = startNode->FindChild(checkFunc);
    found = RefineFoundByModuleStatements(startNode, pos, checkFunc, found);
    if (found != nullptr) {
        auto nestedFound = found->FindChild(checkFunc);
        while (nestedFound != nullptr) {
            // try to find the minimum node that embraces position
            found = nestedFound;
            nestedFound = found->FindChild(checkFunc);
        }

        // position is 0, found does not has any tokens
        if (!IsTokenRangeValid(found)) {
            return nullptr;
        }
        // could return token after '.' of 'cls.ERROR_LITERAL'
        if (!NodeHasTokens(found)) {
            return found;
        }

        if (IsNonWhitespaceToken(found)) {
            return found;
        }
        if (IsETSImportClause(found)) {
            return found;
        }

        // found embraces the position, but none of its children do
        // (ie: in a comment or whitespace preceding `child node`)
        auto children = GetChildren(found);
        auto candidate = FindNodeBeforePosition(children, pos);
        return FindRightmostToken(candidate);
    }

    // position is in the global scope but not 0, found will be nullptr.
    auto children = GetChildren(startNode);
    auto candidate = FindNodeBeforePosition(children, pos);
    return FindRightmostToken(candidate);
}

ir::AstNode *GetOriginalNode(ir::AstNode *astNode)
{
    while (astNode != nullptr && astNode->OriginalNode() != nullptr) {
        astNode = astNode->OriginalNode();
    }
    return astNode;
}

checker::VerifiedType GetTypeOfSymbolAtLocation(checker::ETSChecker *checker, ir::AstNode *astNode)
{
    ES2PANDA_ASSERT(astNode);
    auto originalNode = GetOriginalNode(astNode);
    ES2PANDA_ASSERT(originalNode != nullptr);
    return originalNode->Check(checker);
}

std::string ReplaceQuotation(ark::es2panda::util::StringView strView)
{
    std::string str = std::string {strView};
    str.erase(std::remove(str.begin(), str.end(), '\"'), str.end());
    str.erase(std::remove(str.begin(), str.end(), '\''), str.end());
    return str;
}

static std::string GetCurrentTokenValueFromLexer(es2panda_Context *context, ark::es2panda::util::StringView source,
                                                 size_t position)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto parserContext = parser::ParserContext(ctx->parserProgram, parser::ParserStatus::NO_OPTS);
    auto lexer = InitLexer(context, &parserContext);
    lexer->NextToken();
    while (lexer->GetToken().Type() != lexer::TokenType::EOS) {
        auto currentToken = lexer->GetToken();
        if (currentToken.Start().index <= position && position <= currentToken.End().index) {
            return ReplaceQuotation(source.Substr(currentToken.Start().index, position));
        }
        if (position < currentToken.Start().index) {
            break;
        }
        lexer->NextToken();
    }
    return "";
}

std::string GetCurrentTokenValueImpl(es2panda_Context *context, size_t position, ir::AstNode *preceding)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto program = ctx->parserProgram;
    if (preceding == nullptr) {
        return GetCurrentTokenValueFromLexer(context, program->SourceCode(), position);
    }

    auto *node = preceding;
    if (node == nullptr) {
        return "";
    }

    auto token = ReplaceQuotation(program->SourceCode().substr(node->Start().index, position - node->Start().index));
    if (!token.empty()) {
        return token;
    }

    return "";
}

ir::AstNode *FindLeftToken(const size_t pos, const std::vector<ir::AstNode *> &nodes)
{
    int left = 0;
    int right = nodes.size() - 1;
    ir::AstNode *result = nullptr;
    while (left <= right) {
        int mid = left + (right - left) / 2;
        if (nodes[mid]->End().index <= pos) {
            result = nodes[mid];
            left = mid + 1;
        } else {
            right = mid - 1;
        }
    }
    return result;
}

ir::AstNode *FindRightToken(const size_t pos, const std::vector<ir::AstNode *> &nodes)
{
    int left = 0;
    int right = nodes.size() - 1;
    ir::AstNode *result = nullptr;
    while (left <= right) {
        int mid = left + (right - left) / 2;
        if (nodes[mid]->Start().index > pos) {
            result = nodes[mid];
            right = mid - 1;
        } else {
            left = mid + 1;
        }
    }
    return result;
}

void GetRangeOfCommentFromContext(std::string const &sourceCode, size_t leftPos, size_t rightPos, size_t pos,
                                  CommentRange *result)
{
    constexpr size_t BLOCK_COMMENT_START_LENGTH = 2;
    std::vector<CommentRange> commentRanges;
    size_t startIndex = 0;
    while (startIndex < sourceCode.size()) {
        size_t blockCommentStart = sourceCode.find("/*", startIndex);
        size_t lineCommentStart = sourceCode.find("//", startIndex);
        if (blockCommentStart == std::string::npos && lineCommentStart == std::string::npos) {
            break;
        }
        if (blockCommentStart < lineCommentStart || lineCommentStart == std::string::npos) {
            if (blockCommentStart > rightPos) {
                break;
            }
            size_t blockCommentEnd = sourceCode.find("*/", blockCommentStart + BLOCK_COMMENT_START_LENGTH);
            if (blockCommentEnd == std::string::npos) {
                break;
            }
            commentRanges.emplace_back(
                CommentRange(blockCommentStart, blockCommentEnd + BLOCK_COMMENT_START_LENGTH, CommentKind::MULTI_LINE));
            startIndex = blockCommentEnd + BLOCK_COMMENT_START_LENGTH;
            continue;
        }
        if (lineCommentStart > rightPos) {
            break;
        }
        size_t lineCommentEnd = sourceCode.find('\n', lineCommentStart);
        if (lineCommentEnd == std::string::npos) {
            lineCommentEnd = sourceCode.size();
        }
        commentRanges.emplace_back(CommentRange(lineCommentStart, lineCommentEnd, CommentKind::SINGLE_LINE));
        startIndex = lineCommentEnd;
    }
    for (const auto &range : commentRanges) {
        if (range.pos_ <= pos && range.end_ >= pos && range.pos_ >= leftPos && range.end_ <= rightPos) {
            result->pos_ = range.pos_;
            result->kind_ = range.kind_;
            result->end_ = range.end_;
            break;
        }
    }
}

void GetRangeOfEnclosingComment(es2panda_Context *context, size_t pos, CommentRange *result)
{
    auto touchingNode = GetTouchingToken(context, pos, false);
    if (touchingNode != nullptr && IsToken(touchingNode)) {
        return;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto ast = reinterpret_cast<ir::AstNode *>(ctx->parserProgram->Ast());
    ir::AstNode *parent = touchingNode != nullptr ? touchingNode : ast;
    auto children = GetChildren(parent);
    std::sort(children.begin(), children.end(), [](ir::AstNode *a, ir::AstNode *b) {
        if (a->Start().index < b->Start().index) {
            return true;
        }
        if (a->Start().index == b->Start().index) {
            return a->End().index < b->End().index;
        }
        return false;
    });
    ir::AstNode *leftToken = FindLeftToken(pos, children);
    ir::AstNode *rightToken = FindRightToken(pos, children);
    size_t leftPos = leftToken != nullptr ? leftToken->End().index : parent->Start().index;
    size_t rightPos = rightToken != nullptr ? rightToken->Start().index : parent->End().index;
    std::string sourceCode(ctx->parserProgram->SourceCode());
    GetRangeOfCommentFromContext(sourceCode, leftPos, rightPos, pos, result);
}

void RemoveFromFiles(std::vector<std::string> &files, const std::vector<std::string> &autoGenerateFolders)
{
    auto rm = [&autoGenerateFolders](const std::string &file) {
        return std::any_of(autoGenerateFolders.begin(), autoGenerateFolders.end(),
                           [&file](const std::string &folder) { return file.find(folder) != std::string::npos; });
    };

    files.erase(std::remove_if(files.begin(), files.end(), rm), files.end());
    if (files.empty()) {
        return;
    }
}

void SaveNode(ir::AstNode *node, public_lib::Context *ctx, ReferenceLocationList *result)
{
    auto uri = ctx->sourceFileName;
    auto start = node->Range().start.index;
    auto end = node->Range().end.index;
    auto accessKind = node->IsReadonly() ? AccessKind::READ : AccessKind::WRITE;
    auto isDefinition = node->IsClassDefinition() && node->IsMethodDefinition();
    auto isImport = node->IsImportDeclaration();
    auto ref = ReferenceLocation {uri, start, end, isDefinition, accessKind, isImport};
    auto it =
        std::find_if(result->referenceLocation.begin(), result->referenceLocation.end(),
                     [&](const ReferenceLocation &loc) { return (loc.uri == ref.uri) && (loc.start == ref.start); });
    if (it == result->referenceLocation.end()) {
        result->referenceLocation.push_back(ref);
    }
}

ir::AstNode *GetIdentifier(ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }
    auto find = node->OriginalNode() == nullptr ? node : node->OriginalNode();
    if (find != nullptr && !find->IsIdentifier()) {
        find = node->FindChild([](ir::AstNode *node1) {
            return node1->IsIdentifier() || (node1->OriginalNode() != nullptr && node1->OriginalNode()->IsIdentifier());
        });
        if (find == nullptr) {
            return nullptr;
        }
    }
    if (find != nullptr) {
        find = find->OriginalNode() == nullptr ? find : find->OriginalNode();
    }
    return find;
}

ark::es2panda::varbinder::Variable *ResolveIdentifier(const ark::es2panda::ir::Identifier *ident)
{
    if (ident->Variable() != nullptr) {
        return ident->Variable();
    }

    static constexpr ark::es2panda::varbinder::ResolveBindingOptions OPTION =
        ark::es2panda::varbinder::ResolveBindingOptions::ALL_DECLARATION |
        ark::es2panda::varbinder::ResolveBindingOptions::ALL_VARIABLES;

    ark::es2panda::varbinder::Scope *scope = ark::es2panda::compiler::NearestScope(ident);
    if (scope == nullptr) {
        return nullptr;
    }
    do {
        ark::es2panda::varbinder::Variable *res = scope->Find(ident->Name(), OPTION).variable;
        if (res != nullptr && res->GetScope() != nullptr && res->Declaration() != nullptr) {
            auto *declNode = res->Declaration()->Node();
            auto *scopeNode = res->GetScope()->Node();
            auto *identParent = ident->Parent();

            if ((identParent != nullptr && identParent->IsMemberExpression()) || !declNode->IsClassProperty() ||
                !scopeNode->IsClassDefinition() ||
                (scopeNode->IsClassDefinition() && scopeNode->AsClassDefinition()->IsGlobal())) {
                return res;
            }
        }
        scope = scope->Parent();
    } while (scope != nullptr);

    return nullptr;
}

std::string GetIdentifierName(ir::AstNode *node)
{
    auto id = GetIdentifier(node);
    if (id == nullptr) {
        return "";
    }
    return std::string {id->AsIdentifier()->Name()};
}

static ir::AstNode *ResolveOwnerFromSignature(checker::Signature *signature)
{
    if (signature == nullptr) {
        return nullptr;
    }
    if (signature->HasFunction()) {
        ir::AstNode *declNode = signature->Function();
        while (declNode != nullptr && !declNode->IsMethodDefinition()) {
            declNode = declNode->Parent();
        }
        return GetIdentifier(declNode != nullptr ? declNode : signature->Function());
    }
    if (auto *ownerVar = signature->OwnerVar(); ownerVar != nullptr && ownerVar->Declaration() != nullptr) {
        return GetIdentifier(ownerVar->Declaration()->Node());
    }
    return nullptr;
}

static ir::AstNode *ResolveOwnerFromSyntheticMethodVar(const ir::Identifier *ident, varbinder::Variable *var)
{
    if (ident == nullptr || var == nullptr) {
        return nullptr;
    }
    const ir::AstNode *parent = ident->Parent();
    const ir::CallExpression *callExpr = nullptr;
    if (parent != nullptr && parent->IsCallExpression() && parent->AsCallExpression()->Callee() == ident) {
        callExpr = parent->AsCallExpression();
    } else if (parent != nullptr && parent->IsMemberExpression() && parent->AsMemberExpression()->Property() == ident &&
               parent->Parent() != nullptr && parent->Parent()->IsCallExpression() &&
               parent->Parent()->AsCallExpression()->Callee() == parent) {
        callExpr = parent->Parent()->AsCallExpression();
    }
    if (callExpr != nullptr) {
        if (auto *owner = ResolveOwnerFromSignature(callExpr->Signature()); owner != nullptr) {
            return owner;
        }
    }
    if (auto *tsType = var->TsType(); tsType != nullptr && tsType->IsETSFunctionType()) {
        for (auto *signature : tsType->AsETSFunctionType()->CallSignaturesOfMethodOrArrow()) {
            if (auto *owner = ResolveOwnerFromSignature(signature); owner != nullptr) {
                return owner;
            }
        }
    }
    return nullptr;
}

ir::AstNode *GetOwner(ir::AstNode *node)
{
    auto id = GetIdentifier(node);
    if (id == nullptr) {
        return nullptr;
    }
    auto var = ResolveIdentifier(id->AsIdentifier());
    if (var == nullptr) {
        return nullptr;
    }
    if (var->Declaration() != nullptr) {
        return GetIdentifier(var->Declaration()->Node());
    }
    return ResolveOwnerFromSyntheticMethodVar(id->AsIdentifier(), var);
}

std::string GetOwnerId(ir::AstNode *node)
{
    auto owner = GetOwner(node);
    if (owner == nullptr) {
        return "";
    }
    return owner->DumpJSON();
}

// convert from es2panda error type to LSP severity
DiagnosticSeverity GetSeverity(util::DiagnosticType errorType)
{
    ES2PANDA_ASSERT(errorType != util::DiagnosticType::INVALID);
    if (errorType == util::DiagnosticType::WARNING || errorType == util::DiagnosticType::PLUGIN_WARNING) {
        return DiagnosticSeverity::Warning;
    }
    if (errorType == util::DiagnosticType::SYNTAX || errorType == util::DiagnosticType::SEMANTIC ||
        errorType == util::DiagnosticType::FATAL || errorType == util::DiagnosticType::ARKTS_CONFIG_ERROR ||
        errorType == util::DiagnosticType::PLUGIN_ERROR) {
        return DiagnosticSeverity::Error;
    }
    throw std::runtime_error("Unknown error type!");
}

// Temp design only support UI Plugin Diag.
int CreateCodeForDiagnostic(const util::DiagnosticBase *error)
{
    const int uiCode = 4000;
    if (error->Type() == util::DiagnosticType::PLUGIN_ERROR || error->Type() == util::DiagnosticType::PLUGIN_WARNING) {
        return uiCode;
    }
    auto code = static_cast<const util::Diagnostic *>(error)->GetId();
    return static_cast<int>(error->Type()) * codefixes::DiagnosticCode::DIAGNOSTIC_CODE_MULTIPLIER + code;
}

std::variant<int, std::string> GetDiagnosticData(const util::DiagnosticBase &error)
{
    const auto type = error.Type();
    const auto id = error.GetId();
    if (type == util::DiagnosticType::WARNING &&
        (id == diagnostic::UNREACHABLE_STMT.Id() || id == diagnostic::UNUSED_SYMBOL.Id())) {
        return std::string("unusedSymbol");
    }

    if ((type == util::DiagnosticType::WARNING &&
         (id == diagnostic::DEPRECATED_PUBLIC_API.Id() || id == diagnostic::PACKAGE_DEPRECATED_WARNING.Id())) ||
        (type == util::DiagnosticType::SEMANTIC &&
         (id == diagnostic::AWAIT_IN_NON_ASYNC_DEPRECATED.Id() || id == diagnostic::MULTI_CATCH_DEPRECATED.Id()))) {
        return std::string("depreciatedSymbol");
    }

    if (type == util::DiagnosticType::SEMANTIC &&
        (id == diagnostic::DUPLICATE_ACCESSOR.Id() || id == diagnostic::DUPLICATE_OVERLOADED_NAME.Id() ||
         id == diagnostic::DUPLICATE_TYPE_PARAM.Id() || id == diagnostic::EXCEPTION_REDECLARATION.Id() ||
         id == diagnostic::ID_REDECLARED.Id() || id == diagnostic::INTERFACE_REDECLARED.Id() ||
         id == diagnostic::OBJ_LIT_PROPERTY_REDECLARATION.Id() || id == diagnostic::VARIABLE_REDECLARED.Id())) {
        return std::string("redeclareSymbol");
    }

    return {};
}

constexpr size_t DOUBLE_CHAR_TOKEN_LENGTH = 2;

struct ExportRangeScanState {
    size_t endPos;
    size_t braceDepth = 0;
    bool inSingleQuote = false;
    bool inDoubleQuote = false;
    bool inTemplateString = false;
    bool inLineComment = false;
    bool inBlockComment = false;
    bool isEscaped = false;
    bool shouldStop = false;
};

static char CharAtOrNull(const std::string &sourceCode, size_t pos)
{
    return pos < sourceCode.size() ? sourceCode[pos] : '\0';
}

static void SkipCurrentChar(ExportRangeScanState &state)
{
    state.endPos++;
}

static void SkipDoubleCharToken(ExportRangeScanState &state)
{
    state.endPos += DOUBLE_CHAR_TOKEN_LENGTH;
}

static bool HandleExportRangeCommentState(const std::string &sourceCode, ExportRangeScanState &state)
{
    auto current = CharAtOrNull(sourceCode, state.endPos);
    auto next = CharAtOrNull(sourceCode, state.endPos + 1);
    if (state.inLineComment) {
        state.inLineComment = current != '\n' && current != '\r';
        SkipCurrentChar(state);
        return true;
    }
    if (!state.inBlockComment) {
        return false;
    }
    if (current == '*' && next == '/') {
        state.inBlockComment = false;
        SkipDoubleCharToken(state);
        return true;
    }
    SkipCurrentChar(state);
    return true;
}

static bool HandleExportRangeStringState(const std::string &sourceCode, ExportRangeScanState &state)
{
    if (!state.inSingleQuote && !state.inDoubleQuote && !state.inTemplateString) {
        return false;
    }
    auto current = CharAtOrNull(sourceCode, state.endPos);
    if (state.isEscaped) {
        state.isEscaped = false;
    } else if (current == '\\') {
        state.isEscaped = true;
    } else if ((state.inSingleQuote && current == '\'') || (state.inDoubleQuote && current == '"') ||
               (state.inTemplateString && current == '`')) {
        state.inSingleQuote = false;
        state.inDoubleQuote = false;
        state.inTemplateString = false;
    }
    SkipCurrentChar(state);
    return true;
}

static void HandleExportRangeToken(const std::string &sourceCode, ExportRangeScanState &state)
{
    auto current = CharAtOrNull(sourceCode, state.endPos);
    auto next = CharAtOrNull(sourceCode, state.endPos + 1);
    if (current == '/' && (next == '/' || next == '*')) {
        if (state.braceDepth == 0) {
            state.shouldStop = true;
            return;
        }
        state.inLineComment = next == '/';
        state.inBlockComment = next == '*';
        SkipDoubleCharToken(state);
        return;
    }
    if (current == '\'') {
        state.inSingleQuote = true;
    } else if (current == '"') {
        state.inDoubleQuote = true;
    } else if (current == '`') {
        state.inTemplateString = true;
    } else if (current == '{') {
        state.braceDepth++;
    } else if (current == '}' && state.braceDepth > 0) {
        state.braceDepth--;
    } else if (state.braceDepth == 0 && (current == ';' || current == '\n' || current == '\r')) {
        state.shouldStop = true;
    }
    if (!state.shouldStop) {
        SkipCurrentChar(state);
    }
}

static size_t FindExportRangeEnd(const std::string &sourceCode, size_t keywordPos)
{
    ExportRangeScanState state {keywordPos};
    while (state.endPos < sourceCode.size() && !state.shouldStop) {
        if (HandleExportRangeCommentState(sourceCode, state) || HandleExportRangeStringState(sourceCode, state)) {
            continue;
        }
        HandleExportRangeToken(sourceCode, state);
    }
    return state.endPos;
}

static size_t TrimTrailingHorizontalSpaces(const std::string &sourceCode, size_t rangeStart, size_t rangeEnd)
{
    while (rangeEnd > rangeStart && (sourceCode[rangeEnd - 1] == ' ' || sourceCode[rangeEnd - 1] == '\t')) {
        rangeEnd--;
    }
    return rangeEnd;
}

static size_t IncludeSemicolonIfPresent(const std::string &sourceCode, size_t endPos)
{
    while (endPos < sourceCode.size() && (sourceCode[endPos] == ' ' || sourceCode[endPos] == '\t')) {
        endPos++;
    }
    return endPos < sourceCode.size() && sourceCode[endPos] == ';' ? endPos + 1 : endPos;
}

static bool IsForbiddenAnyTypeDiagnostic(int code)
{
    constexpr auto forbiddenAnyTypeCodes = codefixes::FIX_FORBIDDEN_ANY_TYPE.GetSupportedCodeNumbers();
    return std::find(forbiddenAnyTypeCodes.begin(), forbiddenAnyTypeCodes.end(), code) != forbiddenAnyTypeCodes.end();
}

static bool IsTypeNodeKind(const ir::AstNode *node)
{
    if (node == nullptr) {
        return false;
    }

    switch (node->Type()) {
        case ir::AstNodeType::ETS_PRIMITIVE_TYPE:
        case ir::AstNodeType::ETS_TYPE_REFERENCE:
        case ir::AstNodeType::ETS_TYPE_REFERENCE_PART:
        case ir::AstNodeType::ETS_UNION_TYPE:
        case ir::AstNodeType::TS_ANY_KEYWORD:
        case ir::AstNodeType::TS_ARRAY_TYPE:
        case ir::AstNodeType::TS_UNION_TYPE:
            return true;
        default:
            return false;
    }
}

static const ir::TypeNode *GetTypeRangeNode(const ir::AstNode *node)
{
    if (node == nullptr || !IsTypeNodeKind(node)) {
        return nullptr;
    }

    if (node->IsETSTypeReference()) {
        auto *part = node->AsETSTypeReference()->Part();
        if (part != nullptr && part->Name() != nullptr && part->Name()->IsIdentifier()) {
            return static_cast<const ir::TypeNode *>(part);
        }
    }

    return static_cast<const ir::TypeNode *>(node);
}

static const ir::TypeNode *GetOriginalArrayElementType(const ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }

    const auto *origin = node->OriginalNode();
    if (origin != nullptr && IsTypeNodeKind(origin) && !origin->IsTSArrayType()) {
        return GetTypeRangeNode(origin);
    }
    if (origin != nullptr && origin->IsTSArrayType()) {
        return origin->AsTSArrayType()->ElementType();
    }

    return GetOriginalArrayElementType(node->Parent());
}

static const ir::TypeNode *FindOriginalArrayElementTypeInSubtree(const ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }

    const auto *origin = node->OriginalNode();
    if (origin != nullptr && IsTypeNodeKind(origin) && !origin->IsTSArrayType()) {
        return GetTypeRangeNode(origin);
    }

    const ir::TypeNode *result = nullptr;
    node->Iterate([&result](const ir::AstNode *child) {
        if (result == nullptr) {
            result = FindOriginalArrayElementTypeInSubtree(child);
        }
    });
    return result;
}

static bool IsArrayTypeSearchBoundary(const ir::AstNode *node)
{
    if (node == nullptr) {
        return false;
    }

    switch (node->Type()) {
        case ir::AstNodeType::VARIABLE_DECLARATOR:
        case ir::AstNodeType::CLASS_PROPERTY:
        case ir::AstNodeType::ETS_PARAMETER_EXPRESSION:
        case ir::AstNodeType::TS_AS_EXPRESSION:
        case ir::AstNodeType::TS_TYPE_ALIAS_DECLARATION:
        case ir::AstNodeType::SCRIPT_FUNCTION:
            return true;
        default:
            return false;
    }
}

static const ir::TypeNode *FindOriginalArrayElementTypeAround(const ir::AstNode *node)
{
    for (auto *current = node; current != nullptr; current = current->Parent()) {
        auto *elementType = FindOriginalArrayElementTypeInSubtree(current);
        if (elementType != nullptr) {
            return elementType;
        }
        if (IsArrayTypeSearchBoundary(current)) {
            break;
        }
    }
    return nullptr;
}

static std::optional<size_t> FindAnyAtPosition(std::string_view sourceCode, size_t pos)
{
    constexpr std::string_view anyText = "any";
    if (pos + anyText.size() <= sourceCode.size() && sourceCode.substr(pos, anyText.size()) == anyText) {
        return pos;
    }
    if (pos > 0 && pos - 1 + anyText.size() <= sourceCode.size() &&
        sourceCode.substr(pos - 1, anyText.size()) == anyText) {
        return pos - 1;
    }
    return std::nullopt;
}

// Find the export statement range from source code for duplicate export diagnostics.
// Searches backward from pos for "export" keyword and forward to the statement boundary.
static bool GetExportRangeFromSource(const std::string &sourceCode, size_t pos, size_t &rangeStart, size_t &rangeEnd)
{
    auto keywordPos = sourceCode.rfind("export", pos);
    if (keywordPos == std::string::npos || keywordPos > pos) {
        return false;
    }
    rangeStart = keywordPos;
    auto endPos = FindExportRangeEnd(sourceCode, keywordPos);
    auto semicolonEnd = IncludeSemicolonIfPresent(sourceCode, endPos);
    rangeEnd = semicolonEnd != endPos ? semicolonEnd : TrimTrailingHorizontalSpaces(sourceCode, rangeStart, endPos);
    return true;
}

struct DiagnosticSourceInfo {
    lexer::SourceLocation start;
    lexer::SourceLocation end;
    std::string source;
};

static DiagnosticSourceInfo EmptyDiagnosticSourceInfo(const public_lib::Context *ctx, const util::DiagnosticBase &error)
{
    auto location = lexer::SourceLocation(error.Line(), error.Offset(), ctx->parserProgram);
    return {location, location, ""};
}

static DiagnosticSourceInfo DiagnosticSourceInfoFromRange(const public_lib::Context *ctx, const lexer::LineIndex &index,
                                                          const lexer::SourceRange &range, std::string source)
{
    auto startLocation = index.GetLocation(range.start);
    auto endLocation = index.GetLocation(range.end);
    return {lexer::SourceLocation(startLocation.line, startLocation.col, ctx->parserProgram),
            lexer::SourceLocation(endLocation.line, endLocation.col, ctx->parserProgram), std::move(source)};
}

static DiagnosticSourceInfo DiagnosticSourceInfoFromOffsets(const public_lib::Context *ctx,
                                                            const lexer::LineIndex &index, size_t start, size_t end,
                                                            std::string source)
{
    auto [startLine, startCol] = index.GetLocation(start);
    auto [endLine, endCol] = index.GetLocation(end);
    return {lexer::SourceLocation(startLine, startCol, ctx->parserProgram),
            lexer::SourceLocation(endLine, endCol, ctx->parserProgram), std::move(source)};
}

static DiagnosticSourceInfo DiagnosticSourceInfoFromToken(const public_lib::Context *ctx, const lexer::LineIndex &index,
                                                          const ir::AstNode *token, const util::DiagnosticBase &error)
{
    if (token == nullptr) {
        return EmptyDiagnosticSourceInfo(ctx, error);
    }

    return DiagnosticSourceInfoFromRange(ctx, index, token->Range(), token->DumpEtsSrc());
}

static std::optional<DiagnosticSourceInfo> TryGetDuplicateExportSourceInfo(const public_lib::Context *ctx,
                                                                           const lexer::LineIndex &index, size_t offset)
{
    auto sourceCode = std::string(ctx->parserProgram->SourceCode());
    size_t rangeStart = 0;
    size_t rangeEnd = 0;
    if (!GetExportRangeFromSource(sourceCode, offset, rangeStart, rangeEnd)) {
        return std::nullopt;
    }

    return DiagnosticSourceInfoFromOffsets(ctx, index, rangeStart, rangeEnd,
                                           std::string(sourceCode.substr(rangeStart, rangeEnd - rangeStart)));
}

static std::optional<DiagnosticSourceInfo> TryGetForbiddenAnySourceInfo(const public_lib::Context *ctx,
                                                                        const lexer::LineIndex &index,
                                                                        const ir::AstNode *touchingToken, size_t offset)
{
    if (auto anyPos = FindAnyAtPosition(ctx->parserProgram->SourceCode(), offset); anyPos.has_value()) {
        constexpr size_t anyLength = 3;
        return DiagnosticSourceInfoFromOffsets(ctx, index, *anyPos, *anyPos + anyLength, "any");
    }

    const auto *elementType = GetOriginalArrayElementType(touchingToken);
    if (elementType == nullptr) {
        elementType = FindOriginalArrayElementTypeAround(touchingToken);
    }
    if (elementType == nullptr) {
        return std::nullopt;
    }

    return DiagnosticSourceInfoFromRange(ctx, index, elementType->Range(), elementType->DumpEtsSrc());
}

static DiagnosticSourceInfo GetDiagnosticSourceInfo(es2panda_Context *context, const util::DiagnosticBase &error,
                                                    int code)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto index = lexer::LineIndex(ctx->parserProgram->SourceCode());
    auto offset = index.GetOffset(lexer::SourceLocation(error.Line(), error.Offset(), ctx->parserProgram));
    auto touchingToken = GetTouchingToken(context, offset, false);
    constexpr int duplicateExportAliasesCode =
        static_cast<int>(util::DiagnosticType::WARNING) * codefixes::DiagnosticCode::DIAGNOSTIC_CODE_MULTIPLIER + 73;

    if (code == duplicateExportAliasesCode) {
        if (auto sourceInfo = TryGetDuplicateExportSourceInfo(ctx, index, offset); sourceInfo.has_value()) {
            return *sourceInfo;
        }
        return EmptyDiagnosticSourceInfo(ctx, error);
    }

    if (IsForbiddenAnyTypeDiagnostic(code)) {
        if (auto sourceInfo = TryGetForbiddenAnySourceInfo(ctx, index, touchingToken, offset); sourceInfo.has_value()) {
            return *sourceInfo;
        }
    }

    return DiagnosticSourceInfoFromToken(ctx, index, touchingToken, error);
}

Diagnostic CreateDiagnosticForError(es2panda_Context *context, const util::DiagnosticBase &error)
{
    auto code = CreateCodeForDiagnostic(&error);
    auto sourceInfo = GetDiagnosticSourceInfo(context, error, code);
    auto range =
        Range(Position(sourceInfo.start.line, sourceInfo.start.col), Position(sourceInfo.end.line, sourceInfo.end.col));
    auto severity = GetSeverity(error.Type());
    std::string message = error.Message();
    auto codeDescription = CodeDescription("test code description");
    auto tags = std::vector<DiagnosticTag>();
    auto relatedInformation = std::vector<DiagnosticRelatedInformation>();
    auto data = GetDiagnosticData(error);
    return Diagnostic(range, tags, relatedInformation, severity, code, message, codeDescription, sourceInfo.source,
                      data);
}

void MakeDiagnosticReferences(es2panda_Context *context, const util::DiagnosticStorage &diagnostics,
                              DiagnosticReferences &result)
{
    if (context == nullptr) {
        return;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    for (const auto &diagnostic : diagnostics) {
        if (ctx->sourceFileName == diagnostic->File()) {
            result.diagnostic.push_back(CreateDiagnosticForError(context, *diagnostic));
        }
    }
}

Diagnostic CreateDiagnosticWithoutFile(const util::DiagnosticBase &error)
{
    auto range = Range(Position(), Position());
    auto severity = GetSeverity(error.Type());
    auto code = 1;
    std::string message = error.Message();
    auto codeDescription = CodeDescription("test code description");
    auto tags = std::vector<DiagnosticTag>();
    auto relatedInformation = std::vector<DiagnosticRelatedInformation>();
    return Diagnostic(range, tags, relatedInformation, severity, code, message, codeDescription, "");
}

void GetGlobalDiagnostics(es2panda_Context *context, DiagnosticReferences &compilerOptionsDiagnostics)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    const auto &diagnostics = ctx->diagnosticEngine->GetDiagnosticStorage(util::DiagnosticType::FATAL);
    for (const auto &diagnostic : diagnostics) {
        if (diagnostic->File().empty()) {
            compilerOptionsDiagnostics.diagnostic.push_back(CreateDiagnosticWithoutFile(*diagnostic));
        } else {
            compilerOptionsDiagnostics.diagnostic.push_back(CreateDiagnosticForError(context, *diagnostic));
        }
    }
}

void GetOptionDiagnostics(es2panda_Context *context, DiagnosticReferences &compilerOptionsDiagnostics)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    const auto &diagnostics = ctx->diagnosticEngine->GetDiagnosticStorage(util::DiagnosticType::ARKTS_CONFIG_ERROR);
    for (const auto &diagnostic : diagnostics) {
        compilerOptionsDiagnostics.diagnostic.push_back(CreateDiagnosticWithoutFile(*diagnostic));
    }
}

size_t GetTokenPosOfNode(const ir::AstNode *astNode)
{
    ES2PANDA_ASSERT(astNode);

    return astNode->Start().index;
}

std::pair<ir::AstNode *, util::StringView> GetDefinitionAtPositionImpl(es2panda_Context *context, size_t pos)
{
    return GetDefinitionAtPositionImpl(context, pos, nullptr);
}

std::pair<ir::AstNode *, util::StringView> GetDefinitionAtPositionImpl(es2panda_Context *context, size_t pos,
                                                                       checker::ExportClosureResolver *resolver,
                                                                       varbinder::Variable **resolvedVariable)
{
    std::pair<ir::AstNode *, util::StringView> res;
    if (resolvedVariable != nullptr) {
        *resolvedVariable = nullptr;
    }
    auto node = GetTouchingTokenRightMatch(context, pos);
    if (node == nullptr) {
        return res;
    }
    if (node->IsCallExpression()) {
        auto *callee = node->AsCallExpression()->Callee();
        if (!callee->IsIdentifier()) {
            return res;
        }
        node = callee->AsIdentifier();
    }
    if (!node->IsIdentifier()) {
        return res;
    }
    res = {compiler::DeclarationFromIdentifier(node->AsIdentifier(), resolver, resolvedVariable),
           node->AsIdentifier()->Name()};
    return res;
}

std::string GetImportFilePath(es2panda_Context *context, size_t pos)
{
    const auto *node = GetTouchingTokenRightMatch(context, pos);
    const auto *parent = node == nullptr ? nullptr : node->Parent();
    if (parent == nullptr) {
        return {};
    }

    const ir::ETSImportDeclaration *importDecl = nullptr;
    if (parent->IsETSImportDeclaration()) {
        importDecl = parent->AsETSImportDeclaration();
    } else if (parent->IsETSReExportDeclaration()) {
        importDecl = parent->AsETSReExportDeclaration()->GetETSImportDeclarations();
    }
    if (importDecl == nullptr || importDecl->Source() != node) {
        return {};
    }
    return GetImportFilePath(importDecl->ImportInfo());
}

std::string GetImportFilePath(const util::ImportInfo &importInfo)
{
    if (importInfo.HasSpecifiedDeclPath() && !importInfo.ReferencesABC()) {
        return std::string(importInfo.DeclPath());
    }
    return std::string(importInfo.ResolvedSource());
}

std::vector<ir::AstNode *> RemoveRefDuplicates(const std::vector<ir::AstNode *> &nodes)
{
    auto hashFunc = [](const ir::AstNode *node) {
        return std::hash<int>()(node->Start().index) ^ std::hash<int>()(node->End().index);
    };
    auto equalFunc = [](const ir::AstNode *lhs, const ir::AstNode *rhs) {
        return lhs->Start().index == rhs->Start().index && lhs->End().index == rhs->End().index;
    };

    std::unordered_set<ir::AstNode *, decltype(hashFunc), decltype(equalFunc)> sets(nodes.size(), hashFunc, equalFunc);
    for (auto node : nodes) {
        sets.insert(node);
    }

    return std::vector<ir::AstNode *>(sets.begin(), sets.end());
}

void FindAllChildHelper(ir::AstNode *ast, const ir::NodePredicate &cb, std::vector<ir::AstNode *> &results)
{
    if (cb(ast)) {
        results.push_back(ast);
    }

    ast->Iterate([&results, cb](ir::AstNode *child) { FindAllChildHelper(child, cb, results); });
}

void FindAllChild(const ir::AstNode *ast, const ir::NodePredicate &cb, std::vector<ir::AstNode *> &results)
{
    ast->Iterate([&results, cb](ir::AstNode *child) { FindAllChildHelper(child, cb, results); });
}

ir::AstNode *FindAncestor(ir::AstNode *node, const ir::NodePredicate &cb)
{
    while (node != nullptr) {
        if (cb(node)) {
            return node;
        }
        node = node->Parent();
    }
    return node;
}

HighlightSpanKind GetHightlightSpanKind(ir::AstNode *identifierDeclaration, ir::Identifier *node)
{
    if (identifierDeclaration->Start().index == node->Start().index &&
        identifierDeclaration->End().index == node->End().index) {
        return HighlightSpanKind::WRITTEN_REFERENCE;
    }
    return HighlightSpanKind::REFERENCE;
}

static std::vector<HighlightSpan> MakeHighlightSpans(const std::vector<ir::AstNode *> &references,
                                                     const std::string &fileName, bool isPrimitive,
                                                     ir::AstNode *identifierDeclaration = nullptr)
{
    std::vector<HighlightSpan> highlightSpans;
    for (const auto &reference : references) {
        auto start = reference->Start().index;
        auto length = isPrimitive ? (reference->End().index - reference->Start().index)
                                  : reference->AsIdentifier()->Name().Length();
        TextSpan textSpan = {start, length};
        TextSpan contextSpan = {0, 0};
        auto kind = isPrimitive ? HighlightSpanKind::REFERENCE
                                : GetHightlightSpanKind(identifierDeclaration, reference->AsIdentifier());
        highlightSpans.emplace_back(fileName, false, textSpan, contextSpan, kind);
    }
    return highlightSpans;
}

static std::vector<HighlightSpan> MakeHighlightSpansFromIndexedReferences(const References &references,
                                                                          const std::string &fileName)
{
    std::vector<HighlightSpan> highlightSpans {};
    auto appendSpan = [&highlightSpans, &fileName](const std::string &spanFileName, size_t start, size_t length,
                                                   HighlightSpanKind kind) {
        if (spanFileName != fileName || length == 0) {
            return;
        }
        TextSpan textSpan = {start, length};
        TextSpan contextSpan = {0, 0};
        highlightSpans.emplace_back(fileName, false, textSpan, contextSpan, kind);
    };

    bool hasDefinition = !references.definitionInfo.fileName.empty();
    if (hasDefinition) {
        appendSpan(references.definitionInfo.fileName, references.definitionInfo.start,
                   references.definitionInfo.length, HighlightSpanKind::WRITTEN_REFERENCE);
    }
    for (const auto &refInfo : references.referenceInfos) {
        // The definition occurrence also stays in the reference list; the written-
        // reference span above already covers it, so the plain reference duplicate is
        // skipped.
        if (hasDefinition && refInfo.fileName == references.definitionInfo.fileName &&
            refInfo.start == references.definitionInfo.start && refInfo.length == references.definitionInfo.length) {
            continue;
        }
        appendSpan(refInfo.fileName, refInfo.start, refInfo.length, HighlightSpanKind::REFERENCE);
    }

    std::sort(highlightSpans.begin(), highlightSpans.end(), [](const HighlightSpan &lhs, const HighlightSpan &rhs) {
        if (lhs.textSpan_.start != rhs.textSpan_.start) {
            return lhs.textSpan_.start < rhs.textSpan_.start;
        }
        if (lhs.textSpan_.length != rhs.textSpan_.length) {
            return lhs.textSpan_.length < rhs.textSpan_.length;
        }
        return static_cast<int>(lhs.kind_) < static_cast<int>(rhs.kind_);
    });

    return highlightSpans;
}

static std::vector<ir::AstNode *> FindPrimitiveTypeReferences(ir::AstNode *ast, ir::PrimitiveType primitiveType)
{
    auto checkFunc = [&primitiveType](ir::AstNode *child) {
        return child->IsETSPrimitiveType() && child->AsETSPrimitiveType()->GetPrimitiveType() == primitiveType;
    };
    auto references = std::vector<ir::AstNode *>();
    FindAllChild(ast, checkFunc, references);

    auto uniqueReferences = RemoveRefDuplicates(references);

    std::sort(uniqueReferences.begin(), uniqueReferences.end(), [](const ir::AstNode *a, const ir::AstNode *b) {
        return (a->Start().index != b->Start().index) ? a->Start().index < b->Start().index
                                                      : a->End().index < b->End().index;
    });
    return uniqueReferences;
}

DocumentHighlights GetSemanticDocumentHighlights(es2panda_Context *context, size_t position)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    SetPhaseManager(ctx->phaseManager);
    auto ast = ctx->parserProgram->Ast();
    std::string fileName(ctx->sourceFile->filePath);
    auto touchingToken = GetTouchingToken(context, position, false);
    if (touchingToken == nullptr) {
        return DocumentHighlights(fileName, {});
    }

    bool isPrimitive = touchingToken->Type() == ir::AstNodeType::ETS_PRIMITIVE_TYPE;
    ir::AstNode *identifierDeclaration = nullptr;
    std::vector<ir::AstNode *> references;

    if (isPrimitive) {
        auto primitiveType = touchingToken->AsETSPrimitiveType()->GetPrimitiveType();
        auto primitiveReferences = FindPrimitiveTypeReferences(ast, primitiveType);
        references.assign(primitiveReferences.begin(), primitiveReferences.end());
    } else if (touchingToken->IsIdentifier()) {
        auto indexedReferences = GetReferencesAtPositionFromIndex(context, position);
        auto indexedHighlightSpans = MakeHighlightSpansFromIndexedReferences(indexedReferences, fileName);
        return DocumentHighlights(fileName, indexedHighlightSpans);
    } else {
        return DocumentHighlights(fileName, {});
    }

    auto highlightSpans = MakeHighlightSpans(references, fileName, isPrimitive, identifierDeclaration);
    return DocumentHighlights(fileName, highlightSpans);
}

DocumentHighlights GetDocumentHighlightsImpl(es2panda_Context *context, size_t position)
{
    return GetSemanticDocumentHighlights(context, position);
}

std::vector<InstallPackageActionInfo> CreateInstallPackageActionInfos(std::vector<InstallPackageAction> &commands)
{
    std::vector<InstallPackageActionInfo> infos;
    for (const auto &command : commands) {
        InstallPackageActionInfo info {command.type, command.file, command.packageName};
        infos.push_back(info);
    }

    return infos;
}

CodeFixActionInfo CreateCodeFixActionInfo(CodeFixAction &codeFixAction)
{
    auto infos = CreateInstallPackageActionInfos(codeFixAction.commands);

    CodeActionInfo codeActionInfo {codeFixAction.description, codeFixAction.changes, infos};

    return CodeFixActionInfo {codeActionInfo, codeFixAction.fixName, codeFixAction.fixId,
                              codeFixAction.fixAllDescription, codeFixAction.additionalMessage};
}

CombinedCodeActionsInfo CreateCombinedCodeActionsInfo(CombinedCodeActions &combinedCodeActions)
{
    auto infos = CreateInstallPackageActionInfos(combinedCodeActions.commands);

    return CombinedCodeActionsInfo {combinedCodeActions.changes, infos};
}

std::vector<CodeFixActionInfo> GetCodeFixesAtPositionImpl(es2panda_Context *context, size_t startPosition,
                                                          size_t endPosition, std::vector<int> &errorCodes,
                                                          CodeFixOptions &codeFixOptions)
{
    TextSpan textspan = TextSpan(startPosition, endPosition - startPosition);
    std::vector<CodeFixActionInfo> actions;
    auto formatContext = GetFormatContext(codeFixOptions.options);

    for (auto errorCode : errorCodes) {
        if (codeFixOptions.token.IsCancellationRequested()) {
            return actions;
        }

        TextChangesContext textChangesContext {LanguageServiceHost(), formatContext, codeFixOptions.preferences};
        CodeFixContextBase codeFixContextBase {textChangesContext, context, codeFixOptions.token};
        CodeFixContext codeFixContent {codeFixContextBase, errorCode, textspan};

        auto fixes = CodeFixProvider::Instance().GetFixes(codeFixContent);
        for (auto fix : fixes) {
            auto codeFixes = CreateCodeFixActionInfo(fix);
            actions.push_back(codeFixes);
        }
    }

    return actions;
}

CombinedCodeActionsInfo GetCombinedCodeFixImpl(es2panda_Context *context, const std::string &fixId,
                                               CodeFixOptions &codeFixOptions)
{
    auto formatContext = GetFormatContext(codeFixOptions.options);
    TextChangesContext textChangesContext {LanguageServiceHost(), formatContext, codeFixOptions.preferences};
    CodeFixContextBase codeFixContextBase {textChangesContext, context, codeFixOptions.token};
    CodeFixAllContext codeFixAllContent {codeFixContextBase, fixId};

    auto fixes = CodeFixProvider::Instance().GetAllFixes(codeFixAllContent);

    return CreateCombinedCodeActionsInfo(fixes);
}

varbinder::Decl *FindDeclInGlobalScope(varbinder::Scope *scope, const util::StringView &name)
{
    const auto *scopeIter = scope;
    varbinder::Decl *resolved = nullptr;
    while (scopeIter != nullptr && !scopeIter->IsGlobalScope()) {
        bool isModule = scopeIter->Node() != nullptr && scopeIter->Node()->IsClassDefinition() &&
                        scopeIter->Node()->AsClassDefinition()->IsModule();
        if (isModule) {
            resolved = scopeIter->FindDecl(name);
            if (resolved != nullptr) {
                break;
            }
        }
        scopeIter = scopeIter->Parent();
    }
    if (resolved == nullptr && scopeIter != nullptr && scopeIter->IsGlobalScope()) {
        resolved = scopeIter->FindDecl(name);
    }
    return resolved;
}

varbinder::Decl *FindDeclInFunctionScope(varbinder::Scope *scope, const util::StringView &name)
{
    const auto *scopeIter = scope;
    while (scopeIter != nullptr && !scopeIter->IsGlobalScope()) {
        if (!scopeIter->IsClassScope()) {
            if (auto *const resolved = scopeIter->FindDecl(name); resolved != nullptr) {
                return resolved;
            }
        }
        scopeIter = scopeIter->Parent();
    }

    return nullptr;
}

varbinder::Decl *FindDeclInScopeWithFallback(varbinder::Scope *scope, const util::StringView &name)
{
    if (auto *decl = FindDeclInFunctionScope(scope, name)) {
        return decl;
    }
    return FindDeclInGlobalScope(scope, name);
}

std::string GetTokenTypes(ir::ModifierFlags flags)
{
    return ModifiersToString(flags);
}
}  // namespace ark::es2panda::lsp
