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

#include <gtest/gtest.h>

#include <array>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "lsp/include/api.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/lsp_api_guard.h"
#include "public/public.h"

namespace {

using ark::es2panda::lsp::Initializer;

class LspApiWrapperPathsTests : public LSPAPITests {};

// Query offset pushed past the end of the source to exercise the null-token defensive path.
constexpr size_t BEYOND_EOF_POSITION_PADDING = 100;

// Ordinal index of the third element: the last file of the three-file fixtures below
// and the third entry of the sorted node-info / reference vectors.
constexpr size_t THIRD_ELEMENT_INDEX = 2;

// getNodeInfosByDefinitionData resolves fileName against the main program first: the exact main
// file path matches it, a nullptr view and an unknown name both fall back to the main program, so
// all three variants produce identical node-info chains.
TEST_F(LspApiWrapperPathsTests, GetNodeInfosByDefinitionDataResolvesMainProgramByFileName)
{
    std::vector<std::string> files = {"WrapperInfosExport.ats", "WrapperInfosImport.ats"};
    std::vector<std::string> texts = {"export class Alpha {\n    method(): void {}\n}\n",
                                      R"(import { Alpha } from './WrapperInfosExport';

let al: Alpha = new Alpha();
al.method();)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);
    LSPAPI const *lspApi = GetImpl();

    const std::string &source = texts[1];
    const auto queryPos = source.find("al.method");
    ASSERT_NE(queryPos, std::string::npos);

    auto byNullName = lspApi->getNodeInfosByDefinitionData(context, nullptr, queryPos);
    auto byMainName = lspApi->getNodeInfosByDefinitionData(context, filePaths[1].c_str(), queryPos);
    auto byUnknownName = lspApi->getNodeInfosByDefinitionData(context, "unknown_wrapper_file.ats", queryPos);

    auto nullContextResult = lspApi->getNodeInfosByDefinitionData(nullptr, filePaths[1].c_str(), queryPos);
    auto beyondEof = lspApi->getNodeInfosByDefinitionData(context, filePaths[1].c_str(),
                                                          source.size() + BEYOND_EOF_POSITION_PADDING);
    initializer.DestroyContext(context);

    ASSERT_EQ(byNullName.size(), 3U);
    EXPECT_EQ(byNullName[0].name, "ETSGLOBAL");
    EXPECT_EQ(byNullName[1].name, "method");
    EXPECT_EQ(byNullName[THIRD_ELEMENT_INDEX].name, "method");

    ASSERT_EQ(byMainName.size(), byNullName.size());
    for (size_t i = 0; i < byNullName.size(); i++) {
        EXPECT_EQ(byMainName[i].name, byNullName[i].name);
        EXPECT_EQ(byMainName[i].kind, byNullName[i].kind);
    }
    ASSERT_EQ(byUnknownName.size(), byNullName.size());
    for (size_t i = 0; i < byNullName.size(); i++) {
        EXPECT_EQ(byUnknownName[i].name, byNullName[i].name);
        EXPECT_EQ(byUnknownName[i].kind, byNullName[i].kind);
    }

    EXPECT_TRUE(nullContextResult.empty());
    EXPECT_TRUE(beyondEof.empty());
}

// A declaration (.d.ets) import is registered as a SOURCE_DECL external program; passing its
// absolute path makes GetNodeInfosByDefinitionData search the touching token inside that
// external program AST instead of the importer.
TEST_F(LspApiWrapperPathsTests, GetNodeInfosByDefinitionDataReadsExternalDeclarationProgram)
{
    std::vector<std::string> files = {"WrapperDeclExternal.d.ets", "WrapperDeclImporter.ats"};
    std::vector<std::string> texts = {"export class Delta {\n    run(): void {}\n}\n",
                                      R"(import { Delta } from './WrapperDeclExternal';

let d: Delta = new Delta();
d.run();)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);

    // The import must really be registered as a SOURCE_DECL external program.
    auto *parserProgram = reinterpret_cast<ark::es2panda::public_lib::Context *>(context)->parserProgram;
    const auto &externalSources =
        parserProgram->GetExternalPrograms()->Get<ark::es2panda::util::ModuleKind::SOURCE_DECL>();
    ASSERT_EQ(externalSources.size(), 1U);

    LSPAPI const *lspApi = GetImpl();
    const auto queryPos = texts[0].find("run");
    ASSERT_NE(queryPos, std::string::npos);
    auto byExternal = lspApi->getNodeInfosByDefinitionData(context, filePaths[0].c_str(), queryPos);
    initializer.DestroyContext(context);

    ASSERT_EQ(byExternal.size(), 2U);
    EXPECT_EQ(byExternal[0].name, "Delta");
    EXPECT_EQ(byExternal[1].name, "run");
}

