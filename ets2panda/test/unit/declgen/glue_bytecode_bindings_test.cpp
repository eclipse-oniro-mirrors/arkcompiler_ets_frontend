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

#include <regex>
#include <set>

#include "libarkbase/os/exec.h"
#include "libarkfile/class_data_accessor-inl.h"
#include "libarkfile/file-inl.h"
#include "libarkfile/proto_data_accessor-inl.h"

namespace ark::es2panda::test {
namespace {

using Names = std::set<std::string>;
using Member = std::pair<std::string, std::string>;

struct RuntimeLookups {
    Names classes;
    std::set<Member> functions;
    std::set<Member> properties {};
};

// Read runtime calls, including the owner in getFunction. A name in an import or declaration
// alone is insufficient evidence that the generated glue addresses the right bytecode symbol.
RuntimeLookups ReadRuntimeLookups(const std::string &glue)
{
    static const std::regex classCall(R"(\.Panda\.getClass\('([^']+)'\))");
    static const std::regex functionCall(R"(\.Panda\.getFunction\('([^']+)',\s*'([^']+)'\))");
    static const std::regex propertyAccess(R"(\.Panda\.getClass\('([^']+)'\)\.([A-Za-z_$][A-Za-z0-9_$]*))");
    constexpr size_t ownerGroup = 1;
    constexpr size_t memberGroup = 2;
    RuntimeLookups lookups;
    for (std::sregex_iterator it(glue.begin(), glue.end(), classCall), end; it != end; ++it) {
        lookups.classes.insert((*it)[ownerGroup].str());
    }
    for (std::sregex_iterator it(glue.begin(), glue.end(), functionCall), end; it != end; ++it) {
        lookups.functions.emplace((*it)[ownerGroup].str(), (*it)[memberGroup].str());
    }
    for (std::sregex_iterator it(glue.begin(), glue.end(), propertyAccess), end; it != end; ++it) {
        lookups.properties.emplace((*it)[ownerGroup].str(), (*it)[memberGroup].str());
    }
    return lookups;
}

void CheckLocalClass(const panda_file::File &abc, const std::string &descriptor)
{
    const auto id = abc.GetClassId(reinterpret_cast<const uint8_t *>(descriptor.c_str()));
    ASSERT_TRUE(id.IsValid()) << descriptor;
    ASSERT_FALSE(abc.IsExternal(id)) << descriptor;
}

void CheckStaticFunction(const panda_file::File &abc, const Member &function)
{
    const auto &[owner, name] = function;
    SCOPED_TRACE(owner + "." + name);
    ASSERT_NO_FATAL_FAILURE(CheckLocalClass(abc, owner));
    const auto id = abc.GetClassId(reinterpret_cast<const uint8_t *>(owner.c_str()));
    panda_file::ClassDataAccessor record(abc, id);
    Names methods;
    record.EnumerateMethods([&abc, &methods](const panda_file::MethodDataAccessor &method) {
        if (method.IsStatic()) {
            methods.emplace(reinterpret_cast<const char *>(abc.GetStringData(method.GetNameId()).data));
        }
    });
    EXPECT_NE(methods.find(name), methods.end()) << testing::PrintToString(methods);
}

void CheckStaticProperty(const panda_file::File &abc, const Member &property)
{
    const auto &[owner, name] = property;
    SCOPED_TRACE(owner + "." + name);
    ASSERT_NO_FATAL_FAILURE(CheckLocalClass(abc, owner));
    const auto id = abc.GetClassId(reinterpret_cast<const uint8_t *>(owner.c_str()));
    panda_file::ClassDataAccessor record(abc, id);
    Names fields;
    record.EnumerateFields([&abc, &fields](const panda_file::FieldDataAccessor &field) {
        if (field.IsStatic()) {
            fields.emplace(reinterpret_cast<const char *>(abc.GetStringData(field.GetNameId()).data));
        }
    });
    EXPECT_NE(fields.find(name), fields.end()) << testing::PrintToString(fields);
}

class DeclgenBytecodeTest : public DeclgenProjectTest {
protected:
    void GenerateBindings(const std::vector<DeclOutput> &modules, bool isolated = false)
    {
        std::vector<std::string> roots;
        for (const auto &module : modules) {
            roots.push_back(module.source);
        }
        ASSERT_NO_FATAL_FAILURE(Parse(roots));
        Create(modules, isolated);
        ASSERT_NO_FATAL_FAILURE(Generate());
        ASSERT_EQ(api_->WriteTsDeclarations(generator_), 0);
        CloseSession();
    }

