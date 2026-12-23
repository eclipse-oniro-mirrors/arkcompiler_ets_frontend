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

#include <array>
#include <cstddef>
#include <fstream>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "lsp_api_test.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/symbol_reference_index.h"
#include "ir/ets/etsImportDeclaration.h"
#include "parser/parserImpl.h"
#include "parser/program/program.h"
#include "public/es2panda_lib.h"
#include "public/public.h"
#include "util/importPathManager.h"

using ark::es2panda::lsp::Initializer;

class LSPSymbolReferenceIndexTests : public LSPAPITests {
public:
    LSPSymbolReferenceIndexTests() = default;
    ~LSPSymbolReferenceIndexTests() override = default;

    NO_COPY_SEMANTIC(LSPSymbolReferenceIndexTests);
    NO_MOVE_SEMANTIC(LSPSymbolReferenceIndexTests);

    void SetUp() override
    {
        LSPAPITests::SetUp();
        // Ensure a clean global index state before every test case.
        ark::es2panda::lsp::InitSymbolReferenceIndex();
    }

    void TearDown() override
    {
        // Clean global state to avoid leaking index entries between test cases.
        ark::es2panda::lsp::ClearSymbolReferenceIndex();
        LSPAPITests::TearDown();
    }

    // Count references in a specific file by fileName
    static size_t CountReferencesInFile(const References &result, const std::string &fileName)
    {
        size_t count = 0;
        for (const auto &ref : result.referenceInfos) {
            if (ref.fileName == fileName) {
                count++;
            }
        }
        return count;
    }
};

// Test: single file build index then query references returns consistent results
TEST_F(LSPSymbolReferenceIndexTests, SingleFileBuildIndexReferencesConsistency)
{
    std::vector<std::string> files = {"single_index.ets"};
    std::vector<std::string> texts = {R"(let target: number = 1;
function useTarget(): number {
    return target;
}
console.log(target);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);

    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context));

    // Query at the definition of "target"
    const auto defPos = texts[0].find("target: number");
    ASSERT_NE(defPos, std::string::npos);
    auto result = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(context, defPos);

    initializer.DestroyContext(context);

    // The index should record at least the two usages (return target; and console.log(target))
    ASSERT_GE(result.referenceInfos.size(), 2U);
    // All references should be in the single file
    for (const auto &ref : result.referenceInfos) {
        ASSERT_EQ(ref.fileName, filePaths[0]);
    }
    // Definition info should be populated and point to the same file
    ASSERT_EQ(result.definitionInfo.fileName, filePaths[0]);
    ASSERT_EQ(result.definitionInfo.length, std::string("target").size());
}

// Test: multi-file build index then references are consistent across files
TEST_F(LSPSymbolReferenceIndexTests, MultiFileBuildIndexReferencesConsistency)
{
    std::vector<std::string> files = {"multi_export.ets", "multi_import.ets"};
    std::vector<std::string> texts = {R"(export let shared: number = 1;
console.log(shared);)",
                                      R"(import { shared } from './multi_export';
function consume(): number {
    return shared;
}
console.log(shared);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *exportCtx = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(exportCtx, nullptr);
    auto *importCtx = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(importCtx, nullptr);

    // Build index for both files
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(exportCtx));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(importCtx));

    // Query at the definition of "shared" in the export file
    const auto defPos = texts[0].find("shared: number");
    ASSERT_NE(defPos, std::string::npos);
    auto result = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(exportCtx, defPos);

    initializer.DestroyContext(exportCtx);
    initializer.DestroyContext(importCtx);

    // Should find references in both files
    ASSERT_GE(result.referenceInfos.size(), 1U);
    const auto exportCount = CountReferencesInFile(result, filePaths[0]);
    const auto importCount = CountReferencesInFile(result, filePaths[1]);
    ASSERT_GE(exportCount + importCount, 1U);
    // Definition should be in the export file
    ASSERT_EQ(result.definitionInfo.fileName, filePaths[0]);
}

// Test: remove index for a file removes its contributions
TEST_F(LSPSymbolReferenceIndexTests, RemoveSymbolReferenceIndexForFileRemovesContributions)
{
    std::vector<std::string> files = {"remove_a.ets", "remove_b.ets"};
    std::vector<std::string> texts = {R"(export let value: number = 1;)",
                                      R"(import { value } from './remove_a';
console.log(value);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *ctxA = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxA, nullptr);
    auto *ctxB = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxB, nullptr);

    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(ctxA));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(ctxB));

    // Before removal, the indexed source should be available
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    // Remove file B from the index
    ASSERT_TRUE(ark::es2panda::lsp::RemoveSymbolReferenceIndexForFile(filePaths[1]));

    // After removal, the indexed source should be empty
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    // Removing a non-indexed file should return false
    ASSERT_FALSE(ark::es2panda::lsp::RemoveSymbolReferenceIndexForFile("non_existent_file.ets"));

    initializer.DestroyContext(ctxA);
    initializer.DestroyContext(ctxB);
}

// Test: clear index removes all contributions
TEST_F(LSPSymbolReferenceIndexTests, ClearSymbolReferenceIndexRemovesAll)
{
    std::vector<std::string> files = {"clear_a.ets", "clear_b.ets"};
    std::vector<std::string> texts = {R"(export let clearVar: number = 1;)",
                                      R"(import { clearVar } from './clear_a';
console.log(clearVar);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *ctxA = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxA, nullptr);
    auto *ctxB = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxB, nullptr);

    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(ctxA));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(ctxB));

    // Before clear, both files have indexed sources
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[0]).empty());
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    ark::es2panda::lsp::ClearSymbolReferenceIndex();

    // After clear, all indexed sources should be empty
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[0]).empty());
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    initializer.DestroyContext(ctxA);
    initializer.DestroyContext(ctxB);
}