// The full public chain getNodeInfosByDefinitionData -> getDefinitionDataFromNode /
// findRenameLocationsFromNode recovers the member-expression property span of `al.method`.
TEST_F(LspApiWrapperPathsTests, NodeInfoChainRoundTripsToDefinitionAndRenameLocation)
{
    std::vector<std::string> files = {"WrapperChainExport.ats", "WrapperChainImport.ats"};
    std::vector<std::string> texts = {"export class Alpha {\n    method(): void {}\n}\n",
                                      R"(import { Alpha } from './WrapperChainExport';

let al: Alpha = new Alpha();
al.method();)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);
    LSPAPI const *lspApi = GetImpl();

    const std::string &source = texts[1];
    const auto queryPos = source.find("al.method");
    ASSERT_NE(queryPos, std::string::npos);

    auto nodeInfos = lspApi->getNodeInfosByDefinitionData(context, nullptr, queryPos);
    ASSERT_FALSE(nodeInfos.empty());

    std::vector<NodeInfo> mutableInfos = nodeInfos;
    std::vector<NodeInfo *> infoPointers;
    infoPointers.reserve(mutableInfos.size());
    for (auto &nodeInfo : mutableInfos) {
        infoPointers.push_back(&nodeInfo);
    }

    const auto definition = lspApi->getDefinitionDataFromNode(context, infoPointers);
    const auto renameLocation = lspApi->findRenameLocationsFromNode(context, infoPointers);
    initializer.DestroyContext(context);

    const size_t methodStart = source.find(".method") + 1U;
    const size_t methodLength = std::string("method").size();
    EXPECT_TRUE(definition.fileName.empty());
    EXPECT_EQ(definition.start, methodStart);
    EXPECT_EQ(definition.length, methodLength);
    EXPECT_TRUE(renameLocation.fileName.empty());
    EXPECT_EQ(renameLocation.start, methodStart);
    EXPECT_EQ(renameLocation.end, methodStart + methodLength);
    EXPECT_EQ(renameLocation.line, methodLength);
}

// Defensive paths of findRenameLocationsFromNode: null context, empty chain, and a chain whose
// kind has no node matcher must all return the zeroed location without crashing.
TEST_F(LspApiWrapperPathsTests, FindRenameLocationsFromNodeDefensivePaths)
{
    Initializer initializer;
    auto *context = initializer.CreateContext("FindRenameLocationsFromNodeDefensivePaths.ats", ES2PANDA_STATE_PARSED,
                                              "let value = 1;\n");
    ASSERT_NE(context, nullptr);
    LSPAPI const *lspApi = GetImpl();

    const ark::es2panda::lsp::RenameLocation zeroed {"", 0U, 0U, 0U};

    auto fromNullContext = lspApi->findRenameLocationsFromNode(nullptr, {});
    EXPECT_EQ(fromNullContext.fileName, zeroed.fileName);
    EXPECT_EQ(fromNullContext.start, zeroed.start);
    EXPECT_EQ(fromNullContext.end, zeroed.end);
    EXPECT_EQ(fromNullContext.line, zeroed.line);

    auto fromEmptyInfos = lspApi->findRenameLocationsFromNode(context, {});
    EXPECT_EQ(fromEmptyInfos.start, zeroed.start);
    EXPECT_EQ(fromEmptyInfos.end, zeroed.end);
    EXPECT_EQ(fromEmptyInfos.line, zeroed.line);

    // TS_ANY_KEYWORD has no entry in the node matcher table, so no child can match.
    std::vector<NodeInfo> unmatchedInfos {NodeInfo {"value", ark::es2panda::ir::AstNodeType::TS_ANY_KEYWORD}};
    std::vector<NodeInfo *> unmatchedPointers {&unmatchedInfos[0]};
    auto fromUnmatchedKind = lspApi->findRenameLocationsFromNode(context, unmatchedPointers);
    EXPECT_EQ(fromUnmatchedKind.start, zeroed.start);
    EXPECT_EQ(fromUnmatchedKind.end, zeroed.end);
    EXPECT_EQ(fromUnmatchedKind.line, zeroed.line);

    // A valid first link followed by an unmatchable second link aborts mid-chain with zeros too.
    std::vector<NodeInfo> mixedInfos {NodeInfo {"value", ark::es2panda::ir::AstNodeType::VARIABLE_DECLARATOR},
                                      NodeInfo {"value", ark::es2panda::ir::AstNodeType::TS_ANY_KEYWORD}};
    std::vector<NodeInfo *> mixedPointers {&mixedInfos[0], &mixedInfos[1]};
    auto fromMixedChain = lspApi->findRenameLocationsFromNode(context, mixedPointers);
    initializer.DestroyContext(context);
    EXPECT_EQ(fromMixedChain.start, zeroed.start);
    EXPECT_EQ(fromMixedChain.end, zeroed.end);
    EXPECT_EQ(fromMixedChain.line, zeroed.line);
}

