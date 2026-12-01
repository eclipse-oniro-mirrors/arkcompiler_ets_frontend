/**
 * Copyright (c) 2024-2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#ifndef ES2PANDA_UTIL_IMPORT_PATH_MANAGER_H
#define ES2PANDA_UTIL_IMPORT_PATH_MANAGER_H

#include "language.h"
#if defined PANDA_TARGET_MOBILE
#define USE_UNIX_SYSCALL
#endif

#include "util/ustring.h"
#include "util/enumbitops.h"
#include "util/options.h"
#include "util/diagnosticEngine.h"
#include "parser/program/ImportCache.h"
#include "libarkfile/metadata_accessor.h"

#include <unordered_set>
#include <functional>
#include <memory>
#include <optional>
#include <unordered_map>

namespace ark::panda_file {
class File;
}  // namespace ark::panda_file

namespace ark::es2panda {
class ArkTsConfig;
}  // namespace ark::es2panda

namespace ark::es2panda::util {
class FsQueryCache;
namespace gen::extension {
enum Enum : size_t;
}  // namespace gen::extension

using ENUMBITOPS_OPERATORS;

}  // namespace ark::es2panda::util

namespace ark::es2panda::ir {
class StringLiteral;
}  // namespace ark::es2panda::ir

namespace ark::es2panda::util {

bool VerifyMetadataModules(const panda_file::MetadataByModules &metadata);

template <ModuleKind KIND>
constexpr parser::CacheType SelectCacheType()
{
    return KIND == ModuleKind::METADATA_DECL ? parser::CacheType::METADATA : parser::CacheType::SOURCES;
}

}  // namespace ark::es2panda::util

namespace ark::es2panda::parser {
template <util::ModuleKind KIND>
class ProgramAdapter;
class Program;

using PackageProgram = ProgramAdapter<util::ModuleKind::PACKAGE>;
class NonPackageProgram;

// Source-level modules:
using SourceProgram = ProgramAdapter<util::ModuleKind::MODULE>;
using SourceDeclarationProgram = ProgramAdapter<util::ModuleKind::SOURCE_DECL>;
// Based on the loaded metadata from abc file
using MetadataBasedProgram = ProgramAdapter<util::ModuleKind::METADATA_DECL>;
// Internal, generated modules (for caching purpose):
using LowDeclarationProgram = ProgramAdapter<util::ModuleKind::ETSCACHE_DECL>;

}  // namespace ark::es2panda::parser

namespace ark::es2panda::util {

inline bool IsAbsolute(const std::string &path)
{
#ifndef ARKTSCONFIG_USE_FILESYSTEM
    return !path.empty() && path[0] == '/';
#else
    return fs::path(path).is_absolute();
#endif  // ARKTSCONFIG_USE_FILESYSTEM
}

struct ModuleInfo {
    // NOLINTBEGIN(misc-non-private-member-variables-in-classes)
    ArenaString moduleName {};
    ArenaString modulePrefix {};
    ModuleKind kind {};
    // NOTE(dkofanov): Should be refactored and aligned with 'ModuleKind' and
    // 'Program::MaybeTransformToDeclarationModule'.
    bool isDeclForDynamicStaticInterop {};
    // NOLINTEND(misc-non-private-member-variables-in-classes)
    Language lang = Language(Language::Id::ETS);
};

class ImportPathManager;

class ImportInfo : public parser::CacheReference<> {
private:
    static constexpr std::string_view ABC_SUFFIX = ".abc";

public:
    // NOTE(dkofanov): 'lang' and 'isExternalModule' are to be reduced.
    ImportInfo(const ImportPathManager &ipm, std::string_view resolvedSource, Language::Id lang = Language::Id::ETS,
               bool isExternalModule = false);
    ImportInfo() = default;
    ImportInfo(const ImportInfo &other);
    const ImportInfo &operator=(const ImportInfo &other);  // NOLINT(misc-unconventional-assign-operator)
    NO_MOVE_SEMANTIC(ImportInfo);
    ~ImportInfo() = default;

    static constexpr auto DUMMY_PATH = "dummy_path";  // CC-OFF(G.NAM.03-CPP) project code style

public:
    std::string_view ResolvedSource() const
    {
        return resolvedSource_;
    }
    std::string_view ModuleName() const
    {
        return moduleName_;
    }

    std::string_view OhmUrl() const;

    bool PointsToPackage() const;

    bool ReferencesABC() const
    {
        return (extModuleData_ != nullptr) && Helpers::EndsWith(extModuleData_->Path(), ABC_SUFFIX);
    }

    const std::string &AbcPath() const
    {
        ES2PANDA_ASSERT(ReferencesABC());
        return extModuleData_->Path();
    }

    const parser::CacheReference<parser::AnyCacheType> &Data() const
    {
        return *this;
    }

    bool IsValid() const;

    void UpdateTextForLSPIncremental(std::string textSource, std::string &&contents)
    {
        parser::ImportCache<parser::CacheType::SOURCES>::UpdateOnFileModification(Key(), std::move(textSource),
                                                                                  std::move(contents), Kind());
        ClearKind();
        parser::ImportCache<parser::CacheType::SOURCES>::GetFromCache(this);
    }

private:
    template <ModuleKind KIND, bool SHOULD_CACHE = true>
    void SetTextFile(const std::string &file, util::DiagnosticEngine *de, std::string textSource = {})
    {
        static_assert(KIND != ModuleKind::METADATA_DECL);  // metadata is not stored as a text
#if defined(PANDA_TARGET_WINDOWS)
        std::ifstream inputStream {ark::os::file::File::GetExtendedFilePath(file)};
#else
        std::ifstream inputStream {file};
#endif
        if (!inputStream) {
            de->LogDiagnostic(diagnostic::OPEN_FAILED, util::DiagnosticMessageParams {file});
            return;
        }

        std::stringstream ss {};
        ss << inputStream.rdbuf();
        auto text = std::move(ss).str();
        if (text.empty()) {
            de->LogDiagnostic(diagnostic::EMPTY_SOURCE_FILE, util::DiagnosticMessageParams {file});
        }
        if (textSource.empty()) {
            textSource = file;
        }
        SetData<KIND, SHOULD_CACHE>(std::move(textSource), std::move(text));
    }

    template <ModuleKind KIND, bool SHOULD_CACHE = true>
    void SetData(std::string textSource, parser::SelectCacheDataType<SelectCacheType<KIND>(), true> contents)
    {
        ES2PANDA_ASSERT(Data().Kind() == ModuleKind::UNKNOWN);
        Set(parser::ImportCache<SelectCacheType<KIND>()>::template StoreContents<KIND, SHOULD_CACHE>(
            *this, textSource, std::move(contents)));
    }

    void LinkFractionInfoToPackage(const parser::PackageProgram &package);

    bool ResolvedPathIsVirtual() const
    {
        ES2PANDA_ASSERT(!resolvedSource_.empty());
        return !IsAbsolute(std::string(resolvedSource_));
    }

private:
    ArenaString resolvedSource_ {ERROR_LITERAL};
    ArenaString moduleName_ {};
    const ImportPathManager *importPathManager_ {};

    // NOTE(dkofanov): #32416 These fields should be refactored:
    const ArkTsConfig::ExternalModuleData *extModuleData_ {};
    Language::Id lang_ {Language::Id::ETS};

    // NOTE(dkofanov): #32416 These interfaces are deprecated:
public:
    std::string_view DeclPath() const;
    bool HasSpecifiedDeclPath() const;

    auto Lang() const
    {
        return lang_;
    }

    friend ImportPathManager;
};

class ImportPathManager {
public:
    static constexpr std::string_view ANNOTATION_MODULE_DECLARATION =
        "Lstd/annotations/ModuleDeclaration;";  // CC-OFF(G.NAM.03-CPP) project code style
    static constexpr std::string_view ABC_SUFFIX = ImportInfo::ABC_SUFFIX;
    static constexpr std::string_view ETS_SUFFIX = ".ets";
    static constexpr std::string_view D_ETS_SUFFIX = ".d.ets";
    static constexpr std::string_view ATS_SUFFIX = ".ats";
    static constexpr std::string_view D_ATS_SUFFIX = ".d.ats";
    static constexpr std::string_view CACHE_SUFFIX = ".etscache";
    static constexpr std::string_view ETSSTDLIB_ABC_SUFFIX = "etsstdlib.abc";

    // NOLINTNEXTLINE(readability-identifier-naming)
    static constexpr size_t extensionsSize = 11;
    // declaration file must follow source file according to spec
    // NOTE: the last element is intentionally left value-initialized (empty) as the fallback
    // "no known extension" entry; do not fill the array completely.
    // NOLINTNEXTLINE(readability-identifier-naming)
    static constexpr std::array<std::string_view, extensionsSize> supportedExtensions = {
        ETS_SUFFIX, D_ETS_SUFFIX, ATS_SUFFIX, D_ATS_SUFFIX, CACHE_SUFFIX, ".sts", ".d.sts", ".ts", ".d.ts", ".js"};
    // source file must follow declaration file so that extension "best match" will succeed
    // NOLINTNEXTLINE(readability-identifier-naming)
    static constexpr std::array<std::string_view, extensionsSize> supportedExtensionsInversed = {
        D_ETS_SUFFIX, ETS_SUFFIX, D_ATS_SUFFIX, ATS_SUFFIX, CACHE_SUFFIX, ".d.sts", ".sts", ".d.ts", ".ts", ".js"};

    struct ParseInfo {
        // NOLINTBEGIN(misc-non-private-member-variables-in-classes)
        bool isParsed {};
        parser::Program *program {nullptr};
        // NOLINTEND(misc-non-private-member-variables-in-classes)
    };

    using FileDependenciesMap = ArenaUnorderedMap<ArenaString, ArenaUnorderedSet<ArenaString>>;
    using FileOutputMatching = ArenaUnorderedMap<ArenaString, ArenaString>;

    explicit ImportPathManager(public_lib::Context *context);

    NO_COPY_SEMANTIC(ImportPathManager);
    NO_MOVE_SEMANTIC(ImportPathManager);
    ImportPathManager() = delete;
    ~ImportPathManager();

    [[nodiscard]] const ArenaVector<ParseInfo> &GetParseQueue() const
    {
        return parseQueue_;
    }

    [[nodiscard]] ArenaVector<ParseInfo> &GetParseQueue()
    {
        return parseQueue_;
    }

    void ClearParseList()
    {
        parseQueue_.clear();
    }

    parser::Program *GatherImportInfo(parser::Program *importer, ir::StringLiteral *importPath);
    // Whether an import statement found in 'importer' must be rejected as a reference to an SDK-internal module.
    // Only imports written in user sources are rejected; bytecode HAR/HSP declarations (restored from etscache or
    // abc metadata, or referencing an abc file) may legally reference SDK-internal modules.
    bool ShouldRejectInternalImport(const parser::Program *importer, util::StringView importPath) const;
    parser::Program *EnsurePackageIsRegisteredByPackageFraction(parser::Program *fraction,
                                                                ir::ETSPackageDeclaration *packageDecl);
    // API version for resolving paths. Kept only for API compatibility. Doesn't support 'dependencies'.
    util::StringView ResolvePathAPI(parser::Program *importer, ir::StringLiteral *importPath) const;

    const ArkTsConfig &ArkTSConfig() const;

    void InitParseQueueForSimult();
    void PrepareParseQueueForProgram(parser::Program *program);
    void IntroduceMainProgramForSimult();

    void SetupGlobalProgram();

    parser::Program *IntroduceStdlibImportProgram(std::string &&contents);

    parser::Program *SetupProgramForDebugInfoPlugin(std::string_view sourceFilePath, std::string_view moduleName);

    parser::Program *SearchResolved(const ImportInfo &importInfo) const;
    parser::Program *SearchResolvedExact(const ImportInfo &importInfo) const;
    bool IsReplacedExactSource(const parser::Program *program) const;
    void RemoveProgramFromResolvedSources(const ArenaString &filename);

    parser::Program *FindOrIntroduceProgramForIncremental(std::string_view absolutePath);

    template <bool ATTACH_TO_GLOBAL_EXTERNAL_SOURCES = true>
    parser::Program *FindOrIntroduceProgram(std::string_view absolutePath);

    static std::string FormEtscacheFilePath(std::string moduleName, const std::string &cacheDir);
    static void ExtractEtscacheToFile(const panda_file::File &pf, const std::string &abcPath,
                                      const std::string &cacheDir);
    std::string FormAbcFilePath(const ImportInfo &imd) const;

    auto *Context() const
    {
        return &ctx_;
    }

    const auto &SrcPos() const
    {
        return srcPos_;
    }

    const auto &GetFileDependencies() const
    {
        return fileDependencies_;
    }

    static std::string NormalizeDriveLetter(std::string_view path)
    {
        std::string normalized {path};
#ifdef PANDA_TARGET_WINDOWS
        if (normalized.size() >= 2U && normalized[1] == ':' && normalized[0] >= 'a' && normalized[0] <= 'z') {
            normalized[0] = static_cast<char>(normalized[0] - 'a' + 'A');
        }
#endif
        return normalized;
    }

    static std::string AlternateWindowsDriveLetter([[maybe_unused]] std::string_view path)
    {
#ifdef PANDA_TARGET_WINDOWS
        if (path.size() < 2U || path[1] != ':') {
            return {};
        }
        std::string alt {path};
        if (alt[0] >= 'a' && alt[0] <= 'z') {
            alt[0] = static_cast<char>(alt[0] - 'a' + 'A');
            return alt;
        }
        if (alt[0] >= 'A' && alt[0] <= 'Z') {
            alt[0] = static_cast<char>(alt[0] - 'A' + 'a');
            return alt;
        }
#endif
        return {};
    }

    std::unordered_set<std::string> CollectReverseDependencies(std::string_view root) const;
    void RemoveFileDependencies(std::string_view file);
    void RemoveProgramsFromFileDependencies(const std::unordered_set<std::string> &files);

    void AddFileDependencies(std::string_view file, std::string_view depFile);

    const auto &GetOutputMatching() const
    {
        return outputMatching_;
    }

    void AddOutputMatching(std::string_view file, std::string_view outPath)
    {
        outputMatching_[ArenaString {file}] = outPath;
    }

    void ClearResolutionCaches();

private:
    template <typename VarBinderT, Language::Id LANG_ID>
    void SetupGlobalProgram(public_lib::Context *ctx);

    struct ResolvedPathRes {
        // On successfull resolving, 2 variants are possible:
        // `resolvedPath` is a module-path - if dynamic path was resolved;
        // `resolvedPath` is a realpath - if static path was resolved.
        // `hasError` is set when an unresolvable error (e.g. missing declaration file) was
        // already diagnosed; callers should short-circuit and return empty ImportInfo.
        // NOLINTBEGIN(misc-non-private-member-variables-in-classes)
        std::string resolvedPath;
        bool resolvedIsExternalModule {false};
        bool hasError {false};
        // NOLINTEND(misc-non-private-member-variables-in-classes)
    };
    struct ResolutionCacheKey {
        bool isDynamic;
        std::string path;

        bool operator==(const ResolutionCacheKey &other) const noexcept
        {
            return isDynamic == other.isDynamic && path == other.path;
        }
    };

    struct ResolutionCacheKeyHash {
        size_t operator()(const ResolutionCacheKey &key) const noexcept
        {
            return std::hash<std::string> {}(key.path) ^ (std::hash<bool> {}(key.isDynamic) << 1U);
        }
    };

    ImportInfo ResolvePath(parser::Program *importer, std::string_view importPath) const;
    ResolvedPathRes ResolveRelativePath(parser::Program *importer, std::string_view curModulePath,
                                        std::string_view importPath) const;
    ResolvedPathRes ResolveDynamicRelativePath(parser::Program *importer, std::string_view importPath) const;
    ResolvedPathRes ResolveEtscacheRelativePath(std::string physicalPathPrototype) const;
    ResolvedPathRes ResolveAbsolutePath(std::string_view importPathNode) const;
    std::string DirOrDirWithIndexFile(std::string resolvedPathPrototype) const;
    bool IsDepAnalyzerMode() const;
    ResolvedPathRes AppendExtensionOrIndexFileIfOmitted(std::string resolvedPathPrototype) const;
    ResolvedPathRes ProbeExtensionOrIndexFile(std::string resolvedPathPrototype) const;
    std::string TryMatchDependencies(std::string_view fixedPath) const;
    ResolvedPathRes TryResolvePath(std::string resolvedPathPrototype) const;
    void TryMatchStaticResolvedPath(ResolvedPathRes *result) const;
    void TryMatchDynamicResolvedPath(ResolvedPathRes *result, std::string_view importPath) const;
    bool CheckDependencyFileExists(const std::string &depPath, std::string_view messageParam) const;
    bool DeclarationIsInCache(ImportInfo &importInfo);
    std::optional<std::string> ResolveMockPath(std::string_view curFile, std::string_view importFile,
                                               const std::map<std::string, std::string, std::less<>> &mocks,
                                               const std::set<std::string, std::less<>> &mockSources) const;

    template <ModuleKind KIND, typename VarBinderT = void>
    parser::ProgramAdapter<KIND> *IntroduceProgram(const ImportInfo &importInfo);
    parser::Program *IntroduceProgram(const ImportInfo &importInfo);

    template <bool ATTACH_TO_GLOBAL_EXTERNAL_SOURCES = true>
    parser::Program *LookupImportDataAndIntroduceProgram(ImportInfo *importInfo);
    parser::Program *LookupProgramCaches(const ImportInfo &importInfo);
    void LookupMemCache(ImportInfo *importInfo);
    void LookupDiskData(ImportInfo *importInfo);
    void LookupEtscacheFile(ImportInfo *importInfo) const;
    bool LookupMetadata(ImportInfo *importInfo) const;

    void SetEtsTextFileByExtension(ImportInfo *importInfo, const std::string &sourcePath) const;
    void LookupSourceFile(ImportInfo *importInfo);
    void RegisterSourceFile(const ImportInfo &importInfo);

    void RegisterPackageFraction(parser::PackageProgram *package, ImportInfo *importInfo);

    parser::PackageProgram *RegisterSourcesForPackageFromGlobbedDirectory(const ImportInfo &importInfo);
#ifdef USE_UNIX_SYSCALL
    void UnixRegisterSourcesForPackageFromGlobbedDirectory(parser::ProgramAdapter<ModuleKind::PACKAGE> *pkg,
                                                           const ImportInfo &importInfo);
#endif

    parser::PackageProgram *NewEmptyPackage(const ImportInfo &importInfo);

    void RegisterProgram(parser::Program *program);

    parser::Program *GetGlobalProgram() const;

    DiagnosticEngine *DE() const;
    void RemoveDependenciesToFiles(const std::unordered_set<std::string_view> &files);
    void RemoveReverseFileDependency(const ArenaString &dependency, const ArenaString &file);

private:
    friend class ImportPathManagerLspAccess;

    ResolutionCacheKey BuildResolutionCacheKey(std::string_view path) const;
    std::vector<parser::Program *> EvictResolvedPrograms(
        const std::function<bool(const parser::Program *)> &shouldEvict);

    public_lib::Context &ctx_;
    ArenaVector<ParseInfo> parseQueue_;

    class ResolvedSources;
    ResolvedSources &resolvedSources_;

    std::string_view pathDelimiter_ {ark::os::file::File::GetPathDelim()};
    mutable lexer::SourcePosition srcPos_ {};
    bool isDynamic_ = false;
    std::unordered_map<std::string, std::unique_ptr<panda_file::MetadataAccessor>> processedAbcFiles_;
    std::string lastEtscacheDir_ {};

    FileDependenciesMap fileDependencies_;
    FileDependenciesMap reverseFileDependencies_;
    FileOutputMatching outputMatching_;
    std::unique_ptr<FsQueryCache> fsQueryCache_;
    mutable std::unordered_map<ResolutionCacheKey, ResolvedPathRes, ResolutionCacheKeyHash>
        appendExtensionOrIndexFileCache_;
    mutable std::unordered_map<ResolutionCacheKey, std::optional<std::string>, ResolutionCacheKeyHash> arkTsPathCache_;
};

}  // namespace ark::es2panda::util

#endif  // ES2PANDA_UTIL_IMPORT_PATH_MANAGER_H
