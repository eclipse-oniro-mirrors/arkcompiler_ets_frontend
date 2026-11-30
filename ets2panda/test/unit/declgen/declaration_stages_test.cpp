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

namespace ark::es2panda::test {

class DeclgenModeTest : public DeclgenProjectTest, public testing::WithParamInterface<bool> {};

TEST_P(DeclgenModeTest, GenerationStagesLeaveOutputsUntouchedUntilWrite)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", "export function identifier(value: int): int { return value; }"));
    const auto api = Output("Api.ats", "Api");
    ASSERT_NO_FATAL_FAILURE(Write("Api.d.ets", "prior declaration"));
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    Create({api}, GetParam());
    ASSERT_NE(generator_, nullptr);
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterParsed(generator_), 0);
    EXPECT_EQ(Read(api.declaration), "prior declaration");
    ASSERT_NO_FATAL_FAILURE(Check());
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterCheck(generator_), 0);
    EXPECT_EQ(Read(api.declaration), "prior declaration");
    EXPECT_FALSE(fs::exists(api.glue));
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto declaration = Read(api.declaration);
    EXPECT_NE(declaration.find("identifier(value: number): number"), std::string::npos) << declaration;
    EXPECT_NE(Read(api.glue).find("identifier"), std::string::npos);
}

INSTANTIATE_TEST_SUITE_P(OrdinaryAndIsolated, DeclgenModeTest, testing::Bool());

TEST_F(DeclgenProjectTest, DeclOutputIsRequiredEvenWhenGluePathIsProvided)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats"));
    auto api = Output("Api.ats", "Api");
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    api.declaration.clear();
    Create({api});
    EXPECT_EQ(generator_, nullptr);
    EXPECT_TRUE(api_->IsAnyError(context_));
    EXPECT_FALSE(fs::exists(api.glue));
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find("--output-dets and --output-ets"),
              std::string::npos);
}

TEST_F(DeclgenProjectTest, NoInputsCreatesNoGenerator)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats"));
    ASSERT_NO_FATAL_FAILURE(Parse({Path("Api.ats").string()}));
    Create({});
    EXPECT_EQ(generator_, nullptr);
}

TEST_F(DeclgenProjectTest, FailedDeclarationWriteLeavesExistingGlueUntouched)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats"));
    auto api = Output("Api.ats", "Api");
    api.declaration = Path("absent/Api.d.ets").string();
    ASSERT_NO_FATAL_FAILURE(Write("Api.ts", "prior glue"));
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    Create({api});
    ASSERT_NO_FATAL_FAILURE(Generate());
    EXPECT_NE(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_TRUE(api_->IsAnyError(context_));
    EXPECT_FALSE(fs::exists(api.declaration));
    EXPECT_EQ(Read(api.glue), "prior glue");
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find(api.declaration), std::string::npos);
}

TEST_F(DeclgenProjectTest, MissingBothOutputsReportsMissingFileDiagnostic)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats"));
    auto api = Output("Api.ats", "Api");
    api.declaration.clear();
    api.glue.clear();
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    Create({api});
    EXPECT_EQ(generator_, nullptr);
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find("Output file path must be specified"),
              std::string::npos);
}

TEST_F(DeclgenProjectTest, GlueWriteFailureReportsTheGluePathAfterWritingDeclaration)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", "export class PublicApi {}"));
    auto api = Output("Api.ats", "Api");
    api.glue = Path("absent/Api.ts").string();
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    Create({api});
    ASSERT_NO_FATAL_FAILURE(Generate());
    EXPECT_NE(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_NE(Read(api.declaration).find("class PublicApi"), std::string::npos);
    EXPECT_FALSE(fs::exists(api.glue));
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find(api.glue), std::string::npos);
}

TEST_F(DeclgenProjectTest, SimultaneousStageReentryDoesNotDuplicateExportsOrGlue)
{
    ASSERT_NO_FATAL_FAILURE(Write("One.ats", "export class One {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Two.ats", "export class Two {}"));
    const auto one = Output("One.ats", "One");
    const auto two = Output("Two.ats", "Two");
    ASSERT_NO_FATAL_FAILURE(Parse({one.source, two.source}));
    Create({one, two});
    ASSERT_NE(generator_, nullptr);
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterParsed(generator_), 0);
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterParsed(generator_), 0);
    ASSERT_NO_FATAL_FAILURE(Check());
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterCheck(generator_), 0);
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto firstDecl = Read(one.declaration);
    const auto secondDecl = Read(two.declaration);
    const auto firstGlue = Read(one.glue);
    const auto secondGlue = Read(two.glue);
    ASSERT_NE(firstDecl.find("class One"), std::string::npos);
    ASSERT_NE(secondDecl.find("class Two"), std::string::npos);
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterCheck(generator_), 0);
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_EQ(Read(one.declaration), firstDecl);
    EXPECT_EQ(Read(two.declaration), secondDecl);
    EXPECT_EQ(Read(one.glue), firstGlue);
    EXPECT_EQ(Read(two.glue), secondGlue);
}