// getFileReferences aggregates the string-literal spans of every import statement that resolves
// to the searched file across all indexed importers, deduplicated and sorted by file name then
// offset. Null arguments return empty results instead of crashing.
TEST_F(LspApiWrapperPathsTests, GetFileReferencesAggregatesCrossFileImportsSorted)
{
    std::vector<std::string> files = {"FileRefsTarget.ats", "FileRefsImporterA.ats", "FileRefsImporterB.ats"};
    std::vector<std::string> texts = {"export class Sigma {}\n",
                                      R"(import { Sigma } from './FileRefsTarget';
let s: Sigma = new Sigma();)",
                                      R"(import { Sigma } from './FileRefsTarget';
import { Sigma as Tau } from './FileRefsTarget';
let t: Tau = new Tau();)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *contextA = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(contextA, nullptr);
    auto *contextB = initializer.CreateContext(filePaths[2].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(contextB, nullptr);
    LSPAPI const *lspApi = GetImpl();
    ASSERT_TRUE(lspApi->buildSymbolReferenceIndexForContext(contextA));
    ASSERT_TRUE(lspApi->buildSymbolReferenceIndexForContext(contextB));

    auto references = lspApi->getFileReferences(filePaths[0].c_str(), contextA, false);

    auto nullNameReferences = lspApi->getFileReferences(nullptr, contextA, false);
    auto indexReferencesNullContext = lspApi->getReferencesAtPositionFromIndex(nullptr, 0U);
    const bool removedNullFile = lspApi->removeSymbolReferenceIndexForFile(nullptr);
    initializer.DestroyContext(contextA);
    initializer.DestroyContext(contextB);

    ASSERT_EQ(references.referenceInfos.size(), 3U);
    EXPECT_EQ(references.referenceInfos[0].fileName, filePaths[1]);
    EXPECT_EQ(references.referenceInfos[1].fileName, filePaths[THIRD_ELEMENT_INDEX]);
    EXPECT_EQ(references.referenceInfos[THIRD_ELEMENT_INDEX].fileName, filePaths[THIRD_ELEMENT_INDEX]);
    // Sorted by start inside the same importing file.
    EXPECT_LT(references.referenceInfos[1].start, references.referenceInfos[THIRD_ELEMENT_INDEX].start);
    for (const auto &ref : references.referenceInfos) {
        // Each span covers the quoted module specifier './FileRefsTarget'.
        EXPECT_EQ(ref.length, std::string("'./FileRefsTarget'").size());
    }
    EXPECT_EQ(references.referenceInfos[1].start, texts[THIRD_ELEMENT_INDEX].find("'./FileRefsTarget'"));
    EXPECT_EQ(references.referenceInfos[THIRD_ELEMENT_INDEX].start,
              texts[THIRD_ELEMENT_INDEX].find("'./FileRefsTarget'", references.referenceInfos[1].start + 1U));
    EXPECT_EQ(references.referenceInfos[0].start, texts[1].find("'./FileRefsTarget'"));

    EXPECT_TRUE(nullNameReferences.referenceInfos.empty());
    EXPECT_TRUE(indexReferencesNullContext.referenceInfos.empty());
    EXPECT_FALSE(removedNullFile);
}