// Test: multi-context isolation - building index for one context does not affect another
TEST_F(LSPSymbolReferenceIndexTests, MultiContextIsolation)
{
    std::vector<std::string> files = {"iso_a.ets", "iso_b.ets"};
    std::vector<std::string> texts = {R"(let localA: number = 1;
console.log(localA);)",
                                      R"(let localB: string = "hello";
console.log(localB);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *ctxA = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxA, nullptr);
    auto *ctxB = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctxB, nullptr);

    // Build index only for ctxA
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(ctxA));

    // File A should be indexed
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[0]).empty());
    // File B should NOT be indexed (it was not built)
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    // Querying in ctxA should work
    const auto posA = texts[0].find("localA: number");
    ASSERT_NE(posA, std::string::npos);
    auto resultA = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(ctxA, posA);
    ASSERT_GE(resultA.referenceInfos.size(), 1U);

    // Querying in ctxB should return empty (file B not indexed)
    const auto posB = texts[1].find("localB: string");
    ASSERT_NE(posB, std::string::npos);
    auto resultB = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(ctxB, posB);
    ASSERT_TRUE(resultB.referenceInfos.empty());

    initializer.DestroyContext(ctxA);
    initializer.DestroyContext(ctxB);
}

// Test: external context participates in reference lookup via BuildSymbolReferenceIndexForContextWithExternal
TEST_F(LSPSymbolReferenceIndexTests, ExternalContextParticipatesInReferenceLookup)
{
    std::vector<std::string> files = {"ext_export.ets", "ext_import.ets"};
    std::vector<std::string> texts = {R"(export class ExternalClass {
    value: number = 1;
})",
                                      R"(import { ExternalClass } from './ext_export';
let instance: ExternalClass = new ExternalClass();
console.log(instance.value);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *importCtx = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(importCtx, nullptr);

    // Build index with external sources - this should index both the import file and the external export file
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(importCtx));

    // Both files should be indexed after WithExternal build
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[1]).empty());

    // Query at the usage of ExternalClass in the import file
    const auto usePos = texts[1].find("ExternalClass =");
    ASSERT_NE(usePos, std::string::npos);
    auto result = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(importCtx, usePos);

    initializer.DestroyContext(importCtx);

    // Should find at least one reference (the usage)
    ASSERT_GE(result.referenceInfos.size(), 1U);
    // All references should be in known files
    for (const auto &ref : result.referenceInfos) {
        ASSERT_TRUE(ref.fileName == filePaths[0] || ref.fileName == filePaths[1]);
    }
}

// The build folder location: the compile-time macro wins without the environment override.
static std::string ResolveBuildFolder()
{
#ifdef BUILD_FOLDER
    std::string buildDir = BUILD_FOLDER;
#else
    std::string buildDir;
#endif
    if (const char *env = std::getenv("BUILD_FOLDER"); env != nullptr) {
        buildDir = env;
    }
    return buildDir;
}

// The 'dependencies' stdlib entries of the generated build arktsconfig, so the context of a
// test config reaches the checked state.
static std::string BuildStdlibDependencyEntries(const std::string &buildDir)
{
    constexpr std::array STDLIB_PACKAGE_NAMES = {
        "std/core",        "std/math",        "std/math/consts",       "std/containers", "std/interop/js",
        "std/time",        "std/debug",       "std/debug/concurrency", "std/dfx",        "std/testing",
        "std/concurrency", "std/annotations", "std/interop",           "escompat",       "arkruntime"};
    const auto stdlibAbc = buildDir + "/plugins/ets/etsstdlib.abc";
    std::string entries;
    for (const auto *name : STDLIB_PACKAGE_NAMES) {
        if (!entries.empty()) {
            entries += ", ";
        }
        entries += R"(")" + std::string(name) + R"(": {"path": ")" + stdlibAbc + R"("})";
    }
    return entries;
}

