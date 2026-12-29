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

#include "lsp_api_test.h"

#include "lsp/include/internal_api.h"
#include "public/es2panda_lib.h"
#include "util/diagnosticEngine.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <gtest/gtest.h>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace {

using ark::es2panda::lsp::Initializer;
using ark::es2panda::util::DiagnosticType;

class LspIncrementalPrepareTest : public LSPAPITests {};

constexpr int INCREMENTAL_PREPARE_REPARSE = 0;
constexpr int INCREMENTAL_PREPARE_REUSE_AST = 1;
constexpr int LSP_API_SUCCESS = 0;
constexpr size_t SOURCE_FILE_INDEX = 0;
constexpr size_t UNRELATED_FILE_INDEX = 1;
constexpr size_t CONSUMER_FILE_INDEX = 2;
constexpr bool FILE_CHANGED = true;
constexpr bool FILE_UNCHANGED = false;

bool HasDiagnosticContaining(const DiagnosticReferences &diagnostics, std::string_view text)
{
    return std::any_of(diagnostics.diagnostic.begin(), diagnostics.diagnostic.end(),
                       [text](const auto &diagnostic) { return diagnostic.message_.find(text) != std::string::npos; });
}

void WriteFile(const std::string &fileName, const std::string &text)
{
    std::ofstream out {fileName, std::ios::trunc};
    ASSERT_TRUE(out.is_open());
    out << text;
}

bool HasDiagnosticsOfType(es2panda_Context *ctx, DiagnosticType type)
{
    auto *rawCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(ctx);
    return !rawCtx->diagnosticEngine->GetDiagnosticStorage(type).empty();
}

void PrepareAndCheck(const es2panda_Impl *publicApi, es2panda_Context *&ctx, const std::string &fileName,
                     const std::string &text, bool isChanged)
{
    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, fileName.c_str(), text.c_str(), isChanged),
              INCREMENTAL_PREPARE_REPARSE);
    ctx = publicApi->ProceedToState(ctx, ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctx, nullptr);
}

