/**
 * Copyright (c) 2024-2026 Huawei Device Co., Ltd.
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

#include <gtest/gtest.h>

#include "driver/dependency_analyzer/dep_analyzer.h"
#include "libarkbase/utils/json_parser.h"
#include "path_getter.h"
#include "test/unit/import_path_manager/module_project_test.h"

namespace {

class DepAnalyzerTest : public testing::Test {
public:
    DepAnalyzerTest() = default;
    ~DepAnalyzerTest() override = default;
    NO_COPY_SEMANTIC(DepAnalyzerTest);
    NO_MOVE_SEMANTIC(DepAnalyzerTest);

    int RunDepAnalyzer(size_t testFolderNum, const std::string &arktsConfig = "")
    {
        std::string binPath = test::utils::DepAnalyzerTestsBinPathGet();
        std::string testPath = test::utils::DepAnalyzerTestsPathGet(testFolderNum, 1);

        return depAnalyzer_.AnalyzeDeps(binPath, arktsConfig, {testPath});
    }

    const auto &GetTestFileDirectDependencies() const
    {
        return depAnalyzer_.GetDirectDependencies();
    }

    const auto &GetTestFileDirectDependants() const
    {
        return depAnalyzer_.GetDirectDependants();
    }

    using DirectDepsMap = DepAnalyzer::FileDependenciesMap;

private:
    DepAnalyzer depAnalyzer_;
};

TEST_F(DepAnalyzerTest, Subtestv1)
{
    size_t testFolderNum = 1;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, Subtestv2)
{
    size_t testFolderNum = 2;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    std::string file1 = test::utils::DepAnalyzerTestsPathGet(2, 1);
    std::string file2 = test::utils::DepAnalyzerTestsPathGet(2, 2);
    std::string file3 = test::utils::DepAnalyzerTestsPathGet(2, 3);
    std::string file4 = test::utils::DepAnalyzerTestsPathGet(2, 4);
    dependenciesExpected[file1] = {file2};
    dependenciesExpected[file2] = {file3};
    dependenciesExpected[file3] = {file2, file4};
    dependenciesExpected[file4] = {file2};
    dependentsExpected[file2] = {file3, file4, file1};
    dependentsExpected[file3] = {file2};
    dependentsExpected[file4] = {file3};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, Subtestv3)
{
    size_t testFolderNum = 3;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    std::string file1 = test::utils::DepAnalyzerTestsPathGet(3, 1);
    std::string file2 = test::utils::DepAnalyzerTestsPathGet(3, 2);
    dependenciesExpected[file1] = {file2};
    dependentsExpected[file2] = {file1};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, Subtestv4)
{
    size_t testFolderNum = 4;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    std::string file1 = test::utils::DepAnalyzerTestsPathGet(4, 1);
    std::string file2 = test::utils::DepAnalyzerTestsPathGet(4, 2);
    dependenciesExpected[file1] = {file2};
    dependentsExpected[file2] = {file1};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, ParsesReExports)
{
    size_t testFolderNum = 5;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    std::string file1 = test::utils::DepAnalyzerTestsPathGet(5, 1);
    std::string file2 = test::utils::DepAnalyzerTestsPathGet(5, 2);
    std::string file3 = test::utils::DepAnalyzerTestsPathGet(5, 3);
    dependenciesExpected[file1] = {file2, file3};
    dependentsExpected[file2] = {file1};
    dependentsExpected[file3] = {file1};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, HandlesIllegalExport)
{
    size_t testFolderNum = 6;
    ASSERT_EQ(RunDepAnalyzer(testFolderNum), 0);
    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    std::string file1 = test::utils::DepAnalyzerTestsPathGet(6, 1);
    std::string file2 = test::utils::DepAnalyzerTestsPathGet(6, 2);
    dependenciesExpected[file1] = {file2};
    dependentsExpected[file2] = {file1};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

TEST_F(DepAnalyzerTest, ParsesTransitiveDynamicDependencies)
{
    constexpr size_t TEST_FOLDER_NUM = 7;
    const std::string file1 = test::utils::DepAnalyzerTestsPathGet(TEST_FOLDER_NUM, 1);
    const auto configPath = std::filesystem::path(file1).parent_path() / "arktsconfig.json";
    ASSERT_EQ(RunDepAnalyzer(TEST_FOLDER_NUM, configPath.string()), 0);

    DirectDepsMap dependenciesExpected;
    DirectDepsMap dependentsExpected;
    dependenciesExpected[file1] = {"dyn1"};
    dependenciesExpected["dyn1"] = {"dyn2"};
    dependentsExpected["dyn1"] = {file1};
    dependentsExpected["dyn2"] = {"dyn1"};
    EXPECT_EQ(GetTestFileDirectDependencies(), dependenciesExpected);
    EXPECT_EQ(GetTestFileDirectDependants(), dependentsExpected);
}

using DepAnalyzerProjectTest = ark::es2panda::util::test::ModuleProjectTest;

TEST_F(DepAnalyzerProjectTest, MultipleRootsMergeSharedDependenciesInEitherOrder)
{
    ASSERT_NO_FATAL_FAILURE(Write("left.ats", R"(import { value } from "./shared.ats";)"));
    ASSERT_NO_FATAL_FAILURE(Write("right.ats", R"(import { value } from "./shared.ats";)"));
    ASSERT_NO_FATAL_FAILURE(Write("shared.ats"));
    const auto left = Path("left.ats").string();
    const auto right = Path("right.ats").string();
    const auto shared = Path("shared.ats").string();
    const DepAnalyzer::FileDependenciesMap forward {{left, {shared}}, {right, {shared}}};
    const DepAnalyzer::FileDependenciesMap reverse {{shared, {left, right}}};
    const DepAnalyzer::ProcessedFilesMap processed {left, right, shared};

    for (const auto &roots : std::vector<std::vector<std::string>> {{left, right, left}, {right, left, right}}) {
        SCOPED_TRACE(roots.front());
        DepAnalyzer analyzer;
        ASSERT_EQ(analyzer.AnalyzeDeps(test::utils::DepAnalyzerTestsBinPathGet(), "", roots), 0);
        EXPECT_EQ(analyzer.GetDirectDependencies(), forward);
        EXPECT_EQ(analyzer.GetDirectDependants(), reverse);
        EXPECT_EQ(std::as_const(analyzer).GetAlreadyProcessedFiles(), processed);
    }
}

TEST_F(DepAnalyzerProjectTest, IncrementalFileListReadsOnlyDirectImportsOfTheEntry)
{
    const auto entry = test::utils::DepAnalyzerTestsPathGet(2, 1);
    const auto child = test::utils::DepAnalyzerTestsPathGet(2, 2);
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", "\n" + entry + "\n\n" + entry));
    const DepAnalyzerArgs args {test::utils::DepAnalyzerTestsBinPathGet(), "", Path("inputs.txt").string(), "", true};
    DepAnalyzer analyzer;
    ASSERT_EQ(analyzer.AnalyzeDeps(args), 0);

    const DepAnalyzer::FileDependenciesMap forward {{entry, {child}}};
    const DepAnalyzer::FileDependenciesMap reverse {{child, {entry}}};
    const DepAnalyzer::ProcessedFilesMap processed {entry, child};
    EXPECT_EQ(analyzer.GetDirectDependencies(), forward);
    EXPECT_EQ(analyzer.GetDirectDependants(), reverse);
    EXPECT_EQ(std::as_const(analyzer).GetAlreadyProcessedFiles(), processed);
}

TEST_F(DepAnalyzerProjectTest, MissingInputListReturnsFailure)
{
    const DepAnalyzerArgs args {test::utils::DepAnalyzerTestsBinPathGet(), "", Path("missing.txt").string(), "", false};
    DepAnalyzer analyzer;
    EXPECT_NE(analyzer.AnalyzeDeps(args), 0);
}

void ExpectSingleJsonEdge(const ark::JsonObject &json, const std::string &field, const std::string &from,
                          const std::string &to)
{
    const auto *graph = json.GetValue<ark::JsonObject::JsonObjPointer>(field);
    ASSERT_NE(graph, nullptr) << field;
    EXPECT_EQ((*graph)->GetSize(), 1U);
    const auto *edges = (*graph)->GetValue<ark::JsonObject::ArrayT>(from);
    ASSERT_NE(edges, nullptr) << from;
    ASSERT_EQ(edges->size(), 1U);
    const auto *target = edges->front().Get<std::string>();
    ASSERT_NE(target, nullptr);
    EXPECT_EQ(*target, to);
}

TEST_F(DepAnalyzerProjectTest, JsonReportContainsBothEdgeDirectionsAndSourceToAbcPaths)
{
    const auto entry = test::utils::DepAnalyzerTestsPathGet(3, 1);
    const auto child = test::utils::DepAnalyzerTestsPathGet(3, 2);
    DepAnalyzer analyzer;
    ASSERT_EQ(analyzer.AnalyzeDeps(test::utils::DepAnalyzerTestsBinPathGet(), "", {entry}), 0);
    auto output = Path("report.json").string();
    analyzer.DumpJson(output);
    std::ifstream report(output);
    ASSERT_TRUE(report.is_open());
    const ark::JsonObject json(report.rdbuf());
    ASSERT_TRUE(json.IsValid());
    EXPECT_NO_FATAL_FAILURE(ExpectSingleJsonEdge(json, "dependencies", entry, child));
    EXPECT_NO_FATAL_FAILURE(ExpectSingleJsonEdge(json, "dependants", child, entry));

    const auto *outputs = json.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    ASSERT_NE(outputs, nullptr);
    EXPECT_EQ((*outputs)->GetSize(), 2U);
    for (const auto &source : {entry, child}) {
        const auto *abc = (*outputs)->GetValue<std::string>(source);
        ASSERT_NE(abc, nullptr) << source;
        const auto mapping = analyzer.GetOutputMathing().find(source);
        ASSERT_NE(mapping, analyzer.GetOutputMathing().end());
        EXPECT_EQ(*abc, mapping->second);
        EXPECT_EQ(fs::path(*abc).extension(), ".abc");
    }
}

// Build-system callers use the analyzer's outputMatching entries to locate each
// compiler output. Exercise the compiler's own per-file query on the same sources.
class DepAnalyzerOutputTest : public ark::es2panda::util::test::ModuleProjectTest {
protected:
    void ConfigureProject(std::string_view packages)
    {
        const auto text = R"({"compilerOptions":{"baseUrl":)" + JsonPath(root_) + R"(,"rootDir":)" + JsonPath(root_) +
                          R"(,"cacheDir":)" + JsonPath(Path("cache")) + R"(,"atsDependencies":)" +
                          std::string(packages) + "}}";
        ASSERT_TRUE(fs::create_directory(Path("cache")));
        ASSERT_NO_FATAL_FAILURE(Write("project.json", text));
    }

    void Analyze(const std::vector<std::string> &roots, bool incremental = false)
    {
        ASSERT_EQ(analyzer_.AnalyzeDeps(test::utils::DepAnalyzerTestsBinPathGet(), Path("project.json").string(), roots,
                                        incremental),
                  0);
    }

    void CompareCompilerOutputs(const std::vector<std::string> &roots)
    {
        const auto configFlag = "--arktsconfig=" + Path("project.json").string();
        const auto outputFlag = "--output=" + Path("cache").string();
        const auto executable = test::utils::DepAnalyzerTestsBinPathGet();
        const char *args[] = {executable.c_str(), "--extension=ats",  "--simultaneous",
                              "--incremental",    configFlag.c_str(), outputFlag.c_str()};
        ASSERT_NE(impl_, nullptr);
        config_ = impl_->CreateConfig(std::size(args), args);
        ASSERT_NE(config_, nullptr);
        std::vector<const char *> files;
        for (const auto &root : roots) {
            files.push_back(root.c_str());
        }
        context_ = impl_->CreateContextSimultaneousMode(config_, files.size(), files.data());
        ASSERT_NE(context_, nullptr);
        impl_->ProceedToState(context_, ES2PANDA_STATE_PARSED);
        ASSERT_EQ(impl_->ContextState(context_), ES2PANDA_STATE_PARSED) << impl_->GetAllErrorMessages(context_);
        for (const auto &source : roots) {
            SCOPED_TRACE(source);
            const auto found = analyzer_.GetOutputMathing().find(source);
            ASSERT_NE(found, analyzer_.GetOutputMathing().end());
            const char *compilerPath = impl_->FormOutputPathForFile(context_, source.c_str());
            ASSERT_NE(compilerPath, nullptr);
            ASSERT_NE(*compilerPath, '\0');
            EXPECT_EQ(found->second, compilerPath);
        }
    }

    void TearDown() override
    {
        if (context_ != nullptr) {
            impl_->DestroyContext(context_);
        }
        if (config_ != nullptr) {
            impl_->DestroyConfig(config_);
            impl_->MemFinalize();
        }
        ModuleProjectTest::TearDown();
    }

    DepAnalyzer analyzer_;

private:
    const es2panda_Impl *impl_ = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    es2panda_Config *config_ = nullptr;
    es2panda_Context *context_ = nullptr;
};

TEST_F(DepAnalyzerOutputTest, ImportedSourceAndEntryHaveCompilerCompatibleOutputPaths)
{
    ASSERT_NO_FATAL_FAILURE(ConfigureProject(R"({"demo":{"moduleRoot":"src"}})"));
    ASSERT_NO_FATAL_FAILURE(Write("src/Library.ats", "export const answer: int = 42;"));
    ASSERT_NO_FATAL_FAILURE(Write("src/App.ats", "export { answer } from './Library';"));
    const auto lib = Path("src/Library.ats").string();
    const auto app = Path("src/App.ats").string();
    ASSERT_NO_FATAL_FAILURE(Analyze({app}));
    const DepAnalyzer::FileOutputMatching expected {{lib, Path("cache/demo.Library.abc").string()},
                                                    {app, Path("cache/demo.App.abc").string()}};
    EXPECT_EQ(analyzer_.GetOutputMathing(), expected);
    ASSERT_NO_FATAL_FAILURE(CompareCompilerOutputs({lib, app}));
}

TEST_F(DepAnalyzerOutputTest, PackagesWithSameLeafNamesAgreeWithCompilerInIncrementalMode)
{
    ASSERT_NO_FATAL_FAILURE(ConfigureProject(R"({
        "front":{"moduleRoot":"frontend"}, "back":{"moduleRoot":"backend"}
    })"));
    ASSERT_NO_FATAL_FAILURE(Write("frontend/Model.ats", "export interface Model { title: string; }"));
    ASSERT_NO_FATAL_FAILURE(Write("backend/Model.ats", "export interface Model { serial: int; }"));
    ASSERT_NO_FATAL_FAILURE(Write("App.ats", R"(
        import { Model as ClientModel } from 'front/Model';
        import { Model as ServerModel } from 'back/Model';
    )"));
    const auto app = Path("App.ats").string();
    const auto front = Path("frontend/Model.ats").string();
    const auto back = Path("backend/Model.ats").string();
    ASSERT_NO_FATAL_FAILURE(Analyze({app}, true));
    const DepAnalyzer::FileDependenciesMap expected {{app, {front, back}}};
    EXPECT_EQ(analyzer_.GetDirectDependencies(), expected);
    ASSERT_EQ(analyzer_.GetOutputMathing().count(front), 1U);
    ASSERT_EQ(analyzer_.GetOutputMathing().count(back), 1U);
    EXPECT_NE(analyzer_.GetOutputMathing().at(front), analyzer_.GetOutputMathing().at(back));
    ASSERT_NO_FATAL_FAILURE(CompareCompilerOutputs({back, app, front}));
}

TEST_F(DepAnalyzerOutputTest, NestedPackageOwnsTheOutputForAnImportReachedThroughItsParent)
{
    ASSERT_NO_FATAL_FAILURE(ConfigureProject(R"({
        "outer":{"moduleRoot":"src"}, "inner":{"moduleRoot":"src/nested"}
    })"));
    ASSERT_NO_FATAL_FAILURE(Write("src/Entry.ats", "export { token } from './nested/Token';"));
    ASSERT_NO_FATAL_FAILURE(Write("src/nested/Token.ats", "export const token: int = 1;"));
    const auto entry = Path("src/Entry.ats").string();
    const auto token = Path("src/nested/Token.ats").string();
    ASSERT_NO_FATAL_FAILURE(Analyze({entry}));
    const DepAnalyzer::FileOutputMatching expected {{entry, Path("cache/outer.Entry.abc").string()},
                                                    {token, Path("cache/inner.Token.abc").string()}};
    EXPECT_EQ(analyzer_.GetOutputMathing(), expected);
    ASSERT_NO_FATAL_FAILURE(CompareCompilerOutputs({entry, token}));
}

TEST_F(DepAnalyzerOutputTest, IndependentNoImportRootsHaveOutputsWithoutDependencyRecords)
{
    ASSERT_NO_FATAL_FAILURE(ConfigureProject("{}"));
    ASSERT_NO_FATAL_FAILURE(Write("Client.ats", "export class Client {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Server.ats", "export class Server {}"));
    const auto client = Path("Client.ats").string();
    const auto server = Path("Server.ats").string();
    ASSERT_NO_FATAL_FAILURE(Analyze({client, server}, true));
    EXPECT_TRUE(analyzer_.GetDirectDependencies().empty());
    EXPECT_TRUE(analyzer_.GetDirectDependants().empty());
    EXPECT_EQ(analyzer_.GetOutputMathing().size(), 2U);
    ASSERT_NO_FATAL_FAILURE(CompareCompilerOutputs({server, client}));
}

}  // namespace
