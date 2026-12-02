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

class DeclgenInputOrderTest : public DeclgenProjectTest, public testing::WithParamInterface<bool> {};

TEST_P(DeclgenInputOrderTest, RoutesSameNamedClassesAndGlueBySourcePath)
{
    ASSERT_NO_FATAL_FAILURE(Write("Left.ats", "export class Shared { left(): int { return 1; } }"));
    ASSERT_NO_FATAL_FAILURE(Write("Right.ats", "export class Shared { right(): string { return 'r'; } }"));
    const auto left = Output("Left.ats", "second");
    const auto right = Output("Right.ats", "first");
    ASSERT_NO_FATAL_FAILURE(Parse({left.source, right.source}));
    Create(GetParam() ? std::vector<DeclOutput> {left, right} : std::vector<DeclOutput> {right, left});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto leftDecl = Read(left.declaration);
    const auto rightDecl = Read(right.declaration);
    EXPECT_NE(leftDecl.find("class Shared"), std::string::npos) << leftDecl;
    EXPECT_NE(leftDecl.find("left(): number"), std::string::npos) << leftDecl;
    EXPECT_EQ(leftDecl.find("right()"), std::string::npos);
    EXPECT_NE(rightDecl.find("class Shared"), std::string::npos) << rightDecl;
    EXPECT_NE(rightDecl.find("right(): string"), std::string::npos) << rightDecl;
    EXPECT_EQ(rightDecl.find("left()"), std::string::npos);
    const auto leftGlue = Read(left.glue);
    const auto rightGlue = Read(right.glue);
    EXPECT_NE(leftGlue.find("Shared"), std::string::npos) << leftGlue;
    EXPECT_NE(rightGlue.find("Shared"), std::string::npos) << rightGlue;
    EXPECT_NE(leftGlue, rightGlue);
}

INSTANTIATE_TEST_SUITE_P(OutputOrder, DeclgenInputOrderTest, testing::Bool());

TEST_F(DeclgenProjectTest, EmitsOnlyRequestedProgramsIncludingReexports)
{
    ASSERT_NO_FATAL_FAILURE(Write("Model.ats", "export class Model {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Facade.ats", "export { Model as PublicModel } from './Model';"));
    ASSERT_NO_FATAL_FAILURE(Write(
        "Consumer.ats",
        "import { PublicModel } from './Facade'; export function make(): PublicModel { return new PublicModel(); }"));
    auto model = Output("Model.ats", "Model");
    auto facade = Output("Facade.ats", "Facade");
    auto consumer = Output("Consumer.ats", "Consumer");
    ASSERT_NO_FATAL_FAILURE(Parse({model.source, facade.source, consumer.source}));
    consumer.glue.clear();
    Create({consumer, facade});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_FALSE(fs::exists(model.declaration));
    EXPECT_FALSE(fs::exists(model.glue));
    EXPECT_FALSE(fs::exists(Path("Consumer.ts")));
    const auto reexport = Read(facade.declaration);
    EXPECT_NE(reexport.find("Model as PublicModel"), std::string::npos) << reexport;
    EXPECT_NE(reexport.find("./Model"), std::string::npos);
    const auto signature = Read(consumer.declaration);
    EXPECT_NE(signature.find("make()"), std::string::npos) << signature;
    EXPECT_NE(signature.find("PublicModel"), std::string::npos) << signature;
    EXPECT_FALSE(Read(facade.glue).empty());
}

TEST_F(DeclgenProjectTest, SimultaneousOutputsUseTheirOwnDeclarationDialect)
{
    const std::string source = "class Listener { done() {} }";
    ASSERT_NO_FATAL_FAILURE(Write("First.ats", source));
    ASSERT_NO_FATAL_FAILURE(Write("Second.ats", source));
    auto ts = Output("First.ats", "first");
    ts.declaration = Path("first.d.ts").string();
    const auto ets = Output("Second.ats", "second");
    ASSERT_NO_FATAL_FAILURE(Parse({ets.source, ts.source}));
    Create({ts, ets}, false, true);
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto tsText = Read(ts.declaration);
    const auto etsText = Read(ets.declaration);
    EXPECT_NE(tsText.find("done(): void;"), std::string::npos) << tsText;
    EXPECT_NE(etsText.find("done(): undefined;"), std::string::npos) << etsText;
}