class DeclgenExportAllTest : public DeclgenProjectTest, public testing::WithParamInterface<bool> {};

TEST_P(DeclgenExportAllTest, ExportPolicyAppliesToDeclarationsAndRuntimeValues)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        class Internal {}
        export class Public {}
    )"));
    const auto library = Output("Library.ats", "abi");
    ASSERT_NO_FATAL_FAILURE(Parse({library.source}));
    Create({library}, false, GetParam());
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto decl = Read(library.declaration);
    const auto glue = Read(library.glue);
    EXPECT_NE(decl.find("export declare class Public"), std::string::npos) << decl;
    EXPECT_NE(glue.find("Public"), std::string::npos);
    EXPECT_EQ(decl.find("export declare class Internal") != std::string::npos, GetParam()) << decl;
    EXPECT_EQ(glue.find("Internal") != std::string::npos, GetParam()) << glue;
}

INSTANTIATE_TEST_SUITE_P(ExplicitAndAll, DeclgenExportAllTest, testing::Bool());

class DeclgenAnnotationTest : public DeclgenProjectTest, public testing::WithParamInterface<bool> {};

TEST_P(DeclgenAnnotationTest, DecoratedPropertiesFollowTheRequestedAnnotationMode)
{
    ASSERT_NO_FATAL_FAILURE(Write("View.ats", R"(
        export @interface Component {}
        export @interface State {}
        @Component
        export class View {
            @State
            count: int = 0;
        }
    )"));
    const auto view = Output("View.ats", "View");
    ASSERT_NO_FATAL_FAILURE(Parse({view.source}));
    Create({view}, false, false, GetParam());
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto text = Read(view.declaration);
    EXPECT_EQ(text.find("@Component") != std::string::npos, GetParam()) << text;
    EXPECT_EQ(text.find("@State") != std::string::npos, GetParam()) << text;
    if (GetParam()) {
        EXPECT_NE(text.find("public count: number;"), std::string::npos) << text;
    } else {
        EXPECT_NE(text.find("get count(): number;"), std::string::npos) << text;
        EXPECT_NE(text.find("set count("), std::string::npos) << text;
    }
}

INSTANTIATE_TEST_SUITE_P(EmitOrOmit, DeclgenAnnotationTest, testing::Bool());

TEST_F(DeclgenProjectTest, RepeatedWritesRestoreArtifactsWithoutAppending)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", "export class Library {}"));
    const auto api = Output("Api.ats", "Api");
    ASSERT_NO_FATAL_FAILURE(Parse({api.source}));
    Create({api});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto expectedDecl = Read(api.declaration);
    const auto expectedGlue = Read(api.glue);
    ASSERT_NE(expectedDecl.find("class Library"), std::string::npos);
    ASSERT_NE(expectedGlue.find("Library"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(Write("Api.d.ets", "old declaration\n" + expectedDecl));
    ASSERT_NO_FATAL_FAILURE(Write("Api.ts", "old glue\n" + expectedGlue));
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_EQ(Read(api.declaration), expectedDecl);
    EXPECT_EQ(Read(api.glue), expectedGlue);
}

// The driver can compile the same project one entry at a time or in a simultaneous batch.
// The declaration surface is identical. Unnamed single-file compilation uses unqualified runtime descriptors.
TEST_P(DeclgenModeTest, BatchAndIndividualInvocationsAgreeOnGenericAndRuntimeExports)
{
    ASSERT_NO_FATAL_FAILURE(Write("Data.ats", R"(
        export interface Envelope<T> { content: T; }
        export class Message { text: string = ''; }
        export enum Status { Ready, Done }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("Service.ats", R"(
        import { Envelope, Message, Status } from './Data';
        export function unwrap(box: Envelope<Message>): Message { return box.content; }
        export function initial(): Status { return Status.Ready; }
    )"));
    const auto data = Output("Data.ats", "reference-data");
    const auto service = Output("Service.ats", "reference-service");
    for (const auto &single : {data, service}) {
        ASSERT_NO_FATAL_FAILURE(Parse({single.source}));
        Create({single}, GetParam());
        ASSERT_NO_FATAL_FAILURE(Generate());
        ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
        CloseSession();
    }
    const auto batchData = Output("Data.ats", "batch-data");
    const auto batchService = Output("Service.ats", "batch-service");
    ASSERT_NO_FATAL_FAILURE(Parse({service.source, data.source}));
    Create({batchData, batchService}, GetParam());
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);

    ASSERT_NE(Read(data.declaration).find("interface Envelope<T>"), std::string::npos);
    ASSERT_NE(Read(service.declaration).find("Envelope<Message>"), std::string::npos);
    EXPECT_EQ(Read(batchData.declaration), Read(data.declaration));
    EXPECT_EQ(Read(batchService.declaration), Read(service.declaration));
    const auto dataGlue = Read(batchData.glue);
    EXPECT_NE(dataGlue.find("getClass('LData/Message;')"), std::string::npos);
    EXPECT_NE(dataGlue.find("getClass('LData/Status;')"), std::string::npos);
    EXPECT_NE(Read(data.glue).find("getClass('LMessage;')"), std::string::npos);
    EXPECT_NE(Read(batchService.glue).find("getFunction('LService/ETSGLOBAL;', 'unwrap')"), std::string::npos);
    EXPECT_NE(Read(service.glue).find("getFunction('LETSGLOBAL;', 'unwrap')"), std::string::npos);
}

TEST_P(DeclgenModeTest, CheckerFailureAfterParsedStagePreservesPreviousArtifacts)
{
    ASSERT_NO_FATAL_FAILURE(Write("Broken.ats", "export function value(): int { return 'wrong type'; }"));
    ASSERT_NO_FATAL_FAILURE(Write("old.d.ets", "previous declarations"));
    ASSERT_NO_FATAL_FAILURE(Write("old.ts", "previous bindings"));
    const auto output = Output("Broken.ats", "old");
    ASSERT_NO_FATAL_FAILURE(Parse({output.source}));
    Create({output}, GetParam());
    ASSERT_NE(generator_, nullptr);
    ASSERT_EQ(api_->GenerateTsDeclarationsAfterParsed(generator_), 0);
    api_->ProceedToState(context_, ES2PANDA_STATE_CHECKED);
    ASSERT_EQ(api_->ContextState(context_), ES2PANDA_STATE_ERROR);
    EXPECT_TRUE(api_->IsAnyError(context_));
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find("Broken.ats"), std::string::npos);
    EXPECT_EQ(Read(output.declaration), "previous declarations");
    EXPECT_EQ(Read(output.glue), "previous bindings");
}

TEST_F(DeclgenProjectTest, FreshGenerationAfterAnEditDropsDeletedExportsInBothArtifacts)
{
    ASSERT_NO_FATAL_FAILURE(Write("Plugin.ats", "export class RemovedService {} export class KeptService {}"));
    const auto plugin = Output("Plugin.ats", "plugin");
    ASSERT_NO_FATAL_FAILURE(Parse({plugin.source}));
    Create({plugin});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    ASSERT_NE(Read(plugin.declaration).find("RemovedService"), std::string::npos);
    ASSERT_NE(Read(plugin.glue).find("RemovedService"), std::string::npos);
    CloseSession();

    ASSERT_NO_FATAL_FAILURE(Write("Plugin.ats", "export class AddedService {} export class KeptService {}"));
    ASSERT_NO_FATAL_FAILURE(Parse({plugin.source}));
    Create({plugin});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    for (const auto &path : {plugin.declaration, plugin.glue}) {
        SCOPED_TRACE(path);
        const auto actual = Read(path);
        EXPECT_NE(actual.find("AddedService"), std::string::npos);
        EXPECT_NE(actual.find("KeptService"), std::string::npos);
        EXPECT_EQ(actual.find("RemovedService"), std::string::npos);
    }
}

TEST_F(DeclgenProjectTest, BatchWriteCanBeRetriedAfterCreatingAnOutputDirectory)
{
    ASSERT_NO_FATAL_FAILURE(Write("Alpha.ats", "export class Alpha {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Beta.ats", "export class Beta {}"));
    const auto alpha = Output("Alpha.ats", "alpha-out");
    const auto beta = Output("Beta.ats", "subdir/beta-out");
    ASSERT_NO_FATAL_FAILURE(Parse({alpha.source, beta.source}));
    Create({alpha, beta});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_NE(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_NE(std::string(api_->GetAllErrorMessages(context_)).find(beta.declaration), std::string::npos);
    EXPECT_FALSE(fs::exists(beta.glue));

    ASSERT_TRUE(fs::create_directory(Path("subdir")));
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto a = Read(alpha.declaration);
    const auto b = Read(beta.declaration);
    EXPECT_EQ(a.find("class Alpha"), a.rfind("class Alpha"));
    EXPECT_NE(a.find("class Alpha"), std::string::npos);
    EXPECT_EQ(b.find("class Beta"), b.rfind("class Beta"));
    EXPECT_NE(b.find("class Beta"), std::string::npos);
    EXPECT_NE(Read(alpha.glue).find("LAlpha/Alpha;"), std::string::npos);
    EXPECT_NE(Read(beta.glue).find("LBeta/Beta;"), std::string::npos);
}

TEST_F(DeclgenProjectTest, ChangingOutputPathsAndModePreservesAnExplicitPublicSignature)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", "export class Service { ready(): boolean { return true; } }"));
    const auto first = Output("Library.ats", "original");
    const auto second = Output("Library.ats", "new");
    ASSERT_NO_FATAL_FAILURE(Parse({first.source}));
    Create({first});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    CloseSession();
    ASSERT_NO_FATAL_FAILURE(Parse({second.source}));
    Create({second}, true);
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto baseline = Read(first.declaration);
    ASSERT_NE(baseline.find("ready(): boolean"), std::string::npos);
    EXPECT_EQ(Read(second.declaration), baseline);
    EXPECT_EQ(Read(second.glue), Read(first.glue));
}

}  // namespace ark::es2panda::test