void WritePrepareAndCheck(const es2panda_Impl *publicApi, es2panda_Context *&ctx, const std::string &fileName,
                          const std::string &text)
{
    ASSERT_NO_FATAL_FAILURE(WriteFile(fileName, text));
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, fileName, text, FILE_CHANGED));
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareInvalidatesChangedExportWithoutClearingUnrelatedProgram)
{
    std::vector<std::string> files = {
        "source.ats",
        "unrelated.ats",
        "consumer.ats",
    };
    std::vector<std::string> texts = {
        R"ETS(export class Source {})ETS",
        R"ETS(export class Unrelated {})ETS",
        R"ETS(
            import { Source } from "./source.ats";
            import { Unrelated } from "./unrelated.ats";
            let value: Source | null = null;
            let unrelated: Unrelated | null = null;
            console.log(value, unrelated);
        )ETS",
    };
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &sourceFile = filePaths[SOURCE_FILE_INDEX];
    const auto &unrelatedFile = filePaths[UNRELATED_FILE_INDEX];
    const auto &consumerFile = filePaths[CONSUMER_FILE_INDEX];
    const auto &unrelatedText = texts[UNRELATED_FILE_INDEX];
    const auto &consumerText = texts[CONSUMER_FILE_INDEX];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    Initializer initializer;
    auto *ctx = initializer.CreateContext(consumerFile.c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctx, nullptr);
    ASSERT_EQ(publicApi->ContextState(ctx), ES2PANDA_STATE_CHECKED);
    ASSERT_EQ(lspApi->getSemanticDiagnostics(ctx).diagnostic.size(), 0U);

    const std::string changedSource = R"ETS(export class RenamedSource {})ETS";
    ASSERT_NO_FATAL_FAILURE(WriteFile(sourceFile, changedSource));

    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, sourceFile.c_str(), changedSource.c_str(), FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);

    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, sourceFile.c_str()), LSP_API_SUCCESS);
    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, unrelatedFile.c_str(), unrelatedText.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, consumerFile.c_str(), consumerText.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    initializer.DestroyContext(ctx);

    auto *verifyCtx = initializer.CreateContext(consumerFile.c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(verifyCtx, nullptr);
    const auto diagnostics = lspApi->getSemanticDiagnostics(verifyCtx);
    EXPECT_GT(diagnostics.diagnostic.size(), 0U);
    EXPECT_TRUE(HasDiagnosticContaining(diagnostics, "Source"));
    EXPECT_FALSE(HasDiagnosticContaining(diagnostics, "Unrelated"));

    initializer.DestroyContext(verifyCtx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareChangedFileCanProceedToChecked)
{
    std::vector<std::string> files = {"changed.ats"};
    std::vector<std::string> texts = {
        R"ETS(
            export function value(): int {
                return 1;
            }
        )ETS",
    };
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &changedFile = filePaths[SOURCE_FILE_INDEX];
    const auto &initialText = texts[SOURCE_FILE_INDEX];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {initialText};
    auto *ctx = initializer.CreateContextWithCache(changedFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);
    ASSERT_EQ(publicApi->ContextState(ctx), ES2PANDA_STATE_CHECKED);

    const std::string changedText = R"ETS(
        export function value(): int {
            return 2;
        }
    )ETS";
    ASSERT_NO_FATAL_FAILURE(WriteFile(changedFile, changedText));

    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, changedFile.c_str(), changedText.c_str(), FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ctx = publicApi->ProceedToState(ctx, ES2PANDA_STATE_CHECKED);
    const auto diagnostics = lspApi->getSemanticDiagnostics(ctx);
    ASSERT_EQ(publicApi->ContextState(ctx), ES2PANDA_STATE_CHECKED)
        << publicApi->ContextErrorMessage(ctx) << " diagnostic count=" << diagnostics.diagnostic.size();

    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReparsesWhenSourceDiffersDespiteUnchangedFlag)
{
    std::vector<std::string> files = {
        "provider.ets",
        "consumer.ets",
    };
    std::vector<std::string> texts = {
        R"ETS(export function A(): string { return "ok"; })ETS",
        R"ETS(
            import { A } from "./provider.ets";
            let x: string = A();
        )ETS",
    };
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &providerFile = filePaths[0];
    const auto &consumerFile = filePaths[1];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    Initializer initializer;
    auto *ctx = initializer.CreateContext(consumerFile.c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(ctx, nullptr);

    const std::string modifiedProvider = R"ETS(export function A(): number { return 1; })ETS";
    ASSERT_NO_FATAL_FAILURE(WriteFile(providerFile, modifiedProvider));

    // Even if caller passes FILE_UNCHANGED (e.g. after cache recycle + immediate save),
    // C++ must detect that targetProgram->SourceCode() differs from modifiedProvider and force reparse.
    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, providerFile.c_str(), modifiedProvider.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);

    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReparsesCrlfToLfAndAlignsDefinitionOffset)
{
    const std::string crlfText = "function targetFn(): int {\r\n    return 1;\r\n}\r\nlet res = targetFn();\r\n";
    const std::string lfText = "function targetFn(): int {\n    return 1;\n}\nlet res = targetFn();\n";
    auto filePaths = CreateTempFile({"crlf_def.ets"}, {crlfText});
    ASSERT_EQ(filePaths.size(), 1U);
    const auto &crlfFile = filePaths[0];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {crlfText};
    auto *ctx = initializer.CreateContextWithCache(crlfFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);
    ASSERT_EQ(publicApi->ContextState(ctx), ES2PANDA_STATE_CHECKED);

    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, crlfFile.c_str(), lfText.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ctx = publicApi->ProceedToState(ctx, ES2PANDA_STATE_CHECKED);
    ASSERT_EQ(publicApi->ContextState(ctx), ES2PANDA_STATE_CHECKED);

    const std::string targetName = "targetFn";
    const size_t declPos = lfText.find(targetName);
    const size_t callPos = lfText.rfind(targetName);
    ASSERT_NE(declPos, std::string::npos);
    ASSERT_NE(callPos, std::string::npos);
    ASSERT_NE(declPos, callPos);

    const auto def = lspApi->getDefinitionAtPosition(ctx, callPos);
    EXPECT_EQ(def.fileName, crlfFile);
    EXPECT_EQ(def.start, declPos);
    EXPECT_EQ(def.length, targetName.size());

    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, crlfFile.c_str(), lfText.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);

    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReimportingDeletedDependantAvoidsRuntimeNameClash)
{
    constexpr size_t leafFileIndex = 0;
    constexpr size_t entryFileIndex = 2;
    const std::vector<std::string> files = {"clash_leaf.ets", "clash_middle.ets", "clash_entry.ets"};
    const std::vector<std::string> texts = {
        "export function foo(): number { return 1; }\n",
        "import { foo } from './clash_leaf.ets';\n"
        "export function bar(): void { let x: number = foo(); console.log(x); }\n",
        "import { bar } from './clash_middle.ets';\nexport function main(): void { bar(); }\n"
        "export function missRet(flag: boolean): number { if (flag) { return 1; } }\n"};
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &leafFile = filePaths[leafFileIndex];
    const auto &entryFile = filePaths[entryFileIndex];
    const auto &entryText = texts[entryFileIndex];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ASSERT_NE(publicApi, nullptr);
    ASSERT_NE(lspApi, nullptr);

    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {entryText};
    auto *ctx = initializer.CreateContextWithCache(entryFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_TRUE(HasDiagnosticContaining(lspApi->getSemanticDiagnostics(ctx), "Not all code paths return a value"));

    const std::string leafUpdatedText = "export function foo(): string { return 'hello'; }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, leafFile, leafUpdatedText));

    // Deleting leaf's dependants drops middle and entry; re-preparing entry must re-import middle without clashing.
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, leafFile.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, entryFile, entryText, FILE_UNCHANGED));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_TRUE(HasDiagnosticContaining(lspApi->getSemanticDiagnostics(ctx), "Not all code paths return a value"));
    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareCircularDependencyPreservesReverseInvalidation)
{
    constexpr size_t xFileIndex = 0;
    constexpr size_t yFileIndex = 1;
    const std::vector<std::string> files = {"cycle_x.ets", "cycle_y.ets"};
    const std::vector<std::string> texts = {
        "import { g } from './cycle_y.ets';\nexport function f(): number { return 1; }\n"
        "export function useG(): void { let v: number = g(); console.log(v); }\n",
        "import { f } from './cycle_x.ets';\nexport function g(): number { return 1; }\n"
        "export function useF(): void { let v: number = f(); console.log(v); }\n"};
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &xFile = filePaths[xFileIndex];
    const auto &yFile = filePaths[yFileIndex];
    const auto &yInitialText = texts[yFileIndex];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ASSERT_NE(publicApi, nullptr);
    ASSERT_NE(lspApi, nullptr);

    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {texts[xFileIndex]};
    auto *ctx = initializer.CreateContextWithCache(xFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::SEMANTIC));

    // Round 1: change X and evict Y while keeping X's outgoing edge to Y in the dependency graph.
    const std::string xUpdatedText =
        "import { g } from './cycle_y.ets';\nexport function f(): string { return 'a'; }\n"
        "export function useG(): void { let v: number = g(); console.log(v); }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, xFile, xUpdatedText));
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, xFile.c_str()), LSP_API_SUCCESS);
    ASSERT_EQ(publicApi->IncrementalPrepareProgram(ctx, xFile.c_str(), xUpdatedText.c_str(), FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, yFile, yInitialText, FILE_UNCHANGED));
    EXPECT_TRUE(HasDiagnosticContaining(lspApi->getSemanticDiagnostics(ctx),
                                        "Type 'String' cannot be assigned to type 'Double'"));

    // Round 2: fix f() usage in Y, change g(), evict X, and verify X reparses and reports g() mismatch.
    const std::string yUpdatedText =
        "import { f } from './cycle_x.ets';\nexport function g(): string { return 'b'; }\n"
        "export function useF(): void { let v: string = f(); console.log(v); }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, yFile, yUpdatedText));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::SEMANTIC));
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, yFile.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, xFile, xUpdatedText, FILE_UNCHANGED));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_TRUE(HasDiagnosticContaining(lspApi->getSemanticDiagnostics(ctx),
                                        "Type 'String' cannot be assigned to type 'Double'"));
    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareThreeFileCyclePreservesTransitiveInvalidation)
{
    constexpr size_t xFileIndex = 0;
    constexpr size_t zFileIndex = 2;
    const std::vector<std::string> files = {"cycle3_x.ets", "cycle3_y.ets", "cycle3_z.ets"};
    const std::vector<std::string> texts = {
        "import { mid } from './cycle3_y.ets';\nexport function root(): number { return 1; }\n"
        "export function useMid(): void { let m: number = mid(); console.log(m); }\n",
        "import { leaf } from './cycle3_z.ets';\nexport function mid(): number { return leaf(); }\n",
        "import { root } from './cycle3_x.ets';\nexport function leaf(): number { return 1; }\n"
        "export function useRoot(): void { let r: number = root(); console.log(r); }\n"};
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &xFile = filePaths[xFileIndex];
    const auto &zFile = filePaths[zFileIndex];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ASSERT_NE(publicApi, nullptr);
    ASSERT_NE(lspApi, nullptr);

    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {texts[xFileIndex]};
    auto *ctx = initializer.CreateContextWithCache(xFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);

    // Round 1: edit X and evict Y and Z without reopening Y.
    const std::string xUpdatedText =
        "import { mid } from './cycle3_y.ets';\nexport function root(): string { return 'x'; }\n"
        "export function useMid(): void { let m: number = mid(); console.log(m); }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, xFile, xUpdatedText));
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, xFile.c_str()), LSP_API_SUCCESS);

    // Round 2: edit Z directly; transitive edge Z <- Y <- X must survive so X gets invalidated and reparses.
    const std::string zUpdatedText =
        "import { root } from './cycle3_x.ets';\nexport function leaf(): string { return 'z'; }\n"
        "export function useRoot(): void { let r: string = root(); console.log(r); }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, zFile, zUpdatedText));
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, zFile.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, xFile, xUpdatedText, FILE_UNCHANGED));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    initializer.DestroyContext(ctx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReparsesLazyCheckedExternalDependant)
{
    constexpr size_t leafFileIndex = 0;
    constexpr size_t middleFileIndex = 1;
    constexpr size_t entryFileIndex = 2;
    const std::vector<std::string> files = {"lazy_leaf.ets", "lazy_middle.ets", "lazy_entry.ets"};
    const std::vector<std::string> texts = {
        "export class Leaf { foo(): number { return 1; } }\n",
        "import { Leaf } from './lazy_leaf.ets';\n"
        "export class Middle { bar(): void { let x: number = new Leaf().foo(); console.log(x); } }\n",
        "import { Middle } from './lazy_middle.ets';\nexport function main(): void { new Middle().bar(); }\n"};
    const auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());
    const auto &leafFile = filePaths[leafFileIndex];
    const auto &middleFile = filePaths[middleFileIndex];
    const auto &entryFile = filePaths[entryFileIndex];

    auto *publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    auto *lspApi = GetImpl();
    ASSERT_NE(publicApi, nullptr);
    ASSERT_NE(lspApi, nullptr);

    ark::es2panda::EHeap::Scope eheapScope;
    Initializer initializer;
    std::vector<std::string> activeTexts {texts[entryFileIndex]};
    auto *ctx = initializer.CreateContextWithCache(entryFile.c_str(), ES2PANDA_STATE_CHECKED, activeTexts);
    ASSERT_NE(ctx, nullptr);

    const std::string leafUpdatedText = "export class Leaf { foo(): string { return 'hello'; } }\n";
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(publicApi, ctx, leafFile, leafUpdatedText));
    ASSERT_EQ(lspApi->DeleteDependantProgramsForFiles(ctx, leafFile.c_str()), LSP_API_SUCCESS);

    // Recompiling entry first re-imports middle only as a lazy-checked external program.
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, entryFile, texts[entryFileIndex], FILE_UNCHANGED));
    // Querying middle afterwards must reparse it because its AST never completed full analysis.
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(publicApi, ctx, middleFile, texts[middleFileIndex], FILE_UNCHANGED));
    EXPECT_FALSE(HasDiagnosticsOfType(ctx, DiagnosticType::FATAL));
    EXPECT_TRUE(HasDiagnosticContaining(lspApi->getSemanticDiagnostics(ctx),
                                        "Type 'String' cannot be assigned to type 'Double'"));
    ASSERT_EQ(
        publicApi->IncrementalPrepareProgram(ctx, middleFile.c_str(), texts[middleFileIndex].c_str(), FILE_UNCHANGED),
        INCREMENTAL_PREPARE_REUSE_AST);
    initializer.DestroyContext(ctx);
}