    // Unnamed single-file glue addresses the global namespace. Simultaneous glue addresses
    // named modules, so independently compile each entry with its module name enabled.
    void VerifyAgainstAbc(const DeclOutput &module, bool named, const RuntimeLookups &expected,
                          const std::set<Member> &namespaceMethods = {})
    {
        SCOPED_TRACE(module.source);
        const auto abcPath = module.glue + ".abc";
        const auto outArg = "--output=" + abcPath;
        auto result =
            os::exec::Exec(ES2PANDA_BIN_PATH, "--extension=ats", named ? "--ets-unnamed=false" : "--ets-unnamed=true",
                           outArg.c_str(), module.source.c_str());
        ASSERT_TRUE(result.HasValue());
        ASSERT_EQ(result.Value(), 0);
        const auto abc = panda_file::File::Open(abcPath);
        ASSERT_NE(abc, nullptr) << abcPath;
        const auto actual = ReadRuntimeLookups(Read(module.glue));
        EXPECT_EQ(actual.classes, expected.classes);
        EXPECT_EQ(actual.functions, expected.functions);
        EXPECT_EQ(actual.properties, expected.properties);
        for (const auto &descriptor : actual.classes) {
            EXPECT_NO_FATAL_FAILURE(CheckLocalClass(*abc, descriptor));
        }
        for (const auto &function : actual.functions) {
            EXPECT_NO_FATAL_FAILURE(CheckStaticFunction(*abc, function));
        }
        for (const auto &property : actual.properties) {
            if (namespaceMethods.count(property) != 0U) {
                EXPECT_NO_FATAL_FAILURE(CheckStaticFunction(*abc, property));
            } else {
                EXPECT_NO_FATAL_FAILURE(CheckStaticProperty(*abc, property));
            }
        }
    }
};

TEST_F(DeclgenBytecodeTest, UnnamedModuleBindsClassEnumAndFunctionToLocalDefinitions)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export interface Spec { name: string; }
        export class Worker { run(): int { return 1; } }
        export enum State { Idle, Ready }
        export function current(): State { return State.Ready; }
    )"));
    const auto module = Output("Library.ats", "public-api");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto declaration = Read(module.declaration);
    EXPECT_NE(declaration.find("interface Spec"), std::string::npos);
    EXPECT_NE(declaration.find("class Worker"), std::string::npos);
    EXPECT_NE(declaration.find("enum State"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(
        VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LWorker;", "LState;"}, {{"LETSGLOBAL;", "current"}}}));
}

TEST_F(DeclgenBytecodeTest, IdenticalPublicNamesResolveInTheOwningNamedModule)
{
    ASSERT_NO_FATAL_FAILURE(Write("Client.ats", R"(
        export class Request { token: int = 1; }
        export function create(): Request { return new Request(); }
    )"));
    ASSERT_NO_FATAL_FAILURE(Write("Server.ats", R"(
        export class Request { token: string = 'server'; }
        export function create(): Request { return new Request(); }
    )"));
    const auto client = Output("Client.ats", "second");
    const auto server = Output("Server.ats", "first");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({server, client}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(
        client, true, {{"LClient/ETSGLOBAL;", "LClient/Request;"}, {{"LClient/ETSGLOBAL;", "create"}}}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(
        server, true, {{"LServer/ETSGLOBAL;", "LServer/Request;"}, {{"LServer/ETSGLOBAL;", "create"}}}));
}

TEST_F(DeclgenBytecodeTest, ReexportedAliasUsesProviderBytecodeWithoutCreatingABarrelClass)
{
    ASSERT_NO_FATAL_FAILURE(Write("Native.ats", "export class Codec {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Facade.ats", "export { Codec as PublicCodec } from './Native';"));
    const auto native = Output("Native.ats", "native");
    const auto facade = Output("Facade.ats", "facade");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({facade, native}, true));
    EXPECT_NE(Read(facade.glue).find("export { Codec as PublicCodec } from \"./Native\";"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(native, true, {{"LNative/ETSGLOBAL;", "LNative/Codec;"}, {}}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(facade, true, {{"LFacade/ETSGLOBAL;"}, {}}));
}

TEST_F(DeclgenBytecodeTest, DefaultFunctionLooksUpItsDeclaredMethodBeforeExportingDefault)
{
    ASSERT_NO_FATAL_FAILURE(Write("Entry.ats", "export default function start(): int { return 3; }"));
    const auto entry = Output("Entry.ats", "entry-api");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({entry}));
    EXPECT_NE(Read(entry.glue).find("export default start;"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(entry, false, {{"LETSGLOBAL;"}, {{"LETSGLOBAL;", "start"}}}));
}

TEST_F(DeclgenBytecodeTest, TypeOnlyModuleNeedsNoClassOrFunctionBindingForItsExports)
{
    ASSERT_NO_FATAL_FAILURE(Write("Types.ats", R"(
        export interface Header { version: int; }
        export type RequestHeader = Header;
    )"));
    const auto types = Output("Types.ats", "types");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({types}));
    const auto declaration = Read(types.declaration);
    EXPECT_NE(declaration.find("interface Header"), std::string::npos);
    EXPECT_NE(declaration.find("RequestHeader"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(types, false, {{"LETSGLOBAL;"}, {}}));
}

TEST_F(DeclgenBytecodeTest, ConstAndMutableGlobalExportsAddressStaticFieldsInTheCompiledClass)
{
    ASSERT_NO_FATAL_FAILURE(Write("Settings.ats", R"(
        export const label: string = "production";
        export let revision: int = 1;
        export function update(): void { revision++; }
    )"));
    const auto settings = Output("Settings.ats", "settings");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({settings}));
    const auto glue = Read(settings.glue);
    EXPECT_NE(glue.find("export const label"), std::string::npos);
    EXPECT_NE(glue.find("export let revision"), std::string::npos);
    const auto decl = Read(settings.declaration);
    EXPECT_NE(decl.find("export declare const label: string"), std::string::npos);
    EXPECT_NE(decl.find("export declare let revision: number"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(
        settings, false,
        {{"LETSGLOBAL;"}, {{"LETSGLOBAL;", "update"}}, {{"LETSGLOBAL;", "label"}, {"LETSGLOBAL;", "revision"}}}));
}

TEST_F(DeclgenBytecodeTest, IndependentModulesExposeSameNamedFieldsOfDifferentTypes)
{
    ASSERT_NO_FATAL_FAILURE(Write("Numeric.ats", "export const value: int = 1;"));
    ASSERT_NO_FATAL_FAILURE(Write("Text.ats", "export const value: string = 'one';"));
    const auto numeric = Output("Numeric.ats", "numeric");
    const auto text = Output("Text.ats", "text");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({numeric, text}, true));
    EXPECT_NE(Read(numeric.declaration).find("value: number"), std::string::npos);
    EXPECT_NE(Read(text.declaration).find("value: string"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(
        VerifyAgainstAbc(numeric, true, {{"LNumeric/ETSGLOBAL;"}, {}, {{"LNumeric/ETSGLOBAL;", "value"}}}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(text, true, {{"LText/ETSGLOBAL;"}, {}, {{"LText/ETSGLOBAL;", "value"}}}));
}

TEST_F(DeclgenBytecodeTest, DerivedClassGlueUsesTheRecordThatInheritsTheDeclaredBase)
{
    ASSERT_NO_FATAL_FAILURE(Write("Base.ats", "export class Parent { name(): string { return 'base'; } }"));
    ASSERT_NO_FATAL_FAILURE(Write("Extension.ats", R"(
        import { Parent } from './Base';
        export class Child extends Parent {}
    )"));
    const auto base = Output("Base.ats", "provider");
    const auto extension = Output("Extension.ats", "extension");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({extension, base}));
    EXPECT_NE(Read(extension.declaration).find("class Child extends Parent"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(base, true, {{"LBase/ETSGLOBAL;", "LBase/Parent;"}, {}}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(extension, true, {{"LExtension/ETSGLOBAL;", "LExtension/Child;"}, {}}));
    const auto abc = panda_file::File::Open(extension.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    const auto child = abc->GetClassId(reinterpret_cast<const uint8_t *>("LExtension/Child;"));
    ASSERT_TRUE(child.IsValid());
    panda_file::ClassDataAccessor record(*abc, child);
    const auto super = record.GetSuperClassId();
    ASSERT_TRUE(super.IsValid());
    EXPECT_STREQ(reinterpret_cast<const char *>(abc->GetStringData(super).data), "LBase/Parent;");
}

TEST_F(DeclgenBytecodeTest, RuntimeExportsExcludeImplementationOnlySymbolsInTheSameFile)
{
    ASSERT_NO_FATAL_FAILURE(Write("Plugin.ats", R"(
        class InternalState { count: int = 0; }
        function makeState(): InternalState { return new InternalState(); }
        export function count(): int { return makeState().count; }
    )"));
    const auto plugin = Output("Plugin.ats", "plugin");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({plugin}));
    const auto decl = Read(plugin.declaration);
    EXPECT_NE(decl.find("count(): number"), std::string::npos);
    EXPECT_EQ(decl.find("export declare class InternalState"), std::string::npos) << decl;
    EXPECT_EQ(decl.find("makeState"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(plugin, false, {{"LETSGLOBAL;"}, {{"LETSGLOBAL;", "count"}}}));
    const auto abc = panda_file::File::Open(plugin.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    ASSERT_NO_FATAL_FAILURE(CheckLocalClass(*abc, "LInternalState;"));
    ASSERT_NO_FATAL_FAILURE(CheckStaticFunction(*abc, {"LETSGLOBAL;", "makeState"}));
}

TEST_F(DeclgenBytecodeTest, NamespaceMembersUseTheNamespaceRecordAndNestedClassDescriptor)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export namespace Catalog {
            export const version: int = 1;
            export function id(): int { return version; }
            export class Item {}
        }
    )"));
    const auto module = Output("Library.ats", "catalog");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    EXPECT_NE(decl.find("namespace Catalog"), std::string::npos);
    EXPECT_NE(decl.find("function id(): number"), std::string::npos);
    EXPECT_NE(decl.find("const version: number"), std::string::npos);
    const Member id {"LCatalog;", "id"};
    const Member version {"LCatalog;", "version"};
    ASSERT_NO_FATAL_FAILURE(
        VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LCatalog;", "LCatalog/Item;"}, {}, {id, version}}, {id}));
}

struct DeclarationSurface {
    std::string name;
    std::string source;
    std::vector<std::string> signatures;
    RuntimeLookups bindings;
};

class DeclgenSurfaceBytecodeTest : public DeclgenBytecodeTest,
                                   public testing::WithParamInterface<DeclarationSurface> {};

TEST_P(DeclgenSurfaceBytecodeTest, StaticSignatureAndRuntimeLookupAgreeOnTheExportedValue)
{
    const auto &scenario = GetParam();
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", scenario.source));
    const auto module = Output("Library.ats", "module");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    for (const auto &signature : scenario.signatures) {
        EXPECT_NE(decl.find(signature), std::string::npos) << signature << '\n' << decl;
    }
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, scenario.bindings));
}

INSTANTIATE_TEST_SUITE_P(
    ExportedValues, DeclgenSurfaceBytecodeTest,
    testing::Values(DeclarationSurface {"AsyncFunction",
                                        "export async function resolve(value: int): Promise<int> { return value; }",
                                        {"function resolve(value: number): Promise<number>"},
                                        {{"LETSGLOBAL;"}, {{"LETSGLOBAL;", "resolve"}}}},
                    DeclarationSurface {"CallableField",
                                        R"(export type Fn = (a: int) => string;
           export const run: Fn = (a: int): string => 'v';)",
                                        {"const run: Fn", "type Fn = (a: number) => string"},
                                        {{"LETSGLOBAL;"}, {}, {{"LETSGLOBAL;", "run"}}}},
                    DeclarationSurface {"GenericClassAndFunction",
                                        R"(export class Wrapper<T> { value: T; constructor(v: T) { this.value = v; } }
           export function copy<T>(v: T): T { return v; })",
                                        {"class Wrapper<T>", "constructor(v: T)", "function copy<T>(v: T): T"},
                                        {{"LETSGLOBAL;", "LWrapper;"}, {{"LETSGLOBAL;", "copy"}}}},
                    DeclarationSurface {"UnionOfRuntimeClasses",
                                        R"(export class Ok {} export class Fail {}
           export type Outcome = Ok | Fail;
           export function get(): Outcome { return new Ok(); })",
                                        {"type Outcome = Ok | Fail", "function get(): Outcome"},
                                        {{"LETSGLOBAL;", "LOk;", "LFail;"}, {{"LETSGLOBAL;", "get"}}}},
                    DeclarationSurface {
                        "DefaultFactory",
                        R"(export class Product {}
           export default function build(): Product { return new Product(); })",
                        {"declare function build(): Product", "export default build", "export declare class Product"},
                        {{"LETSGLOBAL;", "LProduct;"}, {{"LETSGLOBAL;", "build"}}}}),
    [](const testing::TestParamInfo<DeclarationSurface> &info) { return info.param.name; });

// The reference table contains only reference slots. A primitive between two
// references advances the short signature, but consumes no reference-table entry.
std::vector<std::string> ReadSignature(const panda_file::File &abc, const panda_file::MethodDataAccessor &method)
{
    panda_file::ProtoDataAccessor proto(abc, method.GetProtoId());
    size_t refIndex = 0;
    auto describe = [&abc, &proto, &refIndex](panda_file::Type type) -> std::string {
        if (type.IsReference()) {
            auto ref = proto.GetReferenceType(refIndex++);
            return reinterpret_cast<const char *>(abc.GetStringData(ref).data);
        }
        return panda_file::Type::GetSignatureByTypeId(type);
    };
    std::vector<std::string> types {describe(proto.GetReturnType())};
    for (size_t i = 0; i < proto.GetNumArgs(); ++i) {
        types.push_back(describe(proto.GetArgType(i)));
    }
    return types;
}

void ExpectMethodSignature(const DeclOutput &module, const Member &binding, const std::vector<std::string> &types,
                           bool isStatic = true)
{
    SCOPED_TRACE(module.source + ": " + binding.first + "." + binding.second);
    const auto abc = panda_file::File::Open(module.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    ASSERT_NO_FATAL_FAILURE(CheckLocalClass(*abc, binding.first));
    auto id = abc->GetClassId(reinterpret_cast<const uint8_t *>(binding.first.c_str()));
    panda_file::ClassDataAccessor record(*abc, id);
    std::vector<std::vector<std::string>> signatures;
    record.EnumerateMethods([&abc, &signatures, &binding, isStatic](const panda_file::MethodDataAccessor &method) {
        const auto *name = reinterpret_cast<const char *>(abc->GetStringData(method.GetNameId()).data);
        if (method.IsStatic() == isStatic && name == binding.second) {
            signatures.emplace_back(ReadSignature(*abc, method));
        }
    });
    ASSERT_EQ(signatures.size(), 1U) << testing::PrintToString(signatures);
    EXPECT_EQ(signatures.front(), types);
}

TEST_F(DeclgenBytecodeTest, MixedPrimitiveAndObjectParametersRetainTheirOrderAcrossTheInteropBoundary)
{
    ASSERT_NO_FATAL_FAILURE(Write("Adapter.ats", R"(
        export class Packet {}
        export function convert(n: int, p: Packet, label: string, valid: boolean): Packet { return p; }
        export function notify(): void {}
    )"));
    const auto module = Output("Adapter.ats", "api");
    const Member convert {"LETSGLOBAL;", "convert"};
    const Member notify {"LETSGLOBAL;", "notify"};
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    EXPECT_NE(decl.find("convert(n: number, p: Packet, label: string, valid: boolean): Packet"), std::string::npos);
    EXPECT_NE(decl.find("notify(): void"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LPacket;"}, {convert, notify}}));
    ASSERT_NO_FATAL_FAILURE(
        ExpectMethodSignature(module, convert, {"LPacket;", "I", "LPacket;", "Lstd/core/String;", "Z"}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, notify, {"V"}));
}

TEST_F(DeclgenBytecodeTest, NumberParametersWithDifferentNativeWidthsKeepDistinctBytecodeTypes)
{
    ASSERT_NO_FATAL_FAILURE(Write("Numeric.ats", R"(
        export function widen(small: byte, medium: short, count: int, weight: float): double { return weight; }
    )"));
    const auto module = Output("Numeric.ats", "numeric");
    const Member widen {"LETSGLOBAL;", "widen"};
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto declaration = Read(module.declaration);
    EXPECT_NE(declaration.find("widen(small: number, medium: number, count: number, weight: number): number"),
              std::string::npos)
        << declaration;
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;"}, {widen}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, widen, {"D", "B", "S", "I", "F"}));
}

TEST_F(DeclgenBytecodeTest, MatchingFunctionNamesInTwoModulesKeepDistinctParameterAndReturnTypes)
{
    ASSERT_NO_FATAL_FAILURE(Write("Names.ats", "export function normalize(value: string): string { return value; }"));
    ASSERT_NO_FATAL_FAILURE(Write("Ids.ats", "export function normalize(value: int): int { return value; }"));
    const auto names = Output("Names.ats", "names");
    const auto ids = Output("Ids.ats", "ids");
    const Member byName {"LNames/ETSGLOBAL;", "normalize"};
    const Member byId {"LIds/ETSGLOBAL;", "normalize"};
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({ids, names}, true));
    EXPECT_NE(Read(names.declaration).find("normalize(value: string): string"), std::string::npos);
    EXPECT_NE(Read(ids.declaration).find("normalize(value: number): number"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(names, true, {{"LNames/ETSGLOBAL;"}, {byName}}));
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(ids, true, {{"LIds/ETSGLOBAL;"}, {byId}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(names, byName, {"Lstd/core/String;", "Lstd/core/String;"}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(ids, byId, {"I", "I"}));
}

TEST_F(DeclgenBytecodeTest, AliasOfImportedClassUsesOriginalModuleInTheBinarySignature)
{
    ASSERT_NO_FATAL_FAILURE(Write("Types.ats", "export class Payload {}"));
    ASSERT_NO_FATAL_FAILURE(Write("Remote.ats", R"(
        import { Payload as Message } from './Types';
        export function send(message: Message): Message { return message; }
    )"));
    const auto types = Output("Types.ats", "types");
    const auto remote = Output("Remote.ats", "remote");
    const Member send {"LRemote/ETSGLOBAL;", "send"};
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({types, remote}));
    const auto declaration = Read(remote.declaration);
    EXPECT_NE(declaration.find("Payload as Message"), std::string::npos);
    EXPECT_NE(declaration.find("send(message: Message): Message"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(remote, true, {{"LRemote/ETSGLOBAL;"}, {send}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(remote, send, {"LTypes/Payload;", "LTypes/Payload;"}));
}

TEST_F(DeclgenBytecodeTest, NoninteropRemovesBindingsButKeepsNativeClassAndMethod)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", R"(
        /** @noninterop */
        export class NativeOnly {}
        /** @noninterop */
        export function hidden(): int { return 1; }
        export function visible(): int { return hidden(); }
    )"));
    const auto module = Output("Api.ats", "api");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    EXPECT_EQ(decl.find("NativeOnly"), std::string::npos) << decl;
    EXPECT_EQ(decl.find("hidden()"), std::string::npos);
    EXPECT_NE(decl.find("visible(): number"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;"}, {{"LETSGLOBAL;", "visible"}}}));
    const auto abc = panda_file::File::Open(module.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    ASSERT_NO_FATAL_FAILURE(CheckLocalClass(*abc, "LNativeOnly;"));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LETSGLOBAL;", "hidden"}, {"I"}));
}

TEST_F(DeclgenBytecodeTest, InteropParameterAndReturnOverridesOnlyAffectTheirDeclaredFunction)
{
    ASSERT_NO_FATAL_FAILURE(Write("Bridge.ats", R"(
        /**
         * @interop param 1 string
         * @interop ret boolean
         */
        export function adapted(count: int, enabled: boolean): int { return count; }
        export function direct(count: int, enabled: boolean): int { return count; }
    )"));
    const auto bridge = Output("Bridge.ats", "bridge");
    const Member adapted {"LETSGLOBAL;", "adapted"};
    const Member direct {"LETSGLOBAL;", "direct"};
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({bridge}, true));
    const auto decl = Read(bridge.declaration);
    EXPECT_NE(decl.find("adapted(count: number, enabled: string): boolean"), std::string::npos) << decl;
    EXPECT_NE(decl.find("direct(count: number, enabled: boolean): number"), std::string::npos) << decl;
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(bridge, false, {{"LETSGLOBAL;"}, {adapted, direct}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(bridge, adapted, {"I", "I", "Z"}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(bridge, direct, {"I", "I", "Z"}));
}

TEST_F(DeclgenBytecodeTest, InteropBreakExtendsKeepsTheSuperclassInBytecode)
{
    ASSERT_NO_FATAL_FAILURE(Write("Api.ats", R"(
        export class Base { id(): int { return 1; } }
        /** @interop break-extends */
        export class View extends Base {}
        export class Full extends Base {}
    )"));
    const auto api = Output("Api.ats", "api");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({api}));
    const auto declaration = Read(api.declaration);
    EXPECT_NE(declaration.find("class View {"), std::string::npos) << declaration;
    EXPECT_NE(declaration.find("class Full extends Base"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(api, false, {{"LETSGLOBAL;", "LBase;", "LView;", "LFull;"}, {}}));
    const auto abc = panda_file::File::Open(api.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    for (const auto *descriptor : {"LView;", "LFull;"}) {
        SCOPED_TRACE(descriptor);
        const auto id = abc->GetClassId(reinterpret_cast<const uint8_t *>(descriptor));
        ASSERT_TRUE(id.IsValid());
        panda_file::ClassDataAccessor record(*abc, id);
        const auto base = record.GetSuperClassId();
        ASSERT_TRUE(base.IsValid());
        EXPECT_STREQ(reinterpret_cast<const char *>(abc->GetStringData(base).data), "LBase;");
    }
}

TEST_F(DeclgenBytecodeTest, ExportedClassSeparatesStaticAndInstanceMethodsInBothArtifacts)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export class Parser {
            static version(): int { return 1; }
            convert(s: string): string { return s; }
            protected check(n: int): boolean { return n > 0; }
            private seed(): int { return 1; }
        }
    )"));
    const auto module = Output("Library.ats", "library");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    EXPECT_NE(decl.find("public static version(): number;"), std::string::npos);
    EXPECT_NE(decl.find("public convert(s: string): string;"), std::string::npos);
    EXPECT_NE(decl.find("protected check(n: number): boolean;"), std::string::npos);
    EXPECT_NE(decl.find("private seed(): number;"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LParser;"}, {}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LParser;", "version"}, {"I"}));
    ASSERT_NO_FATAL_FAILURE(
        ExpectMethodSignature(module, {"LParser;", "convert"}, {"Lstd/core/String;", "Lstd/core/String;"}, false));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LParser;", "check"}, {"Z", "I"}, false));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LParser;", "seed"}, {"I"}, false));
}

TEST_F(DeclgenBytecodeTest, ReadonlyAndWritableFieldsExposeDifferentAccessorsOnTheSameRecord)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export class Settings {
            readonly name: string = 'demo';
            count: int = 0;
            get score(): int { return this.count; }
            set score(value: int) { this.count = value; }
        }
    )"));
    const auto module = Output("Library.ats", "library");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    const auto decl = Read(module.declaration);
    EXPECT_NE(decl.find("get name(): string;"), std::string::npos);
    EXPECT_EQ(decl.find("set name("), std::string::npos);
    EXPECT_NE(decl.find("get count(): number;"), std::string::npos);
    EXPECT_NE(decl.find("set count(value: number);"), std::string::npos);
    EXPECT_NE(decl.find("get score(): number;"), std::string::npos);
    EXPECT_NE(decl.find("set score(value: number);"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LSettings;"}, {}}));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LSettings;", "%%get-score"}, {"I"}, false));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LSettings;", "%%set-score"}, {"V", "I"}, false));

    const auto abc = panda_file::File::Open(module.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    const auto id = abc->GetClassId(reinterpret_cast<const uint8_t *>("LSettings;"));
    ASSERT_TRUE(id.IsValid());
    panda_file::ClassDataAccessor record(*abc, id);
    Names readonlyFields;
    Names writableFields;
    record.EnumerateFields([&abc, &readonlyFields, &writableFields](const panda_file::FieldDataAccessor &field) {
        const auto *name = reinterpret_cast<const char *>(abc->GetStringData(field.GetNameId()).data);
        if (field.IsReadonly()) {
            readonlyFields.emplace(name);
        } else {
            writableFields.emplace(name);
        }
    });
    EXPECT_EQ(readonlyFields.count("name"), 1U) << testing::PrintToString(readonlyFields);
    EXPECT_EQ(writableFields.count("count"), 1U);
}

TEST_F(DeclgenBytecodeTest, ConstructorSignatureMatchesItsBytecodeParametersWithoutAReceiverArgument)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export class Pair {
            x: int;
            label: string;
            constructor(x: int, label: string) { this.x = x; this.label = label; }
        }
    )"));
    const auto module = Output("Library.ats", "library");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}));
    EXPECT_NE(Read(module.declaration).find("constructor(x: number, label: string);"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LPair;"}, {}}));
    ASSERT_NO_FATAL_FAILURE(
        ExpectMethodSignature(module, {"LPair;", "<ctor>"}, {"V", "I", "Lstd/core/String;"}, false));
}

TEST_F(DeclgenBytecodeTest, InterfaceAndImplementorShareAMethodPrototypeButOnlyClassHasARuntimeBinding)
{
    ASSERT_NO_FATAL_FAILURE(Write("Library.ats", R"(
        export interface Codec { parse(s: string): int; }
        export class Concrete implements Codec { parse(s: string): int { return 1; } }
    )"));
    const auto module = Output("Library.ats", "library");
    ASSERT_NO_FATAL_FAILURE(GenerateBindings({module}, true));
    const auto decl = Read(module.declaration);
    EXPECT_NE(decl.find("interface Codec"), std::string::npos);
    EXPECT_NE(decl.find("class Concrete implements Codec"), std::string::npos);
    ASSERT_NO_FATAL_FAILURE(VerifyAgainstAbc(module, false, {{"LETSGLOBAL;", "LConcrete;"}, {}}));
    const auto abc = panda_file::File::Open(module.glue + ".abc");
    ASSERT_NE(abc, nullptr);
    const auto concrete = abc->GetClassId(reinterpret_cast<const uint8_t *>("LConcrete;"));
    ASSERT_TRUE(concrete.IsValid());
    panda_file::ClassDataAccessor record(*abc, concrete);
    ASSERT_EQ(record.GetIfacesNumber(), 1U);
    const auto interface = record.GetInterfaceId(0);
    EXPECT_STREQ(reinterpret_cast<const char *>(abc->GetStringData(interface).data), "LCodec;");
    panda_file::ClassDataAccessor contract(*abc, interface);
    EXPECT_TRUE(contract.IsInterface());
    const std::vector<std::string> signature {"I", "Lstd/core/String;"};
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LConcrete;", "parse"}, signature, false));
    ASSERT_NO_FATAL_FAILURE(ExpectMethodSignature(module, {"LCodec;", "parse"}, signature, false));
}

}  // namespace
}  // namespace ark::es2panda::test
