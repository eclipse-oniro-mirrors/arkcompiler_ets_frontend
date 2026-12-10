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

#include <fcntl.h>
#include <unistd.h>

#include <sstream>
#include <unordered_map>
#include <unordered_set>

#include "libarkbase/os/exec.h"
#include "libarkbase/utils/json_parser.h"
#include "test/unit/import_path_manager/module_project_test.h"

namespace {

using Graph = std::unordered_map<std::string, std::unordered_set<std::string>>;

void ExpectGraph(const ark::JsonObject &report, const std::string &field, const Graph &expected)
{
    SCOPED_TRACE(field);
    const auto *object = report.GetValue<ark::JsonObject::JsonObjPointer>(field);
    ASSERT_NE(object, nullptr);
    EXPECT_EQ((*object)->GetSize(), expected.size());
    for (const auto &[source, targets] : expected) {
        SCOPED_TRACE(source);
        const auto *values = (*object)->GetValue<ark::JsonObject::ArrayT>(source);
        ASSERT_NE(values, nullptr);
        EXPECT_EQ(values->size(), targets.size());
        std::unordered_set<std::string> actual;
        for (const auto &item : *values) {
            const auto *name = item.Get<std::string>();
            ASSERT_NE(name, nullptr);
            actual.insert(*name);
        }
        EXPECT_EQ(actual, targets);
    }
}

class DepAnalyzerCliTest : public ark::es2panda::util::test::ModuleProjectTest {
protected:
    void Run(const std::vector<std::string> &options, int expectedExit = 0)
    {
        std::vector<const char *> args {DEP_ANALYZER_BIN};
        for (const auto &option : options) {
            args.push_back(option.c_str());
        }
        args.push_back(nullptr);
        const auto capture = Path("stdout.json").string();
        auto status = ark::os::exec::ExecWithCallback(
            [&capture]() {
                int fd = open(capture.c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0600);
                if (fd < 0 || dup2(fd, STDOUT_FILENO) < 0) {
                    _exit(2);
                }
                if (fd != STDOUT_FILENO) {
                    close(fd);
                }
            },
            ark::Span<const char *>(args));
        ASSERT_TRUE(status.HasValue());
        ASSERT_EQ(status.Value(), expectedExit);
    }

    void CheckReport(std::string_view file, const Graph &imports, const Graph &importers)
    {
        std::ifstream input(Path(file));
        ASSERT_TRUE(input.is_open());
        const ark::JsonObject report(input.rdbuf());
        ASSERT_TRUE(report.IsValid());
        EXPECT_EQ(report.GetSize(), 3U);
        EXPECT_NO_FATAL_FAILURE(ExpectGraph(report, "dependencies", imports));
        EXPECT_NO_FATAL_FAILURE(ExpectGraph(report, "dependants", importers));
        ASSERT_NE(report.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching"), nullptr);
    }

    std::string List(std::string_view name) const
    {
        return "@" + Path(name).string();
    }

    std::string Report(std::string_view name) const
    {
        return "--output=" + Path(name).string();
    }
};

TEST_F(DepAnalyzerCliTest, InputListSuffixSelectsDirectOrTransitiveScanOfTheSameProject)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry point.ats", "import { middle } from './middle';"));
    ASSERT_NO_FATAL_FAILURE(Write("middle.ats", "export { value as middle } from './leaf';"));
    ASSERT_NO_FATAL_FAILURE(Write("leaf.ats"));
    const auto entry = Path("entry point.ats").string();
    const auto middle = Path("middle.ats").string();
    const auto leaf = Path("leaf.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", entry));
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt.full", entry));

    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt.full"), Report("full report.json")}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("full report.json", {{entry, {middle}}, {middle, {leaf}}}, {{leaf, {middle}}, {middle, {entry}}}));
    EXPECT_EQ(fs::file_size(Path("stdout.json")), 0U);

    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{entry, {middle}}}, {{middle, {entry}}}));
}