std::string ResolveBuildFolderForTest()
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

std::string BuildStdlibDependenciesJsonForTest(const std::string &buildDir)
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

std::string WriteModuleFileForTest(const std::filesystem::path &path, const std::string &contents)
{
    std::filesystem::create_directories(path.parent_path());
    std::ofstream out(path, std::ios::trunc);
    out << contents;
    out.close();
    return path.string();
}

std::string WriteSwitchModuleConfig(const std::filesystem::path &dir, const std::string &pkg,
                                    const std::string &pathsJson, const std::string &stdlibDeps)
{
    const std::string json = R"({"compilerOptions": {"package": ")" + pkg + R"(", "baseUrl": ")" + dir.string() +
                             R"(", "paths":)" + pathsJson + R"(, "dependencies":{)" + stdlibDeps + "}}}";
    return WriteModuleFileForTest(dir / "arktsconfig.json", json);
}

struct SwitchTestSession {
    const es2panda_Impl *publicApi {nullptr};
    LSPAPI const *lspApi {nullptr};
    std::unique_ptr<es2panda_Config, void (*)(es2panda_Config *)> config {nullptr, nullptr};
    std::unique_ptr<es2panda_Context, void (*)(es2panda_Context *)> context {nullptr, nullptr};
    es2panda_Context *rawCtx {nullptr};
};