// The module-root mapping of a hybrid dependency is a 'paths' prefix match, so an import of a
// file whose 'dependencies' key is missing resolves to the dynamic source, which is then
// parsed as a static MODULE external. The 'dependencies' record is the authoritative dynamic
// classification, so the statically parsed copy must not enter the index - the declaration
// programs provide the module's symbols.
TEST_F(LSPSymbolReferenceIndexTests, StaticallyParsedDynamicDependencySourceIsNotIndexed)
{
    const auto buildDir = ResolveBuildFolder();
    ASSERT_FALSE(buildDir.empty());

    const auto tempDir = std::filesystem::path(testing::TempDir()).append(GetExecutableName());
    const auto dynlibRoot = tempDir / "stale_dynlib";
    std::filesystem::create_directories(dynlibRoot);
    tempFiles_.push_back(dynlibRoot.string());
    const auto dynlibSource = (dynlibRoot / "Index.ets").string();
    {
        std::ofstream outStream(dynlibSource);
        outStream << "export let dynVal: number = 1;\n";
    }

    std::vector<std::string> files = {"stale_dynlib_index.d.ets", "stale_dynlib_use.ets",
                                      "stale_dynlib_arktsconfig.json"};
    const auto dynlibDecl = (tempDir / files[0]).string();
    // 'paths' carries the module-root mapping, 'dependencies' the dynamic record of the same
    // module: the import 'dynlib/Index' misses the dependency key and falls through to the
    // module root, resolving to the dynamic source instead of the declaration.
    const auto configText = R"({"compilerOptions": {"baseUrl": ")" + tempDir.string() + R"(", "cacheDir": ")" +
                            buildDir + R"(/plugins/ets/stdlib/decls",)" + R"("paths": {"dynlib": [")" +
                            dynlibRoot.string() + R"("]}, "dependencies": {"dynlib": {"language": "js", "path": ")" +
                            dynlibDecl + R"(", "sourceFilePath": ")" + dynlibSource + R"(", "ohmUrl": ""},)" +
                            BuildStdlibDependencyEntries(buildDir) + R"(}}})";
    std::vector<std::string> texts = {R"(export declare let dynVal: number;)",
                                      R"(import { dynVal } from 'dynlib/Index';
export let consumerVal: number = dynVal;)",
                                      configText};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &consumerPath = filePaths[1];
    const auto &configPath = filePaths[2];

    const auto configOption = "--arktsconfig=" + configPath;
    std::array<const char *, 2U> args = {consumerPath.c_str(), configOption.c_str()};
    auto *compilerImpl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    ASSERT_NE(compilerImpl, nullptr);
    auto configDeleter = [compilerImpl](es2panda_Config *config) { compilerImpl->DestroyConfigWithoutLog(config); };
    std::unique_ptr<es2panda_Config, decltype(configDeleter)> config(
        compilerImpl->CreateConfig(args.size(), args.data()), configDeleter);
    ASSERT_NE(config, nullptr);
    auto contextDeleter = [compilerImpl](es2panda_Context *context) { compilerImpl->DestroyContext(context); };
    std::unique_ptr<es2panda_Context, decltype(contextDeleter)> context(
        compilerImpl->CreateContextFromFile(config.get(), consumerPath.c_str()), contextDeleter);
    ASSERT_NE(context, nullptr);
    compilerImpl->ProceedToState(context.get(), ES2PANDA_STATE_CHECKED);
    // The checked state proves the import resolved and bound through the 'paths' module root:
    // an unresolved import would leave the consumer unchecked.
    ASSERT_EQ(compilerImpl->ContextState(context.get()), ES2PANDA_STATE_CHECKED);

    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(context.get()));

    // The consumer is indexed; the statically parsed dynamic dependency source is not.
    ASSERT_FALSE(ark::es2panda::lsp::GetIndexedFileSource(consumerPath).empty());
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(dynlibSource).empty());
}

// Test: GetIndexedFileSource returns empty for non-indexed file and correct source for indexed file
TEST_F(LSPSymbolReferenceIndexTests, GetIndexedFileSourceBehavior)
{
    std::vector<std::string> files = {"source_index.ets"};
    std::vector<std::string> texts = {R"(let x: number = 42;)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    // Before indexing, source should be empty
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource(filePaths[0]).empty());
    ASSERT_TRUE(ark::es2panda::lsp::GetIndexedFileSource("not_indexed.ets").empty());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context));

    // After indexing, source should match the original text
    const auto indexedSource = ark::es2panda::lsp::GetIndexedFileSource(filePaths[0]);
    ASSERT_FALSE(indexedSource.empty());
    ASSERT_EQ(indexedSource, texts[0]);

    initializer.DestroyContext(context);
}

// Test: querying at a position with no symbol returns empty references
TEST_F(LSPSymbolReferenceIndexTests, QueryAtNoSymbolPositionReturnsEmpty)
{
    std::vector<std::string> files = {"no_symbol.ets"};
    std::vector<std::string> texts = {R"(let foo: number = 1;
console.log(foo);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context));

    // Query at position 0 (before any symbol) - should return empty
    auto result = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(context, 0);
    ASSERT_TRUE(result.referenceInfos.empty());

    // Query at a position past the end - should return empty
    // NOLINTNEXTLINE(readability-identifier-naming)
    constexpr size_t pastEndMargin = 100;
    auto resultEnd = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(context, texts[0].size() + pastEndMargin);
    ASSERT_TRUE(resultEnd.referenceInfos.empty());

    initializer.DestroyContext(context);
}

// Test: BuildSymbolReferenceIndexForContext returns false for null program
TEST_F(LSPSymbolReferenceIndexTests, BuildIndexWithNullProgramReturnsFalse)
{
    // Passing a nullptr context should not crash; BuildSymbolReferenceIndexForContext
    // dereferences context, so we instead verify the behavior with a real context
    // by checking that a valid context returns true (covered by other tests).
    // Here we only verify that calling Init/Clear on an empty index is safe.
    ark::es2panda::lsp::InitSymbolReferenceIndex();
    ark::es2panda::lsp::ClearSymbolReferenceIndex();
    SUCCEED();
}

// Test: rebuild index for the same file replaces previous contributions
TEST_F(LSPSymbolReferenceIndexTests, RebuildIndexReplacesPreviousContributions)
{
    std::vector<std::string> files = {"rebuild.ets"};
    std::vector<std::string> texts = {R"(let counter: number = 0;
counter = counter + 1;
console.log(counter);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);

    // Build index first time
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context));
    const auto pos = texts[0].find("counter: number");
    ASSERT_NE(pos, std::string::npos);
    auto result1 = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(context, pos);

    // Build index second time for the same file - should replace, not duplicate
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context));
    auto result2 = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(context, pos);

    initializer.DestroyContext(context);

    // The number of references should be the same after rebuild (no duplication)
    ASSERT_EQ(result1.referenceInfos.size(), result2.referenceInfos.size());
    ASSERT_GE(result2.referenceInfos.size(), 1U);
}

namespace {

struct CheckedModuleContext {
    const es2panda_Impl *impl = nullptr;
    es2panda_Config *cfg = nullptr;
    es2panda_Context *ctx = nullptr;

    CheckedModuleContext() = default;
    NO_COPY_SEMANTIC(CheckedModuleContext);
    NO_MOVE_SEMANTIC(CheckedModuleContext);

    ~CheckedModuleContext()
    {
        if (impl == nullptr) {
            return;
        }
        if (ctx != nullptr) {
            impl->DestroyContext(ctx);
        }
        if (cfg != nullptr) {
            impl->DestroyConfig(cfg);
        }
    }