TEST_F(LspApiWrapperPathsTests, GetNodeInfosByDefinitionDataNormalizesExternalDeclarationPath)
{
    std::vector<std::string> files = {"WrapperDeclWin.d.ets", "WrapperDeclWinImporter.ets"};
    std::vector<std::string> texts = {"export declare function dynCompute(input: number): number;\n",
                                      R"(import { dynCompute } from './WrapperDeclWin';

let res = dynCompute(1);)"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer initializer;
    auto *context = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);

    auto *parserProgram = reinterpret_cast<ark::es2panda::public_lib::Context *>(context)->parserProgram;
    const auto &externalSources =
        parserProgram->GetExternalPrograms()->Get<ark::es2panda::util::ModuleKind::SOURCE_DECL>();
    ASSERT_EQ(externalSources.size(), 1U);
    auto *extProgram = externalSources.front();
    const std::string winStoredPath = R"(D:\lsp\entry\WrapperDeclWin.d.ets)";
    const std::string queryForwardLower = "d:/lsp/entry/WrapperDeclWin.d.ets";
    extProgram->SetSource(ark::es2panda::SourceFile(winStoredPath, texts[0], true));

    LSPAPI const *lspApi = GetImpl();
    const auto queryPos = texts[0].find("dynCompute");
    ASSERT_NE(queryPos, std::string::npos);
    auto infos = lspApi->getNodeInfosByDefinitionData(context, queryForwardLower.c_str(), queryPos);
    initializer.DestroyContext(context);

    ASSERT_FALSE(infos.empty());
    EXPECT_EQ(infos.back().name, "dynCompute");
}

TEST_F(LspApiWrapperPathsTests, IncrementalPrepareProgramAfterSecondaryContextDestruction)
{
    std::vector<std::string> files = {"PrimaryPrepareTarget.ets", "SecondaryPrepareTarget.ets"};
    std::vector<std::string> texts = {"export const primaryVal: number = 1;\n",
                                      "export const secondaryVal: number = 2;\n"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    Initializer primaryInit;
    auto *primaryContext = primaryInit.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(primaryContext, nullptr);

    {
        Initializer secondaryInit;
        auto *secondaryContext = secondaryInit.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
        ASSERT_NE(secondaryContext, nullptr);
        secondaryInit.DestroyContext(secondaryContext);
    }

    auto const *impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    ASSERT_NE(impl, nullptr);
    EXPECT_EQ(impl->IncrementalPrepareProgram(primaryContext, filePaths[0].c_str(), texts[0].c_str(), false), 1);
    primaryInit.DestroyContext(primaryContext);
}

TEST_F(LspApiWrapperPathsTests, ProceedToStateBinGeneratedAfterFreeCompilerPartMemory)
{
    std::vector<std::string> files = {"BinAfterFreeTarget.ats"};
    std::vector<std::string> texts = {"export const x: number = 1;\n"};
    auto filePaths = CreateTempFile(files, texts);
    ASSERT_EQ(filePaths.size(), files.size());

    const auto abcPath = (std::filesystem::path(testing::TempDir()) / "BinAfterFreeTarget.abc").string();
    std::filesystem::remove(abcPath);
    const std::string outputArg = "--output=" + abcPath;

    std::string buildDir;
#ifdef BUILD_FOLDER
    buildDir =
        std::string(BUILD_FOLDER) + ark::es2panda::util::PATH_DELIMITER + "bin" + ark::es2panda::util::PATH_DELIMITER;
#endif
    if (const char *envPath = std::getenv("BUILD_FOLDER"); envPath != nullptr) {
        buildDir = std::string(envPath);
    }

    auto const *impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    ASSERT_NE(impl, nullptr);
    std::array<const char *, 3> argv = {buildDir.c_str(), outputArg.c_str(), filePaths[0].c_str()};
    auto *config = impl->CreateConfig(argv.size(), argv.data());
    ASSERT_NE(config, nullptr);

    auto *context = impl->CreateContextFromFile(config, filePaths[0].c_str());
    ASSERT_NE(context, nullptr);

    impl->ProceedToState(context, ES2PANDA_STATE_ASM_GENERATED);
    ASSERT_EQ(ContextState(context), ES2PANDA_STATE_ASM_GENERATED);

    impl->FreeCompilerPartMemory(context);
    auto *ctx = reinterpret_cast<ark::es2panda::public_lib::Context *>(context);
    EXPECT_EQ(ctx->phaseManager, nullptr);
    EXPECT_EQ(ctx->allocator, nullptr);

    impl->ProceedToState(context, ES2PANDA_STATE_BIN_GENERATED);
    EXPECT_EQ(ContextState(context), ES2PANDA_STATE_BIN_GENERATED);
    EXPECT_TRUE(std::filesystem::exists(abcPath));

    impl->DestroyContext(context);
    impl->DestroyConfigWithoutLog(config);
    std::filesystem::remove(abcPath);
}

static std::string ResolveWrapperBuildFolder()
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

static std::string BuildWrapperStdlibDependencies(const std::string &buildDir)
{
    constexpr std::array stdlibNames = {"std/core",       "std/math",    "std/math/consts", "std/containers",
                                        "std/interop/js", "std/time",    "std/debug",       "std/debug/concurrency",
                                        "std/dfx",        "std/testing", "std/concurrency", "std/annotations",
                                        "std/interop",    "escompat",    "arkruntime"};
    const auto stdlibAbc = buildDir + "/plugins/ets/etsstdlib.abc";
    std::string entries;
    for (const auto *name : stdlibNames) {
        if (!entries.empty()) {
            entries += ", ";
        }
        entries += R"(")" + std::string(name) + R"(": {"path": ")" + stdlibAbc + R"("})";
    }
    return entries;
}

static void WriteWrapperTestFile(const std::filesystem::path &path, const std::string &content)
{
    std::filesystem::create_directories(path.parent_path());
    std::ofstream out(path, std::ios::trunc);
    ASSERT_TRUE(out.is_open());
    out << content;
}

struct TransitiveKitFixture {
    std::string wantDeclPath;
    std::string consumerPath;
    std::string configPath;
    std::string consumerSrc;
};

static TransitiveKitFixture CreateTransitiveKitFixture(const std::filesystem::path &baseDir,
                                                       const std::string &buildDir)
{
    const auto wantDecl = baseDir / "@ohos.app.ability.Want.d.ets";
    const auto kitDecl = baseDir / "@kit.AbilityKit.d.ets";
    const auto consumerFile = baseDir / "TestStaticDynamicSdk.ets";
    const auto configFile = baseDir / "arktsconfig.json";

    WriteWrapperTestFile(wantDecl, "export default class Want {\n    bundleName?: string;\n}\n");
    WriteWrapperTestFile(kitDecl, "import Want from 'dynamic@ohos.app.ability.Want';\nexport { Want };\n");
    const std::string consumerSrc = "'use static';\nimport { Want } from 'dynamic@kit.AbilityKit';\nlet w: Want;\n";
    WriteWrapperTestFile(consumerFile, consumerSrc);

    const std::string configText =
        R"({"compilerOptions": {"baseUrl": ")" + baseDir.string() + R"(", "cacheDir": ")" + buildDir +
        R"(/plugins/ets/stdlib/decls", "dependencies": {"dynamic@kit.AbilityKit": {"language": "js", "path": ")" +
        kitDecl.string() + R"(", "ohmUrl": ""}, "dynamic@ohos.app.ability.Want": {"language": "js", "path": ")" +
        wantDecl.string() + R"(", "ohmUrl": ""},)" + BuildWrapperStdlibDependencies(buildDir) + R"(}}})";
    WriteWrapperTestFile(configFile, configText);
    return {wantDecl.string(), consumerFile.string(), configFile.string(), consumerSrc};
}