void DestroyTestConfig(es2panda_Config *cfg)
{
    if (auto *api = es2panda_GetImpl(ES2PANDA_LIB_VERSION); api != nullptr && cfg != nullptr) {
        api->DestroyConfigWithoutLog(cfg);
    }
}

void DestroyTestContext(es2panda_Context *ctx)
{
    if (auto *api = es2panda_GetImpl(ES2PANDA_LIB_VERSION); api != nullptr && ctx != nullptr) {
        api->DestroyContext(ctx);
    }
}

void CreateSwitchTestSession(const std::string &configPath, const std::string &entryFile, const std::string &entryText,
                             SwitchTestSession &out)
{
    out.publicApi = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    out.lspApi = GetImpl();
    ASSERT_NE(out.publicApi, nullptr);
    ASSERT_NE(out.lspApi, nullptr);
    ASSERT_NE(out.lspApi->SwitchArkTsConfig, nullptr);

    const auto configOption = "--arktsconfig=" + configPath;
    std::array<const char *, 2U> args = {entryFile.c_str(), configOption.c_str()};
    out.config = {out.publicApi->CreateConfig(args.size(), args.data()), DestroyTestConfig};
    ASSERT_NE(out.config, nullptr);

    out.context = {out.publicApi->CreateCacheContextFromString(out.config.get(), entryText.c_str(), entryFile.c_str(),
                                                               nullptr, false, true),
                   DestroyTestContext};
    ASSERT_NE(out.context, nullptr);
    out.rawCtx = out.publicApi->ProceedToState(out.context.get(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(out.rawCtx, nullptr);
}

TEST_F(LspIncrementalPrepareTest, HasLspCapabilityReportsSwitchArkTsConfig)
{
    EXPECT_TRUE(HasLspCapability("switchArkTsConfig"));
    EXPECT_FALSE(HasLspCapability("nonexistentCapability"));
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigSupportsPureStaticCrossModuleNavigationAndAstReuse)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_cfg_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());
    const std::string harText =
        "'use static'\nexport class HarUtil { static greet(): string { return 'hello'; } }\n"
        "export function harHelper(): number { return 42; }\n";
    const std::string entryText =
        "'use static'\nimport { HarUtil, harHelper } from 'har/HarUtil';\n"
        "export function useHar(): string { let n: number = harHelper(); return HarUtil.greet() + n; }\n";
    const auto harDir = tempRoot / "har";
    const auto entryDir = tempRoot / "entry";
    const auto harFile = WriteModuleFileForTest(harDir / "HarUtil.ets", harText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"har": [")" + harDir.string() + R"("]})", stdlibDeps);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_EQ(session.publicApi->ContextState(session.rawCtx), ES2PANDA_STATE_CHECKED);
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    const auto defOffset = entryText.find("harHelper();");
    ASSERT_NE(defOffset, std::string::npos);
    EXPECT_EQ(session.lspApi->getDefinitionAtPosition(session.rawCtx, defOffset).fileName, harFile);
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, (tempRoot / "missing/arktsconfig.json").c_str()), -1);
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, nullptr), -1);

    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harText, FILE_CHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), entryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
    EXPECT_EQ(
        session.publicApi->IncrementalPrepareProgram(session.rawCtx, harFile.c_str(), harText.c_str(), FILE_UNCHANGED),
        INCREMENTAL_PREPARE_REUSE_AST);
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigEnforcesModuleDependencyIsolation)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_iso_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    WriteModuleFileForTest(entryDir / "EntryHelper.ets",
                           "'use static'\nexport function entryOnlyFn(): number { return 1; }\n");
    const std::string harBadText =
        "'use static'\nimport { entryOnlyFn } from 'entry/EntryHelper';\n"
        "export function bad(): number { return entryOnlyFn(); }\n";
    const auto harFile = WriteModuleFileForTest(harDir / "HarBad.ets", harBadText);
    const std::string seedText = "'use static'\nexport let seed = 1;\n";
    const auto entrySeedFile = WriteModuleFileForTest(entryDir / "EntrySeed.ets", seedText);
    const auto entryConfig = WriteSwitchModuleConfig(
        entryDir, "entry", R"({"entry": [")" + entryDir.string() + R"("], "har": [")" + harDir.string() + R"("]})",
        stdlibDeps);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entrySeedFile, seedText, session));

    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harBadText, FILE_CHANGED));
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigIsolatesDiagnosticsAndRefreshesProgramModule)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_diag_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const std::string harText = "'use static'\nexport function h(): number { return 1; }\n";
    const std::string entryText = "'use static'\nexport function e(): number { return 2; }\n";
    const auto harFile = WriteModuleFileForTest(harDir / "HarSeed.ets", harText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "EntryTarget.ets", entryText);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);
    const auto malformedConfig = WriteModuleFileForTest(tempRoot / "bad/arktsconfig.json", "{ invalid json");

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(harConfig, harFile, harText, session));
    ASSERT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    // Malformed target config must fail cleanly without polluting the active context's DiagnosticEngine.
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, malformedConfig.c_str()), -1);
    EXPECT_FALSE(HasDiagnosticsOfType(session.rawCtx, DiagnosticType::ARKTS_CONFIG_ERROR));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    // Simulate a file first introduced under a mismatched config, then re-prepared under entryConfig.
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_CHANGED));
    auto *internalCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(session.rawCtx);
    EXPECT_NE(internalCtx->parserProgram->ModuleName().rfind("entry.", 0), 0U);

    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_CHANGED));
    EXPECT_EQ(internalCtx->parserProgram->ModuleName(), "entry.EntryTarget");
}