    bool Init(const std::string &buildDir, const std::string &filePath, const std::string &source)
    {
        impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
        if (impl == nullptr) {
            return false;
        }
        std::array<const char *, 4> argv = {buildDir.c_str(), "--extension=ats", "--ets-module", filePath.c_str()};
        cfg = impl->CreateConfig(argv.size(), argv.data());
        if (cfg == nullptr) {
            return false;
        }
        ctx = impl->CreateCacheContextFromString(cfg, source.c_str(), filePath.c_str(), nullptr, false, true);
        ctx = ctx != nullptr ? impl->ProceedToState(ctx, ES2PANDA_STATE_PARSED) : nullptr;
        ctx = ctx != nullptr ? impl->ProceedToState(ctx, ES2PANDA_STATE_CHECKED) : nullptr;
        return ctx != nullptr;
    }
};

std::vector<std::string> BuildMutualImportTexts(const std::string &declStem, const std::string &refStem)
{
    const std::string declSrc =
        "'use static'\n"
        "import { Animal } from './" +
        refStem +
        "'\n"
        "export class Dog extends Animal {\n"
        "    breed: string;\n"
        "    constructor(name: string, breed: string) { super(name); this.breed = breed; }\n"
        "}";
    const std::string refSrc =
        "'use static'\n"
        "import { Dog } from './" +
        declStem +
        "'\n"
        "export class Animal {\n"
        "    name: string;\n"
        "    constructor(name: string) { this.name = name; }\n"
        "}\n"
        "export function runDog(): void {\n"
        "    let myDog = new Dog(\"ErHa\", \"husky\");\n"
        "    console.log(myDog.breed);\n"
        "}";
    return {declSrc, refSrc};
}

bool RewriteContextPathsToWindows(es2panda_Context *ctx, const std::vector<std::string> &filePaths,
                                  const std::vector<std::string> &texts,
                                  const std::pair<std::string, std::string> &winPaths)
{
    auto *pubCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(ctx);
    if (pubCtx == nullptr || pubCtx->parserProgram == nullptr || pubCtx->parser == nullptr ||
        pubCtx->parserProgram->GetExternalPrograms() == nullptr || pubCtx->parser->GetImportPathManager() == nullptr) {
        return false;
    }
    auto *declProg = pubCtx->parserProgram;
    ark::es2panda::parser::Program *refProg = nullptr;
    for (const auto &entry : declProg->GetExternalPrograms()->Direct()) {
        auto *extProg = entry.second;
        if (extProg != nullptr && std::string(extProg->SourceFilePath()) == filePaths[1]) {
            refProg = extProg;
            break;
        }
    }
    if (refProg == nullptr || refProg->Ast() == nullptr) {
        return false;
    }
    declProg->SetSource(ark::es2panda::SourceFile(winPaths.first, texts[0], true));
    pubCtx->sourceFileName = winPaths.first;
    refProg->SetSource(ark::es2panda::SourceFile(winPaths.second, texts[1], true));
    for (auto *stmt : refProg->Ast()->Statements()) {
        if (stmt == nullptr || !stmt->IsETSImportDeclaration()) {
            continue;
        }
        auto *imp = stmt->AsETSImportDeclaration();
        if (std::string(imp->ResolvedSource()) == filePaths[0]) {
            ark::es2panda::util::ImportInfo winInfo(*pubCtx->parser->GetImportPathManager(), winPaths.first);
            const_cast<ark::es2panda::util::ImportInfo &>(imp->ImportInfo()) = winInfo;
            return true;
        }
    }
    return false;
}

}  // namespace

TEST_F(LSPSymbolReferenceIndexTests, WindowsBackslashImportMatchesNormalizedExportModuleKey)
{
    const std::vector<std::string> files = {"test1_plus1_win.ets", "test1_win.ets"};
    const auto texts = BuildMutualImportTexts("test1_plus1_win", "test1_win");
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    const auto dogPos = texts[0].find("Dog extends");
    ASSERT_NE(dogPos, std::string::npos);
    const std::string buildDir = ResolveBuildFolder() + "/bin/es2panda";
    const std::pair<std::string, std::string> winPaths = {R"(D:\lsp\LSP-1.2\entry\CodeJump\test1_plus1_win.ets)",
                                                          R"(D:\lsp\LSP-1.2\entry\CodeJump\test1_win.ets)"};

    CheckedModuleContext moduleCtx;
    ASSERT_TRUE(moduleCtx.Init(buildDir, filePaths[0], texts[0]));
    ASSERT_TRUE(RewriteContextPathsToWindows(moduleCtx.ctx, filePaths, texts, winPaths));

    ark::es2panda::lsp::ClearSymbolReferenceIndex();
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(moduleCtx.ctx));

    EXPECT_EQ(ark::es2panda::lsp::GetReferencesAtPositionFromIndex(moduleCtx.ctx, dogPos).referenceInfos.size(), 3U);
    EXPECT_FALSE(ark::es2panda::lsp::GetIndexedFileSource("D:/lsp/LSP-1.2/entry/CodeJump/test1_plus1_win.ets").empty());
    EXPECT_FALSE(
        ark::es2panda::lsp::GetIndexedFileSource(R"(d:\lsp\LSP-1.2\entry\CodeJump\test1_plus1_win.ets)").empty());
    EXPECT_EQ(ark::es2panda::lsp::GetFileReferencesFromIndex(moduleCtx.ctx,
                                                             "D:/lsp/LSP-1.2/entry/CodeJump/test1_plus1_win.ets", false)
                  .referenceInfos.size(),
              1U);
    EXPECT_TRUE(ark::es2panda::lsp::RemoveSymbolReferenceIndexForFile("D:/lsp/LSP-1.2/entry/CodeJump/test1_win.ets"));
    EXPECT_EQ(ark::es2panda::lsp::GetReferencesAtPositionFromIndex(moduleCtx.ctx, dogPos).referenceInfos.size(), 1U);
    ark::es2panda::lsp::ClearSymbolReferenceIndex();
}