TEST_F(LspApiWrapperPathsTests, GetNodeInfosByDefinitionDataResolvesTransitiveKitDefaultExport)
{
    const auto buildDir = ResolveWrapperBuildFolder();
    ASSERT_FALSE(buildDir.empty());

    const auto baseDir = std::filesystem::path(testing::TempDir()) / (GetExecutableName() + "_kit_reexport");
    std::filesystem::remove_all(baseDir);
    tempFiles_.push_back(baseDir.string());

    const auto fixture = CreateTransitiveKitFixture(baseDir, buildDir);
    ASSERT_FALSE(HasFatalFailure());

    const auto buildBinDir = buildDir + "/bin/";
    const auto configOption = "--arktsconfig=" + fixture.configPath;
    std::array<const char *, 6U> argv = {buildBinDir.c_str(), "--extension=ats",        configOption.c_str(),
                                         "--simultaneous",    "--unused-vars-analyzer", fixture.consumerPath.c_str()};
    auto const *impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    ASSERT_NE(impl, nullptr);
    auto *config = impl->CreateConfig(argv.size(), argv.data());
    ASSERT_NE(config, nullptr);
    const char *inputFiles[] = {fixture.consumerPath.c_str()};
    auto *context = impl->CreateContextSimultaneousModeForLsp(config, 1, inputFiles, true);
    ASSERT_NE(context, nullptr);

    impl->ProceedToState(context, ES2PANDA_STATE_CHECKED);
    ASSERT_EQ(ContextState(context), ES2PANDA_STATE_CHECKED);
    ASSERT_EQ(
        impl->IncrementalPrepareProgram(context, fixture.consumerPath.c_str(), fixture.consumerSrc.c_str(), false), 1);

    auto *pubCtx = reinterpret_cast<ark::es2panda::public_lib::Context *>(context);
    const auto &directDecls =
        pubCtx->parserProgram->GetExternalPrograms()->Get<ark::es2panda::util::ModuleKind::SOURCE_DECL>();
    ASSERT_EQ(directDecls.size(), 1U);

    LSPAPI const *lspApi = GetImpl();
    const auto wantPos = fixture.consumerSrc.rfind("Want");
    ASSERT_NE(wantPos, std::string::npos);
    const auto def = lspApi->getDefinitionAtPosition(context, wantPos);
    EXPECT_EQ(def.fileName, fixture.wantDeclPath);

    auto infos = lspApi->getNodeInfosByDefinitionData(context, def.fileName.c_str(), def.start);
    impl->DestroyContext(context);
    impl->DestroyConfigWithoutLog(config);

    ASSERT_FALSE(infos.empty());
    EXPECT_EQ(infos.back().name, "Want");
    EXPECT_EQ(infos.back().kind, ark::es2panda::ir::AstNodeType::CLASS_DECLARATION);
}