bool HasExternalModuleProgram(const ark::es2panda::public_lib::Context *ctx, std::string_view filePath)
{
    const auto &modules = ctx->parserProgram->GetExternalPrograms()->Get<ark::es2panda::util::ModuleKind::MODULE>();
    return std::any_of(modules.begin(), modules.end(), [filePath](const auto *program) {
        return program != nullptr && program->AbsoluteName().Utf8() == filePath;
    });
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigPreservesCrossModuleReverseInvalidation)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_rev_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const std::string harText = "'use static'\nexport function harHelper(): number { return 42; }\n";
    const std::string entryText =
        "'use static'\nimport { harHelper } from 'har/HarUtil';\n"
        "export function useHar(): number { return harHelper(); }\n";
    const auto harFile = WriteModuleFileForTest(harDir / "HarUtil.ets", harText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"har": [")" + harDir.string() + R"("]})", stdlibDeps);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    // 1st cross-module switch + recompile of har must keep entry <-> har dependency graph intact after switching back.
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harText, FILE_CHANGED));
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_UNCHANGED));
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), entryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    auto *internalCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(session.rawCtx);
    EXPECT_TRUE(HasExternalModuleProgram(internalCtx, harFile));

    // Edit har signature, invalidate dependants, then verify entry recompiles and observes the type mismatch.
    const std::string updatedHar = "'use static'\nexport function harHelper(): string { return 'changed'; }\n";
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_EQ(session.lspApi->DeleteDependantProgramsForFiles(session.rawCtx, harFile.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(WritePrepareAndCheck(session.publicApi, session.rawCtx, harFile, updatedHar));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), entryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    session.rawCtx = session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED);
    ASSERT_NE(session.rawCtx, nullptr);
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigRefreshesStaleIntraModuleTransitiveDependency)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_transitive_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const auto harPrivateDir = tempRoot / "har_private";
    WriteModuleFileForTest(harPrivateDir / "Secret.ets",
                           "'use static'\nexport function secretValue(): number { return 7; }\n");
    const std::string harInternalText =
        "'use static'\nimport { secretValue } from 'harPrivate/Secret';\n"
        "export function readSecret(): number { return secretValue(); }\n";
    WriteModuleFileForTest(harDir / "HarInternal.ets", harInternalText);
    const std::string harEntryText =
        "'use static'\nimport { readSecret } from './HarInternal';\n"
        "export function getHar(): number { return readSecret(); }\n";
    const auto harEntryFile = WriteModuleFileForTest(harDir / "HarEntry.ets", harEntryText);
    const std::string entryText =
        "'use static'\nimport { getHar } from 'har/HarEntry';\n"
        "export function mainFn(): number { return getHar(); }\n";
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"har": [")" + harDir.string() + R"("]})", stdlibDeps);
    const auto harConfig =
        WriteSwitchModuleConfig(harDir, "har", R"({"harPrivate": [")" + harPrivateDir.string() + R"("]})", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(
        PrepareAndCheck(session.publicApi, session.rawCtx, harEntryFile, harEntryText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, harEntryFile.c_str(), harEntryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigRefreshesOnReusePathAndDeletedDiskFile)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_deleted_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto harDir = tempRoot / "har";
    const auto entryDir = tempRoot / "entry";
    const std::string harText = "'use static'\nexport function h(): number { return 1; }\n";
    const std::string entryText = "'use static'\nexport function e(): number { return 2; }\n";
    const auto harFile = WriteModuleFileForTest(harDir / "HarSeed.ets", harText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "EntryTarget.ets", entryText);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(harConfig, harFile, harText, session));
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_CHANGED));

    std::error_code ec;
    ASSERT_TRUE(std::filesystem::remove(entryFile, ec));
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, entryFile, entryText, FILE_UNCHANGED));
    auto *internalCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(session.rawCtx);
    EXPECT_EQ(internalCtx->parserProgram->ModuleName(), "entry.EntryTarget");
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigRefreshesReExportChainAndGuardsNullFileName)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_reexport_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const auto harPrivateDir = tempRoot / "har_private";
    WriteModuleFileForTest(harPrivateDir / "Secret.ets",
                           "'use static'\nexport function secretValue(): number { return 11; }\n");
    WriteModuleFileForTest(harDir / "HarInternal.ets",
                           "'use static'\nimport { secretValue } from 'harPrivate/Secret';\n"
                           "export function readSecret(): number { return secretValue(); }\n");
    const std::string harBarrelText = "'use static'\nexport { readSecret } from './HarInternal';\n";
    const auto harBarrelFile = WriteModuleFileForTest(harDir / "HarBarrel.ets", harBarrelText);
    const std::string entryText =
        "'use static'\nimport { readSecret } from 'har/HarBarrel';\n"
        "export function mainFn(): number { return readSecret(); }\n";
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"har": [")" + harDir.string() + R"("]})", stdlibDeps);
    const auto harConfig =
        WriteSwitchModuleConfig(harDir, "har", R"({"harPrivate": [")" + harPrivateDir.string() + R"("]})", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, nullptr, "", FILE_UNCHANGED), -1);
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, "", "", FILE_UNCHANGED), -1);

    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(
        PrepareAndCheck(session.publicApi, session.rawCtx, harBarrelFile, harBarrelText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
    EXPECT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, harBarrelFile.c_str(), harBarrelText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareProgramSurvivesDestroyedTemporaryContextPhaseManager)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_phase_uaf_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const std::string entryText = "'use static'\nexport function mainFn(): number { return 1; }\n";
    const std::string harText = "'use static'\nexport function harFn(): number { return 2; }\n";
    const std::string helperText = "'use static'\nexport function helperFn(): number { return 3; }\n";
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto harFile = WriteModuleFileForTest(harDir / "Har.ets", harText);
    const auto helperFile = WriteModuleFileForTest(entryDir / "TempHelper.ets", helperText);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harText, FILE_CHANGED));

    {
        SwitchTestSession tempSession;
        ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, helperFile, helperText, tempSession));
    }
    EXPECT_EQ(
        session.publicApi->IncrementalPrepareProgram(session.rawCtx, harFile.c_str(), harText.c_str(), FILE_UNCHANGED),
        INCREMENTAL_PREPARE_REUSE_AST);

    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    {
        SwitchTestSession tempSession;
        ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, helperFile, helperText, tempSession));
    }
    ASSERT_NO_FATAL_FAILURE(PrepareAndCheck(session.publicApi, session.rawCtx, harFile, harText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

#ifndef PANDA_TARGET_WINDOWS
TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigRefreshesStaleDependencyAcrossSymlinkedBaseUrl)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_symlink_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto realRoot = tempRoot / "real";
    const auto linkRoot = tempRoot / "link";
    const auto entryDir = realRoot / "entry";
    const auto harDir = realRoot / "har";
    const auto harPrivateDir = realRoot / "har_private";
    std::filesystem::create_directories(entryDir);
    std::filesystem::create_directories(harDir);
    std::filesystem::create_directory_symlink(realRoot, linkRoot);

    WriteModuleFileForTest(harPrivateDir / "Secret.ets",
                           "'use static'\nexport function secretValue(): number { return 9; }\n");
    WriteModuleFileForTest(harDir / "HarInternal.ets",
                           "'use static'\nimport { secretValue } from 'harPrivate/Secret';\n"
                           "export function readSecret(): number { return secretValue(); }\n");
    const std::string harEntryText =
        "'use static'\nimport { readSecret } from './HarInternal';\nexport function getHar(): number { return "
        "readSecret(); }\n";
    const auto harEntryFile = WriteModuleFileForTest(harDir / "HarEntry.ets", harEntryText);
    const std::string entryText =
        "'use static'\nimport { getHar } from 'har/HarEntry';\nexport function mainFn(): number { return getHar(); }\n";
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);

    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"har": [")" + harDir.string() + R"("]})", stdlibDeps);
    const std::string symHarJson = R"({"compilerOptions": {"package": "har", "baseUrl": ")" +
                                   (linkRoot / "har").string() + R"(", "paths": {"harPrivate": [")" +
                                   harPrivateDir.string() + R"("]}, "dependencies": {)" + stdlibDeps + "}}}";
    const auto harConfig = WriteModuleFileForTest(realRoot / "har_cfg/arktsconfig.json", symHarJson);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_NO_FATAL_FAILURE(
        PrepareAndCheck(session.publicApi, session.rawCtx, harEntryFile, harEntryText, FILE_UNCHANGED));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}