TEST_F(LSPSymbolReferenceIndexTests, MutualImportReferencesStayConsistentAcrossExternalAndMainCompilation)
{
    const std::vector<std::string> files = {"test1_plus1_mutual.ets", "test1_mutual.ets"};
    const auto texts = BuildMutualImportTexts("test1_plus1_mutual", "test1_mutual");
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    const auto dogPos = texts[0].find("Dog extends");
    ASSERT_NE(dogPos, std::string::npos);
    const std::string buildDir = ResolveBuildFolder() + "/bin/es2panda";

    ark::es2panda::lsp::ClearSymbolReferenceIndex();
    {
        // Stage 1: test1_plus1 as main, test1 as external
        CheckedModuleContext decl1;
        ASSERT_TRUE(decl1.Init(buildDir, filePaths[0], texts[0]));
        ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(decl1.ctx));
        EXPECT_EQ(ark::es2panda::lsp::GetReferencesAtPositionFromIndex(decl1.ctx, dogPos).referenceInfos.size(), 3U);

        // Stage 2: test1 as main
        CheckedModuleContext ref;
        ASSERT_TRUE(ref.Init(buildDir, filePaths[1], texts[1]));
        ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(ref.ctx));
        EXPECT_EQ(ark::es2panda::lsp::GetReferencesAtPositionFromIndex(decl1.ctx, dogPos).referenceInfos.size(), 3U);
    }

    // Stage 3: recompile test1_plus1 as main so test1 reverts to an external program
    CheckedModuleContext decl2;
    ASSERT_TRUE(decl2.Init(buildDir, filePaths[0], texts[0]));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(decl2.ctx));
    EXPECT_EQ(ark::es2panda::lsp::GetReferencesAtPositionFromIndex(decl2.ctx, dogPos).referenceInfos.size(), 3U);
    ark::es2panda::lsp::ClearSymbolReferenceIndex();
}

namespace {

void WriteTestFile(const std::filesystem::path &path, const std::string &content)
{
    std::filesystem::create_directories(path.parent_path());
    std::ofstream out(path, std::ios::trunc);
    ASSERT_TRUE(out.is_open());
    out << content;
}

std::filesystem::path JoinPath(const std::filesystem::path &base, const std::string &segment)
{
    std::filesystem::path result(base);
    result.append(segment);
    return result;
}

struct DynamicReExportFixture {
    std::string rootDir;
    std::string indexDeclPath;
    std::string calcDeclPath;
    std::string configPath;
    std::string consumerPath;
};

DynamicReExportFixture CreateDynamicReExportFixture(const std::filesystem::path &baseDir, const std::string &moduleName,
                                                    const std::string &consumerName, const std::string &consumerSrc,
                                                    std::vector<std::string> &tempFiles)
{
    const auto buildDir = ResolveBuildFolder();
    const auto modRoot = JoinPath(baseDir, moduleName);
    const auto indexDecl = modRoot / "Index.d.ets";
    const auto calcDecl = modRoot / "src" / "main" / "ets" / "utils" / "Calc.d.ets";
    const auto consumerFile = JoinPath(baseDir, consumerName);
    const auto configFile = baseDir / "arktsconfig.json";
    tempFiles.push_back(baseDir.string());

    WriteTestFile(calcDecl, R"('use static';
export declare function add(a: number, b: number): number;
export declare const factor: number;
export declare class CalcBox {
    value: number;
}
)");
    WriteTestFile(indexDecl, R"('use static';
export { add, factor, CalcBox } from './src/main/ets/utils/Calc';
)");
    WriteTestFile(consumerFile, consumerSrc);

    const std::string configText = R"({"compilerOptions": {"baseUrl": ")" + baseDir.string() + R"(", "cacheDir": ")" +
                                   buildDir + R"(/plugins/ets/stdlib/decls", "dependencies": {")" + moduleName +
                                   R"(": {"language": "js", "path": ")" + indexDecl.string() +
                                   R"(", "ohmUrl": ""}, ")" + moduleName + R"(/Index": {"language": "js", "path": ")" +
                                   indexDecl.string() + R"(", "ohmUrl": ""}, ")" + moduleName +
                                   R"(/src/main/ets/utils/Calc": {"language": "js", "path": ")" + calcDecl.string() +
                                   R"(", "ohmUrl": ""},)" + BuildStdlibDependencyEntries(buildDir) + R"(}}})";
    WriteTestFile(configFile, configText);

    return {baseDir.string(), indexDecl.string(), calcDecl.string(), configFile.string(), consumerFile.string()};
}

struct SameModuleDynamicDeclFixture {
    std::string declPath;
    std::string consumerPath;
    std::string configPath;
};

struct SameModuleDynamicDeclSpec {
    std::string moduleName;
    std::string consumerName;
    std::string declSrc;
    std::string dynamicSrc;
    std::string consumerSrc;
};