TEST_F(DeclgenProjectTest, ReexportBarrelSeparatesCompileTimeTypesFromRuntimeGlue)
{
    ASSERT_NO_FATAL_FAILURE(Write("Definitions.ats", R"(
        export interface Shape { width: int; }
        export class Square { width: int = 1; }
    )"));
    ASSERT_NO_FATAL_FAILURE(
        Write("Barrel.ats", "export { Shape as PublicShape, Square as PublicSquare } from './Definitions';"));
    auto definitions = Output("Definitions.ats", "Definitions");
    auto barrel = Output("Barrel.ats", "Barrel");
    ASSERT_NO_FATAL_FAILURE(Parse({definitions.source, barrel.source}));
    Create({definitions, barrel});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto decl = Read(barrel.declaration);
    const auto glue = Read(barrel.glue);
    EXPECT_NE(decl.find("Shape as PublicShape"), std::string::npos) << decl;
    EXPECT_NE(decl.find("Square as PublicSquare"), std::string::npos) << decl;
    EXPECT_NE(glue.find("Square as PublicSquare"), std::string::npos) << glue;
    EXPECT_EQ(glue.find("PublicShape"), std::string::npos) << glue;
    EXPECT_NE(Read(definitions.declaration).find("interface Shape"), std::string::npos);
}

TEST_F(DeclgenProjectTest, StarReexportUsesModuleSpecifierAcrossDeclarationAndGlue)
{
    ASSERT_NO_FATAL_FAILURE(Write("Provider.ats", "export class Service {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Barrel.ats", "export * from './Provider.ats';"));
    const auto provider = Output("Provider.ats", "native");
    const auto barrel = Output("Barrel.ats", "public");
    ASSERT_NO_FATAL_FAILURE(Parse({provider.source, barrel.source}));
    Create({barrel, provider});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const std::string exportLine = "export * from \"./Provider\";";
    EXPECT_NE(Read(barrel.declaration).find(exportLine), std::string::npos);
    EXPECT_NE(Read(barrel.glue).find(exportLine), std::string::npos);
    EXPECT_NE(Read(provider.declaration).find("class Service"), std::string::npos);
}

TEST_F(DeclgenProjectTest, ExternalImportedModuleIsUsableWithoutBeingAnOutput)
{
    ASSERT_NO_FATAL_FAILURE(Write("Dependency.ats", "export class Item {}"));
    ASSERT_NO_FATAL_FAILURE(Write(
        "Library.ats", "import { Item } from './Dependency'; export function pass(item: Item): Item { return item; }"));
    ASSERT_NO_FATAL_FAILURE(Write("Other.ats", "export const other: int = 1;"));
    auto library = Output("Library.ats", "Library");
    auto other = Output("Other.ats", "Other");
    const auto external = Output("Dependency.ats", "External");
    ASSERT_NO_FATAL_FAILURE(Parse({library.source, other.source}));
    Create({library, external, other});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto decl = Read(library.declaration);
    EXPECT_NE(decl.find("./Dependency"), std::string::npos) << decl;
    EXPECT_NE(decl.find("pass(item: Item): Item"), std::string::npos) << decl;
    EXPECT_FALSE(fs::exists(external.declaration));
    EXPECT_FALSE(fs::exists(external.glue));
    EXPECT_EQ(Read(other.declaration).find("Dependency"), std::string::npos);
}

TEST_F(DeclgenProjectTest, LocalTypeDependenciesOfPublicSignaturesStayInTheirOwnFiles)
{
    ASSERT_NO_FATAL_FAILURE(Write("Coordinates.ats", R"(
        export interface Detail { x: int; }
        export interface Point { position: Detail; }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("Labels.ats", R"(
        export interface Detail { label: string; }
        export interface Caption { text: Detail; }
    )"));
    const auto coords = Output("Coordinates.ats", "Coords");
    const auto labels = Output("Labels.ats", "Labels");
    ASSERT_NO_FATAL_FAILURE(Parse({coords.source, labels.source}));
    Create({labels, coords});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto point = Read(coords.declaration);
    const auto caption = Read(labels.declaration);
    EXPECT_NE(point.find("declare interface Detail"), std::string::npos) << point;
    EXPECT_NE(point.find("x: number"), std::string::npos) << point;
    EXPECT_NE(point.find("position: Detail"), std::string::npos) << point;
    EXPECT_EQ(point.find("label: string"), std::string::npos);
    EXPECT_NE(caption.find("declare interface Detail"), std::string::npos) << caption;
    EXPECT_NE(caption.find("label: string"), std::string::npos) << caption;
    EXPECT_NE(caption.find("text: Detail"), std::string::npos) << caption;
    EXPECT_EQ(caption.find("x: number"), std::string::npos);
    EXPECT_EQ(Read(coords.glue).find("interface Detail"), std::string::npos);
    EXPECT_EQ(Read(labels.glue).find("interface Detail"), std::string::npos);
}

TEST_F(DeclgenProjectTest, TwoConsumersCanBindTheSameImportAliasToDifferentModules)
{
    ASSERT_NO_FATAL_FAILURE(Write("ModelA.ats", "export class Alpha {}"));
    ASSERT_NO_FATAL_FAILURE(Write("ModelB.ats", "export class Beta {}"));
    ASSERT_NO_FATAL_FAILURE(Write("PublicA.ats", R"(
        import { Alpha as Payload } from './ModelA';
        export function echo(p: Payload): Payload { return p; }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("PublicB.ats", R"(
        import { Beta as Payload } from './ModelB';
        export function echo(p: Payload): Payload { return p; }
    )"));
    const auto a = Output("PublicA.ats", "api-a");
    const auto b = Output("PublicB.ats", "api-b");
    ASSERT_NO_FATAL_FAILURE(Parse({a.source, b.source}));
    Create({b, a});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto declA = Read(a.declaration);
    const auto declB = Read(b.declaration);
    EXPECT_NE(declA.find("Alpha as Payload"), std::string::npos) << declA;
    EXPECT_NE(declA.find("./ModelA"), std::string::npos);
    EXPECT_EQ(declA.find("ModelB"), std::string::npos);
    EXPECT_NE(declB.find("Beta as Payload"), std::string::npos) << declB;
    EXPECT_NE(declB.find("./ModelB"), std::string::npos);
    EXPECT_EQ(declB.find("ModelA"), std::string::npos);
    for (const auto &declaration : {declA, declB}) {
        EXPECT_NE(declaration.find("echo(p: Payload): Payload"), std::string::npos) << declaration;
    }
}

TEST_F(DeclgenProjectTest, TransitiveTypeOnlyReexportDoesNotBecomeARuntimeValue)
{
    ASSERT_NO_FATAL_FAILURE(Write("Model.ats", "export interface Request { ticket: int; }"));
    ASSERT_NO_FATAL_FAILURE(Write("First.ats", "export { Request as Req } from './Model';"));
    ASSERT_NO_FATAL_FAILURE(Write("Second.ats", "export { Req as Query } from './First';"));
    const auto model = Output("Model.ats", "model");
    const auto first = Output("First.ats", "first");
    const auto second = Output("Second.ats", "second");
    ASSERT_NO_FATAL_FAILURE(Parse({second.source, first.source, model.source}));
    Create({first, model, second});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    EXPECT_NE(Read(first.declaration).find("Request as Req"), std::string::npos);
    EXPECT_NE(Read(second.declaration).find("Req as Query"), std::string::npos);
    EXPECT_EQ(Read(first.glue).find("Request as Req"), std::string::npos);
    EXPECT_EQ(Read(second.glue).find("Req as Query"), std::string::npos);
}

TEST_F(DeclgenProjectTest, DefaultClassReexportAndRenamedDefaultPreserveTheProvider)
{
    ASSERT_NO_FATAL_FAILURE(Write("Plugin.ats", "export default class Plugin {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Index.ats", R"(
        export { default as InstalledPlugin } from './Plugin';
        export { default } from './Plugin';
    )"));
    const auto plugin = Output("Plugin.ats", "plugin");
    const auto index = Output("Index.ats", "index");
    ASSERT_NO_FATAL_FAILURE(Parse({index.source, plugin.source}));
    Create({plugin, index});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    for (const auto &file : {index.declaration, index.glue}) {
        SCOPED_TRACE(file);
        const auto text = Read(file);
        EXPECT_NE(text.find("export { default as InstalledPlugin } from \"./Plugin\";"), std::string::npos) << text;
        EXPECT_NE(text.find("export { default } from \"./Plugin\";"), std::string::npos) << text;
    }
}

TEST_F(DeclgenProjectTest, DefaultImportKeepsItsLocalNameInTheConsumerSignature)
{
    ASSERT_NO_FATAL_FAILURE(Write("Provider.ats", "export default class Model {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Factory.ats", R"(
        import LocalModel from './Provider';
        export function create(): LocalModel { return new LocalModel(); }
    )"));
    const auto provider = Output("Provider.ats", "provider");
    const auto factory = Output("Factory.ats", "factory");
    ASSERT_NO_FATAL_FAILURE(Parse({factory.source, provider.source}));
    Create({provider, factory});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto signature = Read(factory.declaration);
    EXPECT_NE(signature.find("import LocalModel from \"./Provider\";"), std::string::npos) << signature;
    EXPECT_NE(signature.find("create(): LocalModel;"), std::string::npos) << signature;
    const auto glue = Read(factory.glue);
    EXPECT_NE(glue.find("import LocalModel from \"./Provider\";"), std::string::npos);
    EXPECT_NE(glue.find("getFunction('LFactory/ETSGLOBAL;', 'create')"), std::string::npos);
    EXPECT_EQ(Read(provider.declaration).find("LocalModel"), std::string::npos);
}

TEST_F(DeclgenProjectTest, NamespaceImportNeededOnlyByOneSignatureStaysWithThatConsumer)
{
    ASSERT_NO_FATAL_FAILURE(Write("Contracts.ats", "export interface Token { key: int; }"));
    ASSERT_NO_FATAL_FAILURE(Write("Registry.ats", R"(
        import * as contracts from './Contracts';
        export function id(token: contracts.Token): int { return token.key; }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("Unrelated.ats", "export function id(key: string): string { return key; }"));
    const auto registry = Output("Registry.ats", "registry");
    const auto unrelated = Output("Unrelated.ats", "unrelated");
    ASSERT_NO_FATAL_FAILURE(Parse({registry.source, unrelated.source}));
    Create({unrelated, registry});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto decl = Read(registry.declaration);
    EXPECT_NE(decl.find("import * as contracts from \"./Contracts\";"), std::string::npos) << decl;
    EXPECT_NE(decl.find("id(token: contracts.Token): number;"), std::string::npos) << decl;
    const auto sibling = Read(unrelated.declaration);
    EXPECT_NE(sibling.find("id(key: string): string;"), std::string::npos);
    EXPECT_EQ(sibling.find("./Contracts"), std::string::npos);
}

TEST_F(DeclgenProjectTest, ClassHeritageAndInterfaceHeritageReferToTheExportedBase)
{
    ASSERT_NO_FATAL_FAILURE(Write("Base.ats", R"(
        export class Parent { id(): int { return 1; } }
        export interface Named { name: string; }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("Children.ats", R"(
        import { Parent, Named } from './Base';
        export class Child extends Parent {}
        export interface Labelled extends Named { label: string; }
    )"));
    auto base = Output("Base.ats", "Base");
    auto children = Output("Children.ats", "Children");
    ASSERT_NO_FATAL_FAILURE(Parse({children.source, base.source}));
    Create({children, base});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto decl = Read(children.declaration);
    EXPECT_NE(decl.find("class Child extends Parent"), std::string::npos) << decl;
    EXPECT_NE(decl.find("interface Labelled extends Named"), std::string::npos) << decl;
    EXPECT_NE(decl.find("./Base"), std::string::npos);
    const auto glue = Read(children.glue);
    EXPECT_NE(glue.find("getClass('LChildren/Child;')"), std::string::npos);
    EXPECT_EQ(glue.find("getClass('LChildren/Labelled;')"), std::string::npos);
    EXPECT_EQ(Read(base.declaration).find("Children"), std::string::npos);
}

TEST_F(DeclgenProjectTest, LocalDefaultExportsHaveDistinctModuleDescriptors)
{
    ASSERT_NO_FATAL_FAILURE(Write("Left.ats", "export default class Widget { left: int = 1; }"));
    ASSERT_NO_FATAL_FAILURE(Write("Right.ats", "export default class Widget { right: string = ''; }"));
    const auto left = Output("Left.ats", "left-default");
    const auto right = Output("Right.ats", "right-default");
    ASSERT_NO_FATAL_FAILURE(Parse({left.source, right.source}));
    Create({right, left});
    ASSERT_NO_FATAL_FAILURE(Generate());
    ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
    const auto leftDecl = Read(left.declaration);
    const auto rightDecl = Read(right.declaration);
    EXPECT_NE(leftDecl.find("default"), std::string::npos);
    EXPECT_NE(rightDecl.find("default"), std::string::npos);
    EXPECT_NE(leftDecl.find("left()"), std::string::npos) << leftDecl;
    EXPECT_NE(rightDecl.find("right()"), std::string::npos) << rightDecl;
    const auto leftGlue = Read(left.glue);
    const auto rightGlue = Read(right.glue);
    EXPECT_NE(leftGlue.find("LLeft/Widget;"), std::string::npos) << leftGlue;
    EXPECT_NE(rightGlue.find("LRight/Widget;"), std::string::npos) << rightGlue;
    EXPECT_EQ(leftGlue.find("LRight/Widget;"), std::string::npos);
    EXPECT_EQ(rightGlue.find("LLeft/Widget;"), std::string::npos);
}

}  // namespace ark::es2panda::test
