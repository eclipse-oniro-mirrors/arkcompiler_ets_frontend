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

#include "declgen_project_fixture.h"

#include <fcntl.h>
#include <unistd.h>

#include "libarkbase/os/exec.h"

namespace ark::es2panda::test {
namespace {

class DeclgenCliTest : public DeclgenProjectTest {
protected:
    void Run(const std::vector<std::string> &flags)
    {
        std::vector<const char *> args {DECLGEN_TEST_EXECUTABLE};
        for (const auto &arg : flags) {
            args.push_back(arg.c_str());
        }
        args.push_back(nullptr);
        const auto log = Path("tool.log").string();
        auto result = os::exec::ExecWithCallback(
            [&log] {
                const int fd = open(log.c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0600);
                if (fd < 0 || dup2(fd, STDOUT_FILENO) < 0 || dup2(fd, STDERR_FILENO) < 0) {
                    _exit(2);
                }
                if (fd > STDERR_FILENO) {
                    close(fd);
                }
            },
            Span<const char *>(args));
        ASSERT_TRUE(result.HasValue());
        ASSERT_EQ(result.Value(), 0) << Read(log);
        const auto messages = Read(log);
        ASSERT_EQ(messages.find(" error "), std::string::npos) << messages;
    }
};

TEST_F(DeclgenCliTest, ExplicitPathsKeepSpacesAndEqualsSignsInBothArtifactNames)
{
    ASSERT_NO_FATAL_FAILURE(Write("source files/Library.ats", "export class Library {}"));
    const auto out = Output("source files/Library.ats", "artifact dir/v1=release");
    ASSERT_TRUE(fs::create_directory(Path("artifact dir")));
    ASSERT_NO_FATAL_FAILURE(Run({"--output-ets=" + out.glue, "--extension=ats", "--output-dets=" + out.declaration,
                                 "--ets-unnamed", out.source}));
    EXPECT_NE(Read(out.declaration).find("export declare class Library"), std::string::npos);
    EXPECT_NE(Read(out.glue).find("getClass('LLibrary;')"), std::string::npos);
}

TEST_F(DeclgenCliTest, StandaloneToolAndPublicApiAgreeOnBothFiles)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", R"(
        export interface Options { prefix: string; }
        export class Service { message(opts: Options): string { return opts.prefix; } }
        export function open(): Service { return new Service(); }
    )"));
    const auto viaTool = Output("Api.ats", "via-tool");
    const auto viaApi = Output("Api.ats", "via-api");
    ASSERT_NO_FATAL_FAILURE(Run({"--extension=ats", "--ets-unnamed", "--output-dets=" + viaTool.declaration,
                                 "--output-ets=" + viaTool.glue, viaTool.source}));
    ASSERT_NO_FATAL_FAILURE(Parse({viaApi.source}));
    Create({viaApi});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto declaration = Read(viaTool.declaration);
    const auto glue = Read(viaTool.glue);
    ASSERT_NE(declaration.find("open(): Service"), std::string::npos);
    ASSERT_NE(glue.find("getFunction('LETSGLOBAL;', 'open')"), std::string::npos);
    EXPECT_EQ(declaration, Read(viaApi.declaration));
    EXPECT_EQ(glue, Read(viaApi.glue));
}

TEST_F(DeclgenCliTest, DeclarationOnlyInvocationDoesNotReplaceExistingGlue)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", "export class Library {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Library.ts", "consumer owned file"));
    const auto out = Output("Library.ats", "Library");
    ASSERT_NO_FATAL_FAILURE(Run({"--extension=ats", "--output-dets=" + out.declaration, out.source}));
    EXPECT_NE(Read(out.declaration).find("export declare class Library"), std::string::npos);
    EXPECT_EQ(Read(out.glue), "consumer owned file");
}

TEST_F(DeclgenCliTest, ExportAllMakesInternalRuntimeSymbolsAvailableInBothArtifacts)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", R"(
        class Hidden {}
        export class Visible {}
    )"));
    const auto limited = Output("Api.ats", "public");
    const auto all = Output("Api.ats", "all");
    ASSERT_NO_FATAL_FAILURE(Run(
        {"--extension=ats", "--output-dets=" + limited.declaration, "--output-ets=" + limited.glue, limited.source}));
    ASSERT_NO_FATAL_FAILURE(Run({"--extension=ats", "--output-dets=" + all.declaration, "--export-all",
                                 "--output-ets=" + all.glue, all.source}));
    for (const auto &artifact : {limited.declaration, limited.glue}) {
        SCOPED_TRACE(artifact);
        const auto contents = Read(artifact);
        EXPECT_NE(contents.find("Visible"), std::string::npos);
        EXPECT_EQ(contents.find("Hidden"), std::string::npos);
    }
    EXPECT_NE(Read(all.declaration).find("export declare class Hidden"), std::string::npos);
    EXPECT_NE(Read(all.glue).find("export const Hidden"), std::string::npos);
}

TEST_F(DeclgenCliTest, FrontendNamingOptionReachesTheGlueGenerator)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", "export function call(): int { return 42; }"));
    const auto named = Output("Api.ats", "named");
    const auto unnamed = Output("Api.ats", "unnamed");
    ASSERT_NO_FATAL_FAILURE(
        Run({"--ets-unnamed=false", "--output-dets=" + named.declaration, "--output-ets=" + named.glue, named.source}));
    ASSERT_NO_FATAL_FAILURE(Run({"--ets-unnamed=true", "--output-dets=" + unnamed.declaration,
                                 "--output-ets=" + unnamed.glue, unnamed.source}));
    EXPECT_EQ(Read(named.declaration), Read(unnamed.declaration));
    EXPECT_NE(Read(named.glue).find("getFunction('LApi/ETSGLOBAL;', 'call')"), std::string::npos);
    EXPECT_NE(Read(unnamed.glue).find("getFunction('LETSGLOBAL;', 'call')"), std::string::npos);
}

TEST_F(DeclgenCliTest, ExtensionOfTheRequestedDeclarationControlsInferredVoidReturn)
{
    ASSERT_NO_FATAL_FAILURE(Write("Worker.ats", "class Worker { complete() {} }"));
    const auto input = Path("Worker.ats").string();
    const auto ts = Path("Worker.d.ts").string();
    const auto ets = Path("Worker.d.ets").string();
    ASSERT_NO_FATAL_FAILURE(Run({"--export-all", "--output-dets=" + ts, input}));
    ASSERT_NO_FATAL_FAILURE(Run({"--output-dets=" + ets, "--export-all", input}));
    EXPECT_NE(Read(ts).find("complete(): void;"), std::string::npos);
    EXPECT_NE(Read(ets).find("complete(): undefined;"), std::string::npos);
}

}  // namespace
}  // namespace ark::es2panda::test