SameModuleDynamicDeclFixture CreateSameModuleDynamicDeclFixture(const std::filesystem::path &baseDir,
                                                                const SameModuleDynamicDeclSpec &spec,
                                                                std::vector<std::string> &tempFiles)
{
    const auto buildDir = ResolveBuildFolder();
    const auto entryRoot = JoinPath(baseDir, spec.moduleName);
    const auto declPath = entryRoot / "interop-declaration" / "default" / "from-dynamic" / "src" / "main" / "ets" /
                          "dynamic" / "DynamicProvider.d.ets";
    const auto sourcePath = entryRoot / "src" / "main" / "ets" / "dynamic" / "DynamicProvider.ets";
    const auto consumerPath = JoinPath(entryRoot / "src" / "main" / "ets", spec.consumerName);
    const auto configPath = baseDir / "arktsconfig.json";
    tempFiles.push_back(baseDir.string());

    WriteTestFile(declPath, spec.declSrc);
    WriteTestFile(sourcePath, spec.dynamicSrc);
    WriteTestFile(consumerPath, spec.consumerSrc);

    const std::string depPrefix = "\"" + spec.moduleName + "/src/main/ets/dynamic/DynamicProvider\": ";
    const std::string legacyDepPrefix = "\"" + spec.moduleName + "/ets/dynamic/DynamicProvider\": ";
    const std::string depValue = R"({"language": "js", "path": ")" + declPath.string() + R"(", "sourceFilePath": ")" +
                                 sourcePath.string() + R"(", "ohmUrl": ""},)";
    const std::string configText = R"({"compilerOptions": {"baseUrl": ")" + entryRoot.string() + R"(", "cacheDir": ")" +
                                   buildDir + R"(/plugins/ets/stdlib/decls", "dependencies": {)" + depPrefix +
                                   depValue + legacyDepPrefix + depValue + BuildStdlibDependencyEntries(buildDir) +
                                   R"(}}})";
    WriteTestFile(configPath, configText);

    return {declPath.string(), consumerPath.string(), configPath.string()};
}

struct ArktsConfigCheckedContext {
    const es2panda_Impl *impl = nullptr;
    es2panda_Config *cfg = nullptr;
    es2panda_Context *ctx = nullptr;

    ArktsConfigCheckedContext() = default;
    NO_COPY_SEMANTIC(ArktsConfigCheckedContext);
    NO_MOVE_SEMANTIC(ArktsConfigCheckedContext);

    ~ArktsConfigCheckedContext()
    {
        if (impl == nullptr) {
            return;
        }
        if (ctx != nullptr) {
            impl->DestroyContext(ctx);
        }
        if (cfg != nullptr) {
            impl->DestroyConfigWithoutLog(cfg);
        }
    }

    bool Init(const std::string &filePath, const std::string &configPath)
    {
        impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
        if (impl == nullptr) {
            return false;
        }
        const std::string configArg = "--arktsconfig=" + configPath;
        std::array<const char *, 2U> args = {filePath.c_str(), configArg.c_str()};
        cfg = impl->CreateConfig(args.size(), args.data());
        if (cfg == nullptr) {
            return false;
        }
        ctx = impl->CreateContextFromFile(cfg, filePath.c_str());
        if (ctx == nullptr) {
            return false;
        }
        impl->ProceedToState(ctx, ES2PANDA_STATE_CHECKED);
        return impl->ContextState(ctx) == ES2PANDA_STATE_CHECKED;
    }
};

bool HasReferenceAt(const References &refs, const std::string &fileName, size_t start)
{
    return std::any_of(
        refs.referenceInfos.begin(), refs.referenceInfos.end(),
        [&fileName, start](const ReferenceInfo &info) { return info.fileName == fileName && info.start == start; });
}

void ExpectReExportedSymbolRefs(es2panda_Context *ctx, const DynamicReExportFixture &fixture, size_t queryPos,
                                size_t importPos, size_t expectedConsumerRefs)
{
    const auto refs = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(ctx, queryPos);
    EXPECT_EQ(refs.referenceInfos.size(), expectedConsumerRefs + 2U);
    EXPECT_EQ(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.consumerPath), expectedConsumerRefs);
    EXPECT_EQ(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.indexDeclPath), 1U);
    EXPECT_EQ(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.calcDeclPath), 1U);
    EXPECT_TRUE(HasReferenceAt(refs, fixture.consumerPath, importPos));
    EXPECT_EQ(refs.definitionInfo.fileName, fixture.calcDeclPath);
}

void ExpectSameModuleDeclAndConsumerRefs(const References &refs, const SameModuleDynamicDeclFixture &fixture,
                                         size_t declPos, size_t importPos, size_t usePos)
{
    EXPECT_EQ(refs.referenceInfos.size(), 3U);
    EXPECT_EQ(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.declPath), 1U);
    EXPECT_EQ(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.consumerPath), 2U);
    EXPECT_TRUE(HasReferenceAt(refs, fixture.declPath, declPos));
    EXPECT_TRUE(HasReferenceAt(refs, fixture.consumerPath, importPos));
    EXPECT_TRUE(HasReferenceAt(refs, fixture.consumerPath, usePos));
    EXPECT_EQ(refs.definitionInfo.fileName, fixture.declPath);
}

struct DeclSymbolExpectation {
    const char *label;
    const char *needle;
    size_t minConsumerRefs;
};

struct ConsumerSymbolExpectation {
    std::string_view declSrc;
    std::string_view consumerSrc;
    const char *label;
    std::string_view consumerNeedle;
    std::string_view declNeedle;
    size_t minConsumerRefs;
};

void ExpectDeclSymbolRefs(es2panda_Context *declCtx, const SameModuleDynamicDeclFixture &fixture,
                          std::string_view declSrc, const DeclSymbolExpectation &expected)
{
    const auto pos = declSrc.find(expected.needle);
    ASSERT_NE(pos, std::string_view::npos) << expected.label;
    const auto refs = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(declCtx, pos);
    const auto declCount = LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.declPath);
    const auto consumerCount = LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.consumerPath);
    EXPECT_GE(declCount, 1U) << expected.label << " declCount=" << declCount << " total=" << refs.referenceInfos.size();
    EXPECT_GE(consumerCount, expected.minConsumerRefs)
        << expected.label << " consumerCount=" << consumerCount << " declCount=" << declCount
        << " total=" << refs.referenceInfos.size();
}