TEST_F(DepAnalyzerCliTest, IndependentChangedRootsBothContributeEdgesToTheIncrementalReport)
{
    ASSERT_NO_FATAL_FAILURE(Write("A.ats", "import { value } from './common';"));
    ASSERT_NO_FATAL_FAILURE(Write("B.ats", "import { value } from './common';"));
    ASSERT_NO_FATAL_FAILURE(Write("common.ats", "export { value } from './leaf';"));
    ASSERT_NO_FATAL_FAILURE(Write("leaf.ats"));
    const auto a = Path("A.ats").string();
    const auto b = Path("B.ats").string();
    const auto common = Path("common.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", b + "\n\n" + a + "\n" + b));
    ASSERT_NO_FATAL_FAILURE(Run({Report("changed.json"), List("incre_inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("changed.json", {{a, {common}}, {b, {common}}}, {{common, {a, b}}}));
}

TEST_F(DepAnalyzerCliTest, EmptyInputListReplacesAnOlderReportWithThreeEmptyMaps)
{
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", "\n\n"));
    ASSERT_NO_FATAL_FAILURE(Write("previous.json", "obsolete"));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs.txt"), Report("previous.json")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("previous.json", {}, {}));
    std::ifstream input(Path("previous.json"));
    const ark::JsonObject report(input.rdbuf());
    const auto *matching = report.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    ASSERT_NE(matching, nullptr);
    EXPECT_EQ((*matching)->GetSize(), 0U);
}

TEST_F(DepAnalyzerCliTest, MissingInputListPreservesPreviouslyGeneratedOutput)
{
    ASSERT_NO_FATAL_FAILURE(Write("previous.json", "previous report"));
    ASSERT_NO_FATAL_FAILURE(Run({List("absent.txt"), Report("previous.json")}, 1));
    std::ifstream input(Path("previous.json"));
    std::string line;
    ASSERT_TRUE(std::getline(input, line));
    EXPECT_EQ(line, "previous report");
    EXPECT_EQ(fs::file_size(Path("stdout.json")), 0U);
}

TEST_F(DepAnalyzerCliTest, ExplicitConfigMapsDynamicDeclarationsToLogicalNamesAcrossAStaticBoundary)
{
    ASSERT_NO_FATAL_FAILURE(Write("app.ats", "import { go } from './wrapper';"));
    ASSERT_NO_FATAL_FAILURE(Write("wrapper.ats", "export { go } from 'bridge';"));
    ASSERT_NO_FATAL_FAILURE(
        Write("impl.ats", "import { value } from './leaf'; export function go(): int {return value;}"));
    ASSERT_NO_FATAL_FAILURE(Write("leaf.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/bridge.d.ats", "export declare function go(): int;"));
    ASSERT_NO_FATAL_FAILURE(Write("project config.json", R"({
        "compilerOptions": {
            "baseUrl": ".",
            "dependencies": {
                "bridge": {"language":"js", "sourceFilePath":"./impl.ats", "path":"./generated/bridge.d.ats",
                           "ohmUrl":"bridge"},
                "leaf-js": {"language":"js", "sourceFilePath":"./leaf.ats", "ohmUrl":"leaf"}
            }
        }
    })"));
    const auto app = Path("app.ats").string();
    const auto wrapper = Path("wrapper.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("roots.txt", app));
    ASSERT_NO_FATAL_FAILURE(Run({List("roots.txt"), "--arktsconfig=" + Path("project config.json").string()}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{app, {wrapper}}, {wrapper, {"bridge"}}},
                                        {{wrapper, {app}}, {"bridge", {wrapper}}}));
}

TEST_F(DepAnalyzerCliTest, RemovingTheLastImportLeavesTheChangedRootInOutputMatching)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", "import { value } from './leaf';"));
    ASSERT_NO_FATAL_FAILURE(Write("leaf.ats"));
    const auto entry = Path("entry.ats").string();
    const auto leaf = Path("leaf.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", entry));
    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt"), Report("before.json")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("before.json", {{entry, {leaf}}}, {{leaf, {entry}}}));
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", "export const version: int = 2;"));
    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt"), Report("after.json")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("after.json", {}, {}));

    std::ifstream beforeFile(Path("before.json"));
    std::ifstream afterFile(Path("after.json"));
    const ark::JsonObject before(beforeFile.rdbuf());
    const ark::JsonObject after(afterFile.rdbuf());
    const auto &oldMapping = *before.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    const auto &newMapping = *after.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    ASSERT_EQ(newMapping->GetSize(), 1U);
    const auto *oldOutput = oldMapping->GetValue<std::string>(entry);
    const auto *newOutput = newMapping->GetValue<std::string>(entry);
    ASSERT_NE(oldOutput, nullptr);
    ASSERT_NE(newOutput, nullptr);
    EXPECT_EQ(*newOutput, *oldOutput);
    EXPECT_FALSE(newMapping->HasKey(leaf));
}

TEST_F(DepAnalyzerCliTest, AliasAndPhysicalReexportShareOneEdgeAndOneOutput)
{
    ASSERT_NO_FATAL_FAILURE(Write("api/Service.ats", "export class Service {}"));
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", R"(
        import { Service } from 'pkg/Service';
        export { Service as Alias } from './api/Service';
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("project.json", R"({"compilerOptions":{"baseUrl":".","rootDir":)" + JsonPath(root_) +
                                                      R"(,"cacheDir":)" + JsonPath(Path("abc-cache")) +
                                                      R"(,"atsDependencies":{"pkg":{"moduleRoot":"api"}}}})"));
    const auto entry = Path("entry.ats").string();
    const auto service = Path("api/Service.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", entry));
    ASSERT_NO_FATAL_FAILURE(Run({"--arktsconfig=" + Path("project.json").string(), List("inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{entry, {service}}}, {{service, {entry}}}));
    std::ifstream stream(Path("stdout.json"));
    const ark::JsonObject report(stream.rdbuf());
    const auto &mapping = *report.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    EXPECT_EQ(mapping->GetSize(), 2U);
    const auto *artifact = mapping->GetValue<std::string>(service);
    ASSERT_NE(artifact, nullptr);
    EXPECT_EQ(fs::path(*artifact).lexically_normal(), Path("abc-cache/pkg.Service.abc"));
}

TEST_F(DepAnalyzerCliTest, IdenticalBasenamesInTwoPackagesKeepDistinctAbcOutputs)
{
    ASSERT_NO_FATAL_FAILURE(Write("alpha/Index.ats", "export const id: int = 1;"));
    ASSERT_NO_FATAL_FAILURE(Write("beta/Index.ats", "export const id: int = 2;"));
    ASSERT_NO_FATAL_FAILURE(Write("app.ats", R"(
        import { id as left } from 'first/Index';
        import { id as right } from 'second/Index';
    )"));
    const auto config = R"({"compilerOptions":{"baseUrl":".","rootDir":)" + JsonPath(root_) + R"(,"cacheDir":)" +
                        JsonPath(Path("cache")) +
                        R"(,"atsDependencies":{"first":{"moduleRoot":"alpha"},"second":{"moduleRoot":"beta"}}}})";
    ASSERT_NO_FATAL_FAILURE(Write("config.json", config));
    const auto app = Path("app.ats").string();
    const auto alpha = Path("alpha/Index.ats").string();
    const auto beta = Path("beta/Index.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs", app));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs"), "--arktsconfig=" + Path("config.json").string()}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{app, {alpha, beta}}}, {{alpha, {app}}, {beta, {app}}}));
    std::ifstream input(Path("stdout.json"));
    const ark::JsonObject report(input.rdbuf());
    const auto &outputs = *report.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    ASSERT_EQ(outputs->GetSize(), 3U);
    const auto *first = outputs->GetValue<std::string>(alpha);
    const auto *second = outputs->GetValue<std::string>(beta);
    ASSERT_NE(first, nullptr);
    ASSERT_NE(second, nullptr);
    EXPECT_EQ(*first, Path("cache/first.Index.abc").string());
    EXPECT_EQ(*second, Path("cache/second.Index.abc").string());
}

TEST_F(DepAnalyzerCliTest, ReanalyzingChangedBarrelReplacesBothDirectionsWithoutWalkingLeafImports)
{
    ASSERT_NO_FATAL_FAILURE(Write("app.ats", "import { result } from './barrel';"));
    ASSERT_NO_FATAL_FAILURE(Write("barrel.ats", "export { value as result } from './old';"));
    ASSERT_NO_FATAL_FAILURE(Write("old.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("new.ats", "export { value } from './nested';"));
    ASSERT_NO_FATAL_FAILURE(Write("nested.ats"));
    const auto app = Path("app.ats").string();
    const auto barrel = Path("barrel.ats").string();
    const auto oldLeaf = Path("old.ats").string();
    const auto newLeaf = Path("new.ats").string();
    const auto nested = Path("nested.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("all.txt", app));
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", barrel));
    ASSERT_NO_FATAL_FAILURE(Run({List("all.txt"), Report("baseline.json")}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("baseline.json", {{app, {barrel}}, {barrel, {oldLeaf}}}, {{barrel, {app}}, {oldLeaf, {barrel}}}));

    ASSERT_NO_FATAL_FAILURE(Write("barrel.ats", "export { value as result } from './new';"));
    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt"), Report("update.json")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("update.json", {{barrel, {newLeaf}}}, {{newLeaf, {barrel}}}));
    ASSERT_NO_FATAL_FAILURE(Run({List("all.txt"), Report("rebuilt.json")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("rebuilt.json", {{app, {barrel}}, {barrel, {newLeaf}}, {newLeaf, {nested}}},
                                        {{barrel, {app}}, {newLeaf, {barrel}}, {nested, {newLeaf}}}));
}

TEST_F(DepAnalyzerCliTest, CircularReexportsAreReportedOnceAcrossRedundantRoots)
{
    ASSERT_NO_FATAL_FAILURE(Write("api.ats", "export { other } from './bridge'; export const local: int = 1;"));
    ASSERT_NO_FATAL_FAILURE(Write("bridge.ats", "export { local as other } from './api';"));
    ASSERT_NO_FATAL_FAILURE(
        Write("entry.ats", "import { other } from './api'; import { other as b } from './bridge';"));
    const auto api = Path("api.ats").string();
    const auto bridge = Path("bridge.ats").string();
    const auto entry = Path("entry.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", bridge + "\n" + entry + "\n" + api));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{api, {bridge}}, {bridge, {api}}, {entry, {api, bridge}}},
                                        {{api, {bridge, entry}}, {bridge, {api, entry}}}));
}

TEST_F(DepAnalyzerCliTest, DynamicDeclarationDependenciesReplaceDynamicSourceDependencies)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", "import { version } from 'external';"));
    ASSERT_NO_FATAL_FAILURE(Write("original/external.ats", "export { value as version } from './source-only';"));
    ASSERT_NO_FATAL_FAILURE(Write("original/source-only.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("original/declared.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/external.d.ats", "export { value as version } from './declared';"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/declared.d.ats", "export declare const value: int;"));
    ASSERT_NO_FATAL_FAILURE(Write("project.json", R"({
        "compilerOptions": {"baseUrl": ".", "dependencies":{
            "external": {"language": "js", "ohmUrl": "external", "sourceFilePath": "./original/external.ats",
                         "path":"./generated/external.d.ats"},
            "source-only": {"language": "js", "ohmUrl": "source-only",
                            "sourceFilePath": "./original/source-only.ats"},
            "declared": {"language": "js", "ohmUrl": "declared", "sourceFilePath": "./original/declared.ats",
                         "path":"./generated/declared.d.ats"}
        }}
    })"));
    const auto entry = Path("entry.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs", entry));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs"), "--arktsconfig=" + Path("project.json").string()}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{entry, {"external"}}, {"external", {"declared"}}},
                                        {{"external", {entry}}, {"declared", {"external"}}}));
}

TEST_F(DepAnalyzerCliTest, MissingDynamicDeclarationKeepsLogicalEdgeWithoutReadingDynamicSource)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", "import { value } from 'external';"));
    ASSERT_NO_FATAL_FAILURE(Write("original/external.ats", "export { value } from './source-only';"));
    ASSERT_NO_FATAL_FAILURE(Write("original/source-only.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("project.json", R"({
        "compilerOptions": {"baseUrl": ".", "dependencies":{
            "external": {"language": "js", "ohmUrl": "external", "sourceFilePath": "./original/external.ats",
                         "path":"./generated/external.d.ats"},
            "source-only": {"language": "js", "ohmUrl": "source-only",
                            "sourceFilePath": "./original/source-only.ats"}
        }}
    })"));
    const auto entry = Path("entry.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs", entry));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs"), "--arktsconfig=" + Path("project.json").string()}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{entry, {"external"}}}, {{"external", {entry}}}));
}

TEST_F(DepAnalyzerCliTest, DynamicEntryWithoutPhysicalSourceUsesItsDeclaration)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", "import { value } from 'sdk';"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/sdk.d.ats", "export { value } from 'local-sdk';"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/local.d.ats", "export declare const value: int;"));
    ASSERT_NO_FATAL_FAILURE(Write("config.json", R"({
        "compilerOptions": {"baseUrl": ".", "dependencies":{
            "sdk": {"language": "js", "ohmUrl": "sdk", "path": "./generated/sdk.d.ats"},
            "local-sdk": {"language": "js", "ohmUrl": "local", "path": "./generated/local.d.ats"}
        }}
    })"));
    const auto entry = Path("entry.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("all.txt", entry));
    ASSERT_NO_FATAL_FAILURE(Run({List("all.txt"), "--arktsconfig=" + Path("config.json").string()}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{entry, {"sdk"}}, {"sdk", {"local-sdk"}}},
                                        {{"sdk", {entry}}, {"local-sdk", {"sdk"}}}));
}

TEST_F(DepAnalyzerCliTest, DynamicDeclarationsInDifferentPackagesKeepSeparateRelativeImportIdentities)
{
    ASSERT_NO_FATAL_FAILURE(Write("app.ats", "import { a } from 'alpha'; import { b } from 'beta';"));
    ASSERT_NO_FATAL_FAILURE(Write("a/main.ats", "export function a(): int { return 1; }"));
    ASSERT_NO_FATAL_FAILURE(Write("b/main.ats", "export function b(): int { return 2; }"));
    ASSERT_NO_FATAL_FAILURE(Write("a/peer.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("b/peer.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/a/main.d.ats", "export { value as a } from './peer';"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/b/main.d.ats", "export { value as b } from './peer';"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/a/peer.d.ats", "export declare const value: int;"));
    ASSERT_NO_FATAL_FAILURE(Write("generated/b/peer.d.ats", "export declare const value: int;"));
    ASSERT_NO_FATAL_FAILURE(Write("config.json", R"({
        "compilerOptions": {"baseUrl": ".", "dependencies":{
            "alpha": {"language": "js", "ohmUrl": "alpha", "sourceFilePath": "./a/main.ats",
                      "path": "./generated/a/main.d.ats"},
            "alpha-peer": {"language": "js", "ohmUrl": "alpha-peer", "sourceFilePath": "./a/peer.ats",
                           "path": "./generated/a/peer.d.ats"},
            "beta": {"language": "js", "ohmUrl": "beta", "sourceFilePath": "./b/main.ats",
                     "path": "./generated/b/main.d.ats"},
            "beta-peer": {"language": "js", "ohmUrl": "beta-peer", "sourceFilePath": "./b/peer.ats",
                          "path": "./generated/b/peer.d.ats"}
        }}
    })"));
    const auto app = Path("app.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("files.txt", app));
    ASSERT_NO_FATAL_FAILURE(Run({List("files.txt"), "--arktsconfig=" + Path("config.json").string()}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("stdout.json", {{app, {"alpha", "beta"}}, {"alpha", {"alpha-peer"}}, {"beta", {"beta-peer"}}},
                    {{"alpha", {app}}, {"beta", {app}}, {"alpha-peer", {"alpha"}}, {"beta-peer", {"beta"}}}));
}

TEST_F(DepAnalyzerCliTest, TypeCheckingIsNotRequiredToDiscoverImportsDuringAnEdit)
{
    ASSERT_NO_FATAL_FAILURE(Write("entry.ats", R"(
        import { first } from './first';
        export function temporarilyIncomplete(): int { return "work in progress"; }
        export { second } from './second';
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("first.ats", "export const first: int = 1;"));
    ASSERT_NO_FATAL_FAILURE(Write("second.ats", "export const second: int = 2;"));
    const auto entry = Path("entry.ats").string();
    const auto first = Path("first.ats").string();
    const auto second = Path("second.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", entry));
    ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("stdout.json", {{entry, {first, second}}}, {{first, {entry}}, {second, {entry}}}));
}

TEST_F(DepAnalyzerCliTest, ScanOfMultiplePackagesUsesEachRootDirectoryToResolveTheSameSpecifier)
{
    ASSERT_NO_FATAL_FAILURE(Write("client/Index.ats", "export { value } from './detail';"));
    ASSERT_NO_FATAL_FAILURE(Write("server/Index.ats", "export { value } from './detail';"));
    ASSERT_NO_FATAL_FAILURE(Write("client/detail.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("server/detail.ats"));
    const auto client = Path("client/Index.ats").string();
    const auto server = Path("server/Index.ats").string();
    const auto clientDetail = Path("client/detail.ats").string();
    const auto serverDetail = Path("server/detail.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", server + "\n" + client));
    ASSERT_NO_FATAL_FAILURE(Run({List("inputs.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{client, {clientDetail}}, {server, {serverDetail}}},
                                        {{clientDetail, {client}}, {serverDetail, {server}}}));
}

TEST_F(DepAnalyzerCliTest, FullAndPerEntryIncrementalScansAgreeAcrossTwoConnectedCycles)
{
    // A -> B -> A and C -> D -> C. B also imports C. A leaf is shared by both components.
    const std::vector<std::vector<size_t>> children {{1, 4}, {0, 2}, {3}, {2, 4}, {}};
    std::vector<std::string> paths;
    for (size_t i = 0; i < children.size(); ++i) {
        const auto name = "Node" + std::to_string(i);
        paths.push_back(Path(name + ".ats").string());
        std::ostringstream source;
        for (auto target : children[i]) {
            source << "import { value" << target << " } from './Node" << target << "';\n";
        }
        source << "export const value" << i << ": int = " << i << ";";
        ASSERT_NO_FATAL_FAILURE(Write(name + ".ats", source.str()));
    }

    Graph allEdges;
    Graph allReverse;
    for (size_t i = 0; i < children.size(); ++i) {
        SCOPED_TRACE(paths[i]);
        Graph directEdges;
        Graph directReverse;
        for (auto target : children[i]) {
            directEdges[paths[i]].insert(paths[target]);
            directReverse[paths[target]].insert(paths[i]);
            allEdges[paths[i]].insert(paths[target]);
            allReverse[paths[target]].insert(paths[i]);
        }
        ASSERT_NO_FATAL_FAILURE(Write("incre_inputs.txt", paths[i]));
        ASSERT_NO_FATAL_FAILURE(Run({List("incre_inputs.txt")}));
        ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", directEdges, directReverse));
    }

    // A full scan from the first root must discover the union, including the downstream cycle.
    ASSERT_NO_FATAL_FAILURE(Write("all.txt", paths.front()));
    ASSERT_NO_FATAL_FAILURE(Run({List("all.txt")}));
    ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", allEdges, allReverse));
}

TEST_F(DepAnalyzerCliTest, ChangingMockProfileReplacesTheEntireTransitiveSubtreeInTheReport)
{
    ASSERT_NO_FATAL_FAILURE(Write("Main.ats", "import { now } from 'clock';"));
    ASSERT_NO_FATAL_FAILURE(Write("prod/Clock.ats", "export { now } from './Platform';"));
    ASSERT_NO_FATAL_FAILURE(Write("prod/Platform.ats", "export const now: int = 1;"));
    ASSERT_NO_FATAL_FAILURE(Write("fake/Clock.ats", "export { now } from './Fixture';"));
    ASSERT_NO_FATAL_FAILURE(Write("fake/Fixture.ats", "export const now: int = 2;"));
    const auto main = Path("Main.ats").string();
    const auto clock = Path("prod/Clock.ats").string();
    const auto platform = Path("prod/Platform.ats").string();
    const auto fake = Path("fake/Clock.ats").string();
    const auto fixture = Path("fake/Fixture.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs", main));
    const std::string base = R"({"compilerOptions":{"baseUrl":)" + JsonPath(root_) + R"(,"rootDir":)" +
                             JsonPath(root_) + R"(,"paths":{"clock":["prod/Clock.ats"]})";
    ASSERT_NO_FATAL_FAILURE(Write("release.json", base + "}}"));
    ASSERT_NO_FATAL_FAILURE(Write("test.json", base + R"(,"mock":{"clock":{"source":"fake/Clock.ats"}}}})"));

    ASSERT_NO_FATAL_FAILURE(
        Run({"--arktsconfig=" + Path("release.json").string(), List("inputs"), Report("graph.json")}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("graph.json", {{main, {clock}}, {clock, {platform}}}, {{clock, {main}}, {platform, {clock}}}));
    ASSERT_NO_FATAL_FAILURE(Run({"--arktsconfig=" + Path("test.json").string(), List("inputs"), Report("graph.json")}));
    ASSERT_NO_FATAL_FAILURE(
        CheckReport("graph.json", {{main, {fake}}, {fake, {fixture}}}, {{fake, {main}}, {fixture, {fake}}}));
    std::ifstream stream(Path("graph.json"));
    const ark::JsonObject graph(stream.rdbuf());
    const auto &outputs = *graph.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
    EXPECT_FALSE(outputs->HasKey(clock));
    EXPECT_FALSE(outputs->HasKey(platform));
    EXPECT_TRUE(outputs->HasKey(fake));
    EXPECT_TRUE(outputs->HasKey(fixture));
}

TEST_F(DepAnalyzerCliTest, SwitchingSearchDirectoriesChangesTheResolvedProviderAndItsDownstreamEdge)
{
    ASSERT_NO_FATAL_FAILURE(Write("App.ats", "export { value } from 'sdk/Provider';"));
    ASSERT_NO_FATAL_FAILURE(Write("vendor/debug/Provider.ats", "export { value } from './Diagnostics';"));
    ASSERT_NO_FATAL_FAILURE(Write("vendor/debug/Diagnostics.ats"));
    ASSERT_NO_FATAL_FAILURE(Write("vendor/release/Provider.ats", "export { value } from './Backend';"));
    ASSERT_NO_FATAL_FAILURE(Write("vendor/release/Backend.ats"));
    const auto app = Path("App.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", app));
    for (const std::string profile : {"debug", "release"}) {
        SCOPED_TRACE(profile);
        const auto sibling = profile == "debug" ? "Diagnostics" : "Backend";
        const auto order = profile == "debug" ? R"(["debug","release"])" : R"(["release","debug"])";
        const auto config = R"({"compilerOptions":{"rootDir":)" + JsonPath(root_) + R"(,"baseUrl":)" + JsonPath(root_) +
                            R"(,"atsDependencies":{"sdk":{"moduleRoot":"vendor","searchPath":)" + order + "}}}}";
        ASSERT_NO_FATAL_FAILURE(Write("config.json", config));
        const auto provider = Path("vendor/" + profile + "/Provider.ats").string();
        const auto leaf = Path("vendor/" + profile + "/" + sibling + ".ats").string();
        ASSERT_NO_FATAL_FAILURE(Run({List("inputs.txt"), "--arktsconfig=" + Path("config.json").string()}));
        ASSERT_NO_FATAL_FAILURE(CheckReport("stdout.json", {{app, {provider}}, {provider, {leaf}}},
                                            {{provider, {app}}, {leaf, {provider}}}));
    }
}

TEST_F(DepAnalyzerCliTest, SwitchingCacheDirectoriesRetainsEdgesAndMovesBothOutputPaths)
{
    ASSERT_NO_FATAL_FAILURE(Write("App.ats", "export { value } from './lib/Value';"));
    ASSERT_NO_FATAL_FAILURE(Write("lib/Value.ats"));
    const auto app = Path("App.ats").string();
    const auto value = Path("lib/Value.ats").string();
    ASSERT_NO_FATAL_FAILURE(Write("inputs.txt", app));
    for (const std::string cache : {"debug-cache", "release-cache"}) {
        SCOPED_TRACE(cache);
        const auto config = R"({"compilerOptions":{"baseUrl":)" + JsonPath(root_) + R"(,"rootDir":)" + JsonPath(root_) +
                            R"(,"cacheDir":)" + JsonPath(Path(cache)) +
                            R"(,"atsDependencies":{"library":{"moduleRoot":"lib"}}}})";
        ASSERT_NO_FATAL_FAILURE(Write("config.json", config));
        ASSERT_NO_FATAL_FAILURE(
            Run({List("inputs.txt"), "--arktsconfig=" + Path("config.json").string(), Report("graph.json")}));
        ASSERT_NO_FATAL_FAILURE(CheckReport("graph.json", {{app, {value}}}, {{value, {app}}}));
        std::ifstream stream(Path("graph.json"));
        const ark::JsonObject report(stream.rdbuf());
        const auto &outputs = *report.GetValue<ark::JsonObject::JsonObjPointer>("outputMatching");
        const auto *appOutput = outputs->GetValue<std::string>(app);
        const auto *libOutput = outputs->GetValue<std::string>(value);
        ASSERT_NE(appOutput, nullptr);
        ASSERT_NE(libOutput, nullptr);
        EXPECT_EQ(*appOutput, Path(cache + "/App.abc").string());
        EXPECT_EQ(*libOutput, Path(cache + "/library.Value.abc").string());
    }
}

}  // namespace