#endif

TEST_F(LspIncrementalPrepareTest, GetNodeInfosByDefinitionDataFindsTransitiveResolvedDeclarationAfterReuse)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_nodeinfo_trans_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const std::string leafDeclText = "export declare class LeafDecl {\n    run(): void;\n}\n";
    const std::string midText =
        "'use static'\nimport { LeafDecl } from './Leaf';\nexport function makeLeaf(): LeafDecl { return new "
        "LeafDecl(); }\n";
    const std::string mainText =
        "'use static'\nimport { makeLeaf } from './Mid';\nexport function callIt(): void { makeLeaf().run(); }\n";
    const auto leafDeclFile = WriteModuleFileForTest(entryDir / "Leaf.d.ets", leafDeclText);
    WriteModuleFileForTest(entryDir / "Mid.ets", midText);
    const auto mainFile = WriteModuleFileForTest(entryDir / "Main.ets", mainText);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, mainFile, mainText, session));
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, mainFile.c_str(), mainText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);

    const auto runPos = leafDeclText.find("run");
    ASSERT_NE(runPos, std::string::npos);
    const auto nodeInfos = session.lspApi->getNodeInfosByDefinitionData(session.rawCtx, leafDeclFile.c_str(), runPos);
    ASSERT_EQ(nodeInfos.size(), 2U);
    EXPECT_EQ(nodeInfos[0].name, "LeafDecl");
    EXPECT_EQ(nodeInfos[1].name, "run");
}