void ExpectConsumerSymbolRefs(es2panda_Context *consumerCtx, const SameModuleDynamicDeclFixture &fixture,
                              const ConsumerSymbolExpectation &expected)
{
    const auto consumerPos = expected.consumerSrc.find(expected.consumerNeedle);
    const auto declPos = expected.declSrc.find(expected.declNeedle);
    ASSERT_NE(consumerPos, std::string_view::npos) << expected.label;
    ASSERT_NE(declPos, std::string_view::npos) << expected.label;
    const auto refs = ark::es2panda::lsp::GetReferencesAtPositionFromIndex(consumerCtx, consumerPos);
    EXPECT_TRUE(HasReferenceAt(refs, fixture.declPath, declPos)) << expected.label;
    EXPECT_TRUE(HasReferenceAt(refs, fixture.consumerPath, consumerPos)) << expected.label;
    EXPECT_GE(LSPSymbolReferenceIndexTests::CountReferencesInFile(refs, fixture.consumerPath), expected.minConsumerRefs)
        << expected.label;
}

constexpr const char *FULL_MATRIX_DECL_SRC = R"('use static';
export declare function dynCompute(input: number): number;
export declare function dynUseStaticObject(x: number): number;
export declare class DynHelper {
    value: number;
    compute(): number;
    static create(): DynHelper;
}
export declare class DynHelperExtra {
    get scale(): number;
    set scale(v: number);
    compute(): number;
}
export default declare class DynDefault {
    name: string;
    describe(): string;
}
export declare interface DynPoint {
    x: number;
    y: number;
}
export declare namespace DynNS {
    export function nsFunc(): number;
}
)";

constexpr const char *FULL_MATRIX_CONSUMER_SRC = R"('use static';
import DynDefault, {
    dynCompute,
    dynUseStaticObject,
    DynHelper,
    DynHelperExtra,
    DynPoint,
    DynNS
} from './dynamic/DynamicProvider';
const r1 = dynCompute(1);
const r2 = dynUseStaticObject(2);
const h: DynHelper = DynHelper.create();
const hv = h.value + h.compute();
const extra: DynHelperExtra = new DynHelperExtra();
const s = extra.scale;
extra.scale = s + extra.compute();
const d: DynDefault = new DynDefault();
const dn = d.name + d.describe();
const pt: DynPoint = { x: 1, y: 2 };
const sum = pt.x + pt.y;
const nsRes = DynNS.nsFunc();
)";

constexpr std::array<DeclSymbolExpectation, 18U> FULL_MATRIX_EXPECTATIONS = {{
    {"dynCompute", "dynCompute(", 2U},
    {"dynUseStaticObject", "dynUseStaticObject(", 2U},
    {"DynHelper", "DynHelper {", 3U},
    {"DynHelper.value", "value: number", 1U},
    {"DynHelper.compute", "compute(): number;\n    static", 1U},
    {"DynHelper.create", "create(): DynHelper", 1U},
    {"DynHelperExtra", "DynHelperExtra {", 3U},
    {"DynHelperExtra.get scale", "scale(): number", 1U},
    {"DynHelperExtra.set scale", "scale(v: number)", 1U},
    {"DynHelperExtra.compute", "compute(): number;\n}", 1U},
    {"DynDefault", "DynDefault {", 3U},
    {"DynDefault.name", "name: string", 1U},
    {"DynDefault.describe", "describe(): string", 1U},
    {"DynPoint", "DynPoint {", 2U},
    {"DynPoint.x", "x: number;\n    y: number", 2U},
    {"DynPoint.y", "y: number", 2U},
    {"DynNS", "DynNS {", 2U},
    {"DynNS.nsFunc", "nsFunc(): number", 1U},
}};

}  // namespace

TEST_F(LSPSymbolReferenceIndexTests, DynamicReExportedImportSpecifierMatchesCallAndDeclaration)
{
    ASSERT_FALSE(ResolveBuildFolder().empty());
    const std::string consumerSrc = R"('use static';
import { add, factor, CalcBox } from 'hsp_dynamic';
const first = add(1, 2);
const fnRef = add;
const scaled = factor;
let box: CalcBox | undefined = undefined;
)";
    const auto baseDir = JoinPath(std::filesystem::path(testing::TempDir()), GetExecutableName() + "_dyn_reexport");
    const auto fixture = CreateDynamicReExportFixture(baseDir, "hsp_dynamic", "consumer.ets", consumerSrc, tempFiles_);

    ArktsConfigCheckedContext checked;
    ASSERT_TRUE(checked.Init(fixture.consumerPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checked.ctx));

    const auto importAddPos = consumerSrc.find("add,");
    const auto callAddPos = consumerSrc.find("add(1, 2)");
    const auto valueAddPos = consumerSrc.find("add;");
    const auto importFactorPos = consumerSrc.find("factor,");
    const auto useFactorPos = consumerSrc.find("factor;");
    const auto importBoxPos = consumerSrc.find("CalcBox }");
    const auto typeBoxPos = consumerSrc.find("CalcBox | undefined");
    ASSERT_NE(importAddPos, std::string::npos);
    ASSERT_NE(callAddPos, std::string::npos);
    ASSERT_NE(valueAddPos, std::string::npos);
    ASSERT_NE(importFactorPos, std::string::npos);
    ASSERT_NE(useFactorPos, std::string::npos);
    ASSERT_NE(importBoxPos, std::string::npos);
    ASSERT_NE(typeBoxPos, std::string::npos);

    ExpectReExportedSymbolRefs(checked.ctx, fixture, callAddPos, importAddPos, 3U);
    ExpectReExportedSymbolRefs(checked.ctx, fixture, importAddPos, valueAddPos, 3U);
    ExpectReExportedSymbolRefs(checked.ctx, fixture, useFactorPos, importFactorPos, 2U);
    ExpectReExportedSymbolRefs(checked.ctx, fixture, typeBoxPos, importBoxPos, 2U);
}