int ForwardRefAndAdd(int &target, int delta)
{
    target += delta;
    return target;
}

void MutateRef(int &target, int delta)
{
    target += delta;
}

// Note: x86_64 Clang gtest executables use -mcmodel=large with panda.ld, whose
// PT_GNU_EH_FRAME does not index SHT_X86_64_UNWIND FDEs from test TUs (unlike
// -fPIC libes2panda_lsp.so). Verify fallback sentinels and Invoke forwarding
// directly here without throwing inside the test TU.
TEST_F(LspApiWrapperPathsTests, LspExceptionFallbackReturnsExpectedSentinels)
{
    using ark::es2panda::lsp::LspExceptionFallback;
    EXPECT_EQ(LspExceptionFallback<int>(), -1);
    EXPECT_EQ(LspExceptionFallback<TextSpan>(), TextSpan(0, 0));

    const auto tokenInfo = LspExceptionFallback<TokenTypeInfo>();
    EXPECT_TRUE(tokenInfo.name.empty());
    EXPECT_TRUE(tokenInfo.type.empty());

    const auto lineCol = LspExceptionFallback<ark::es2panda::lsp::LineAndCharacter>();
    EXPECT_EQ(lineCol.GetLine(), 0U);
    EXPECT_EQ(lineCol.GetCharacter(), 0U);

    const auto renameInfo = LspExceptionFallback<ark::es2panda::lsp::RenameInfoType>();
    ASSERT_TRUE(std::holds_alternative<ark::es2panda::lsp::RenameInfoFailure>(renameInfo));
    EXPECT_FALSE(std::get<ark::es2panda::lsp::RenameInfoFailure>(renameInfo).GetCanRenameFailure());

    auto formatCtx = LspExceptionFallback<ark::es2panda::lsp::FormatContext>();
    EXPECT_EQ(formatCtx.GetRulesMap(), nullptr);

    EXPECT_FALSE(LspExceptionFallback<bool>());
    EXPECT_EQ(LspExceptionFallback<es2panda_AstNode *>(), nullptr);
    EXPECT_TRUE(LspExceptionFallback<std::vector<int>>().empty());
    EXPECT_EQ(LspExceptionFallback<uint64_t>(), 0U);
    EXPECT_EQ(LspExceptionFallback<size_t>(), 0U);
    const auto pairFallback = LspExceptionFallback<std::pair<size_t, size_t>>();
    EXPECT_EQ(pairFallback.first, 0U);
    EXPECT_EQ(pairFallback.second, 0U);
}

TEST_F(LspApiWrapperPathsTests, LspApiGuardForwardsArgumentsAndReturnValue)
{
    using ark::es2panda::lsp::LspApiGuard;
    constexpr int initialValue = 10;
    constexpr int firstDelta = 5;
    constexpr int expectedAfterFirst = initialValue + firstDelta;
    constexpr int secondDelta = 3;
    constexpr int expectedAfterSecond = expectedAfterFirst + secondDelta;

    int value = initialValue;
    EXPECT_EQ(LspApiGuard<&ForwardRefAndAdd>::Invoke(value, firstDelta), expectedAfterFirst);
    EXPECT_EQ(value, expectedAfterFirst);
    LspApiGuard<&MutateRef>::Invoke(value, secondDelta);
    EXPECT_EQ(value, expectedAfterSecond);
}

}  // namespace