TEST_F(LspIncrementalPrepareTest, SwitchArkTsConfigRejectsExternallyModifiedCachedConfig)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_switch_stale_cfg_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto harDir = tempRoot / "har";
    const std::string entryText = "'use static'\nexport function entryFn(): number { return 1; }\n";
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ets", entryText);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);
    const auto harConfig = WriteSwitchModuleConfig(harDir, "har", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), LSP_API_SUCCESS);
    ASSERT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), LSP_API_SUCCESS);

    {
        std::ofstream appendHar(harConfig, std::ios::app);
        appendHar << "\n  ";
    }
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, harConfig.c_str()), -1);

    {
        std::ofstream appendEntry(entryConfig, std::ios::app);
        appendEntry << "\n  ";
    }
    EXPECT_EQ(session.lspApi->SwitchArkTsConfig(session.rawCtx, entryConfig.c_str()), -1);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReusesUnchangedLoadedStaticDeclAndRecompilesOnEdit)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_static_decl_reuse_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto sdkDir = tempRoot / "sdk";
    const std::string declText =
        "export declare class BaseError {\n    code: int;\n}\nexport type BaseCb<T> = (v: T) => void;\n";
    const std::string entryText =
        "import { BaseError } from 'fake.base';\nexport function f(e: BaseError): int { return e.code; }\n";
    const auto declFile = WriteModuleFileForTest(sdkDir / "fake.base.d.ats", declText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ats", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"fake.base": [")" + declFile + R"("]})", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, declFile.c_str(), declText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    const auto cbPos = declText.find("BaseCb");
    ASSERT_NE(cbPos, std::string::npos);
    const auto hl = session.lspApi->getDocumentHighlights(session.rawCtx, cbPos);
    EXPECT_FALSE(hl.documentHighlights_.empty());
    const auto qi = session.lspApi->getQuickInfoAtPosition(declFile.c_str(), session.rawCtx, cbPos);
    EXPECT_FALSE(qi.GetKind().empty());

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), entryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    const std::string editedDeclText =
        "export declare class BaseError {\n    code: int;\n    msg: string;\n}\nexport type BaseCb<T> = (v: T) => "
        "void;\n";
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, declFile.c_str(), editedDeclText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareBatchInvalidatesMultipleReverseDependants)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_batch_invalidate_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const std::string depText = "export function helper(): int { return 1; }\n";
    const std::string consumerAText =
        "import { helper } from './dep';\nexport function useA(): int { return helper(); }\n";
    const std::string consumerBText =
        "import { helper } from './dep';\nexport function useB(): int { return helper() + 1; }\n";
    const auto depFile = WriteModuleFileForTest(tempRoot / "dep.ats", depText);
    const auto consumerA = WriteModuleFileForTest(tempRoot / "consumer_a.ats", consumerAText);
    const auto consumerB = WriteModuleFileForTest(tempRoot / "consumer_b.ats", consumerBText);
    const auto configPath = WriteSwitchModuleConfig(tempRoot, "entry", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(configPath, consumerA, consumerAText, session));

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, consumerB.c_str(), consumerBText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    const std::string editedDepText = "export function helperRenamed(): int { return 2; }\n";
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, depFile.c_str(), editedDepText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, consumerA.c_str(), consumerAText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, consumerB.c_str(), consumerBText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReparsesLazyReloadedLocalDeclAfterDependencyEdit)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_local_decl_lazy_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const std::string depText = "export class Helper {}\n";
    const std::string localDeclText =
        "import { Helper } from './dep';\n"
        "export declare class LocalType {}\n"
        "export declare const bad: Helper;\n";
    const std::string entryText =
        "import { LocalType } from './local.types';\n"
        "export function f(x: LocalType): LocalType { return x; }\n";
    const auto depFile = WriteModuleFileForTest(entryDir / "dep.ats", depText);
    const auto localDeclFile = WriteModuleFileForTest(entryDir / "local.types.d.ats", localDeclText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ats", entryText);
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));

    const std::string editedDepText = "export class HelperRenamed {}\n";
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, depFile.c_str(), editedDepText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    ASSERT_EQ(session.lspApi->DeleteDependantProgramsForFiles(session.rawCtx, depFile.c_str()), LSP_API_SUCCESS);

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), entryText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, localDeclFile.c_str(), localDeclText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareDoesNotReuseDynamicInteropDeclaration)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_dyn_decl_no_reuse_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto sdkDir = tempRoot / "sdk";
    const std::string dynDeclText = "export declare let dynVal: number;\n";
    const std::string entryText = "import { dynVal } from 'dyn_mod';\nexport function f(): number { return dynVal; }\n";
    const auto dynDeclFile = WriteModuleFileForTest(sdkDir / "dyn_mod.d.ats", dynDeclText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ats", entryText);
    const std::string deps =
        R"("dyn_mod": {"language": "js", "path": ")" + dynDeclFile + R"(", "ohmUrl": ""}, )" + stdlibDeps;
    const auto entryConfig = WriteSwitchModuleConfig(entryDir, "entry", "{}", deps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));

    auto *rawContext = reinterpret_cast<ark::es2panda::public_lib::Context *>(session.rawCtx);
    auto *dynProgram = rawContext->parser->GetImportPathManager()->FindOrIntroduceProgramForIncremental("dyn_mod");
    ASSERT_NE(dynProgram, nullptr);
    ASSERT_NE(dynProgram->Ast(), nullptr);
    EXPECT_TRUE(dynProgram->Is<ark::es2panda::util::ModuleKind::SOURCE_DECL>());
    EXPECT_TRUE(dynProgram->IsDeclForDynamicStaticInterop());
    EXPECT_TRUE(dynProgram->IsASTLowered());

    ASSERT_EQ(
        session.publicApi->IncrementalPrepareProgram(session.rawCtx, "dyn_mod", dynDeclText.c_str(), FILE_UNCHANGED),
        INCREMENTAL_PREPARE_REPARSE);
}