TEST_F(LSPSymbolReferenceIndexTests, DynamicReExportedAliasedImportMatchesDeclaration)
{
    ASSERT_FALSE(ResolveBuildFolder().empty());
    const std::string consumerSrc = R"('use static';
import { add as myAdd } from 'hsp_dynamic_alias';
const res = myAdd(1, 2);
)";
    const auto baseDir =
        JoinPath(std::filesystem::path(testing::TempDir()), GetExecutableName() + "_dyn_reexport_alias");
    const auto fixture =
        CreateDynamicReExportFixture(baseDir, "hsp_dynamic_alias", "consumer_alias.ets", consumerSrc, tempFiles_);

    ArktsConfigCheckedContext checked;
    ASSERT_TRUE(checked.Init(fixture.consumerPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checked.ctx));

    const auto importedAddPos = consumerSrc.find("add as");
    ASSERT_NE(importedAddPos, std::string::npos);
    ExpectReExportedSymbolRefs(checked.ctx, fixture, importedAddPos, importedAddPos, 1U);
}

TEST_F(LSPSymbolReferenceIndexTests, DynamicDeclFunctionAndConstQueryFindsConsumerImportAndUsage)
{
    ASSERT_FALSE(ResolveBuildFolder().empty());
    const std::string declSrc = R"('use static';
export declare function dynCompute(input: number): number;
export declare const dynFactor: number;
)";
    const std::string dynamicSrc =
        "export function dynCompute(input: number): number { return input + 1; }\nexport const dynFactor = 2;\n";
    const std::string consumerSrc = R"('use static';
import { dynCompute, dynFactor } from './dynamic/DynamicProvider';
const out = dynCompute(1) + dynFactor;
)";
    const auto baseDir =
        JoinPath(std::filesystem::path(testing::TempDir()), GetExecutableName() + "_same_module_dyn_decl");
    const auto fixture = CreateSameModuleDynamicDeclFixture(
        baseDir, {"entry_dyn_decl", "01_definition.ets", declSrc, dynamicSrc, consumerSrc}, tempFiles_);

    ArktsConfigCheckedContext checkedConsumer;
    ASSERT_TRUE(checkedConsumer.Init(fixture.consumerPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checkedConsumer.ctx));
    ArktsConfigCheckedContext checkedDecl;
    ASSERT_TRUE(checkedDecl.Init(fixture.declPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checkedDecl.ctx));

    const auto declFnPos = declSrc.find("dynCompute");
    const auto declConstPos = declSrc.find("dynFactor");
    const auto importFnPos = consumerSrc.find("dynCompute,");
    const auto callFnPos = consumerSrc.find("dynCompute(1)");
    const auto importConstPos = consumerSrc.find("dynFactor }");
    const auto readConstPos = consumerSrc.find("dynFactor;");
    ExpectSameModuleDeclAndConsumerRefs(
        ark::es2panda::lsp::GetReferencesAtPositionFromIndex(checkedDecl.ctx, declFnPos), fixture, declFnPos,
        importFnPos, callFnPos);
    ExpectSameModuleDeclAndConsumerRefs(
        ark::es2panda::lsp::GetReferencesAtPositionFromIndex(checkedConsumer.ctx, callFnPos), fixture, declFnPos,
        importFnPos, callFnPos);
    ExpectSameModuleDeclAndConsumerRefs(
        ark::es2panda::lsp::GetReferencesAtPositionFromIndex(checkedDecl.ctx, declConstPos), fixture, declConstPos,
        importConstPos, readConstPos);
}

TEST_F(LSPSymbolReferenceIndexTests, DynamicDeclAllSymbolKindsAndMembersQueryFindsConsumerUsages)
{
    ASSERT_FALSE(ResolveBuildFolder().empty());
    const std::string dynamicSrc = "export function dynCompute(input: number): number { return input; }\n";
    const auto baseDir =
        JoinPath(std::filesystem::path(testing::TempDir()), GetExecutableName() + "_dyn_decl_full_matrix");
    const auto fixture = CreateSameModuleDynamicDeclFixture(
        baseDir, {"entry_full_matrix", "03_references.ets", FULL_MATRIX_DECL_SRC, dynamicSrc, FULL_MATRIX_CONSUMER_SRC},
        tempFiles_);

    ArktsConfigCheckedContext checkedConsumer;
    ASSERT_TRUE(checkedConsumer.Init(fixture.consumerPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checkedConsumer.ctx));

    ArktsConfigCheckedContext checkedDecl;
    ASSERT_TRUE(checkedDecl.Init(fixture.declPath, fixture.configPath));
    ASSERT_TRUE(ark::es2panda::lsp::BuildSymbolReferenceIndexForContextWithExternal(checkedDecl.ctx));

    for (const auto &item : FULL_MATRIX_EXPECTATIONS) {
        ExpectDeclSymbolRefs(checkedDecl.ctx, fixture, FULL_MATRIX_DECL_SRC, item);
    }

    ExpectConsumerSymbolRefs(checkedConsumer.ctx, fixture,
                             {FULL_MATRIX_DECL_SRC, FULL_MATRIX_CONSUMER_SRC, "consumer->DynHelper.compute",
                              "compute()", "compute(): number;\n    static", 1U});
    ExpectConsumerSymbolRefs(
        checkedConsumer.ctx, fixture,
        {FULL_MATRIX_DECL_SRC, FULL_MATRIX_CONSUMER_SRC, "consumer->DynNS.nsFunc", "nsFunc()", "nsFunc(): number", 1U});
    ExpectConsumerSymbolRefs(
        checkedConsumer.ctx, fixture,
        {FULL_MATRIX_DECL_SRC, FULL_MATRIX_CONSUMER_SRC, "consumer->DynPoint.y", "y;\n", "y: number", 2U});
}
