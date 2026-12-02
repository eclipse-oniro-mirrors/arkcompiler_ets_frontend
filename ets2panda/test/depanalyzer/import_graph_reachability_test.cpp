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

#include "driver/dependency_analyzer/dep_analyzer.h"
#include "path_getter.h"
#include "test/unit/import_path_manager/module_project_test.h"

#include "generated/import_graphs/cases.h"

namespace {

using ark::es2panda::test::graph_corpus::GraphCase;
using ark::es2panda::test::graph_corpus::NODE_COUNT;
constexpr unsigned GRAPH_COUNT = 1U << (NODE_COUNT * (NODE_COUNT - 1));
constexpr unsigned BATCH_SIZE = 64;

class DependencyGraphCorpusTest : public ark::es2panda::util::test::ModuleProjectTest,
                                  public testing::WithParamInterface<unsigned> {
protected:
    struct ExpectedGraph {
        DepAnalyzer::FileDependenciesMap imports;
        DepAnalyzer::FileDependenciesMap importers;
        DepAnalyzer::ProcessedFilesMap files;
    };

    void WriteNode(const std::string &prefix, const GraphCase &graph, size_t node, ExpectedGraph &expected)
    {
        const auto name = prefix + std::to_string(node) + ".ats";
        const auto path = Path(name).string();
        const bool reached = (graph.reached & (1U << node)) != 0;
        if (reached) {
            expected.files.insert(path);
        }
        std::string source;
        for (size_t peer = 0; peer < NODE_COUNT; ++peer) {
            const auto target = prefix + std::to_string(peer) + ".ats";
            const auto peerPath = Path(target).string();
            if ((graph.imports[node] & (1U << peer)) != 0) {
                source += "import { value as v" + std::to_string(peer) + " } from './" + target + "';\n";
                if (reached) {
                    expected.imports[path].insert(peerPath);
                }
            }
            if ((graph.importers[node] & (1U << peer)) != 0) {
                expected.importers[path].insert(peerPath);
            }
        }
        source += "export const value: int = 1;\n";
        ASSERT_NO_FATAL_FAILURE(Write(name, source));
    }

    void CheckBatch(unsigned first)
    {
        ASSERT_EQ(ark::es2panda::test::graph_corpus::CaseCount(), GRAPH_COUNT);
        std::string index;
        ExpectedGraph expected;
        const auto entry = Path("entry.ats").string();
        expected.files.insert(entry);
        for (unsigned i = first; i < first + BATCH_SIZE; ++i) {
            const auto *graph = ark::es2panda::test::graph_corpus::CaseAt(i);
            ASSERT_NE(graph, nullptr) << "Missing corpus case at index " << i;
            const auto prefix = "graph_" + std::to_string(i) + "_";
            const auto root = Path(prefix + "0.ats").string();
            index += "import { value as value" + std::to_string(i) + " } from './" + prefix + "0.ats';\n";
            expected.files.insert(root);
            expected.imports[entry].insert(root);
            expected.importers[root].insert(entry);
            for (size_t node = 0; node < NODE_COUNT; ++node) {
                ASSERT_NO_FATAL_FAILURE(WriteNode(prefix, *graph, node, expected));
            }
        }
        ASSERT_NO_FATAL_FAILURE(Write("entry.ats", index));
        DepAnalyzer analyzer;
        ASSERT_EQ(analyzer.AnalyzeDeps(test::utils::DepAnalyzerTestsBinPathGet(), "", {entry}), 0);
        EXPECT_EQ(std::as_const(analyzer).GetAlreadyProcessedFiles(), expected.files);
        EXPECT_EQ(analyzer.GetDirectDependencies(), expected.imports);
        EXPECT_EQ(analyzer.GetDirectDependants(), expected.importers);
    }
};

TEST_P(DependencyGraphCorpusTest, TraversesOnlyEdgesReachableFromEntry)
{
    ASSERT_NO_FATAL_FAILURE(CheckBatch(GetParam()));
}

INSTANTIATE_TEST_SUITE_P(FourModules, DependencyGraphCorpusTest, testing::Range(0U, GRAPH_COUNT, BATCH_SIZE));

}  // namespace