TEST_F(LspIncrementalPrepareTest, IncrementalPrepareReusedExternalDeclSkipsOwnDiagnosticsUntilEdited)
{
    const auto tempRoot =
        std::filesystem::path(testing::TempDir()) /
        ("lsp_ext_decl_diag_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    tempFiles_.push_back(tempRoot.string());
    const auto stdlibDeps = BuildStdlibDependenciesJsonForTest(ResolveBuildFolderForTest());

    const auto entryDir = tempRoot / "entry";
    const auto sdkDir = tempRoot / "sdk";
    const std::string declText = "export declare class ValidType {}\nexport declare const brokenVal: MissingSdkType;\n";
    const std::string entryText =
        "import { ValidType } from 'broken.sdk';\nexport function f(v: ValidType): ValidType { return v; }\n";
    const auto declFile = WriteModuleFileForTest(sdkDir / "broken.sdk.d.ats", declText);
    const auto entryFile = WriteModuleFileForTest(entryDir / "Entry.ats", entryText);
    const auto entryConfig =
        WriteSwitchModuleConfig(entryDir, "entry", R"({"broken.sdk": [")" + declFile + R"("]})", stdlibDeps);

    ark::es2panda::EHeap::Scope eheapScope;
    SwitchTestSession session;
    ASSERT_NO_FATAL_FAILURE(CreateSwitchTestSession(entryConfig, entryFile, entryText, session));
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    // Recompile the consumer once so ResetContextAndProgram clears ctx->diagnosticEngine while keeping the SDK decl.
    const std::string editedEntryText = entryText + "// edit\n";
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, entryFile.c_str(), editedEntryText.c_str(),
                                                           FILE_CHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);

    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, declFile.c_str(), declText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REUSE_AST);
    EXPECT_EQ(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);

    const std::string editedDeclText =
        "export declare class ValidType {}\nexport declare const brokenVal: MissingSdkType;\n"
        "export declare const extra: int;\n";
    ASSERT_EQ(session.publicApi->IncrementalPrepareProgram(session.rawCtx, declFile.c_str(), editedDeclText.c_str(),
                                                           FILE_UNCHANGED),
              INCREMENTAL_PREPARE_REPARSE);
    ASSERT_EQ(session.publicApi->ProceedToState(session.rawCtx, ES2PANDA_STATE_CHECKED), session.rawCtx);
    EXPECT_GT(session.lspApi->getSemanticDiagnostics(session.rawCtx).diagnostic.size(), 0U);
}

}  // namespace
