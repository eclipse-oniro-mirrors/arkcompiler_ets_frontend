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

/*
 * API value-contract tests for the static frontend compiler (ets2panda,
 * build/bin/es2panda) public C API: valid input -> exact output.
 *
 * Test targets (public C API of es2panda_lib.h):
 *   - AstNodeName: every common node kind maps to its exact concrete C++
 *     class name (the generated dispatch chain only contains concrete node
 *     types, so each node hits exactly one predicate).
 *   - Literal values: literals produced by the parser keep their exact
 *     source text (NumberLiteralStrConst / StringLiteralStrConst) and value
 *     (BooleanLiteralValueConst).
 *   - Source positions: CreateSourcePosition round-trips index/line exactly;
 *     column follows the 1-based "offset from line start + 1" rule on a
 *     parsed program and the sentinel 1 on a fresh (NEW-state) context;
 *     AstNodeStartConst / AstNodeEndConst expose the exact index/line/col
 *     triple for nodes with a known offset in the source.
 *   - CreateSourceRange: positions survive a start/end round trip.
 *
 * Complements null_safety_leak_test.cpp / null_safety_memory_test.cpp
 * (error-input defense) and eheap_test.cpp (memory): this file only asserts
 * exact values for well-formed inputs.
 *
 * Framework: gtest (reuses the AstVerifierTest fixture from
 * test/utils/ast_verifier_test.h; it binds build/bin/es2panda via
 * PandaExecutablePathGetter).
 *
 * Not registered in test/unit/public/CMakeLists.txt on purpose (same
 * pre-seeding approach as the null-safety suites): to compile and run
 * locally, add to that CMakeLists.txt:
 *   ets2panda_add_gtest(es2panda_api_value_contract_tests
 *       CPP_SOURCES api_value_contract_test.cpp
 *   )
 */

#include <gtest/gtest.h>

#include "ir/astNode.h"
#include "public/es2panda_lib.h"
#include "test/utils/ast_verifier_test.h"
#include "test/utils/panda_executable_path_getter.h"

namespace ark::es2panda::public_lib::test {

// ---------------------------------------------------------------------------
// Test fixture aliases: all reuse AstVerifierTest (bound to build/bin/es2panda)
// ---------------------------------------------------------------------------

using AstNodeNameContractTest = ::test::utils::AstVerifierTest;
using LiteralValueContractTest = ::test::utils::AstVerifierTest;
using SourcePositionContractTest = ::test::utils::AstVerifierTest;

// ---------------------------------------------------------------------------
// Common helpers (file-local)
// ---------------------------------------------------------------------------

// Global impl singleton accessor; the fixture already called MemInitialize.
static es2panda_Impl const *Impl()
{
    return es2panda_GetImpl(ES2PANDA_LIB_VERSION);
}

// Fixture GetAst() returns ir::AstNode*; cast it before passing to the C API
// (same approach as AstNodeForEach in test/utils/ast_verifier_test.h).
static es2panda_AstNode *CApi(ark::es2panda::ir::AstNode *node)
{
    return reinterpret_cast<es2panda_AstNode *>(node);
}

// Build a config with the es2panda executable as argv[0] (fixture-style,
// same as the manual config usage in null_safety_leak_test.cpp).
static es2panda_Config *NewConfig()
{
    const auto &argv = ::test::utils::PandaExecutablePathGetter::Get();
    return Impl()->CreateConfig(static_cast<int>(argv.size()), argv.data());
}

// RAII: resources are destroyed in pairs even when ASSERT_* returns early.
// Distinct names (vs. the null-safety suites) so several of these files can
// be linked into one gtest target without class-name collisions.
class ValueConfigGuard {
public:
    explicit ValueConfigGuard(es2panda_Config *config) : config_ {config} {}

    ValueConfigGuard(const ValueConfigGuard &) = delete;
    ValueConfigGuard &operator=(const ValueConfigGuard &) = delete;
    ValueConfigGuard(ValueConfigGuard &&) = delete;
    ValueConfigGuard &operator=(ValueConfigGuard &&) = delete;

    ~ValueConfigGuard()
    {
        if (config_ != nullptr) {
            Impl()->DestroyConfig(config_);
        }
    }

    es2panda_Config *Get() const
    {
        return config_;
    }

private:
    es2panda_Config *config_;
};

class ValueContextGuard {
public:
    explicit ValueContextGuard(es2panda_Context *context) : context_ {context} {}

    ValueContextGuard(const ValueContextGuard &) = delete;
    ValueContextGuard &operator=(const ValueContextGuard &) = delete;
    ValueContextGuard(ValueContextGuard &&) = delete;
    ValueContextGuard &operator=(ValueContextGuard &&) = delete;

    ~ValueContextGuard()
    {
        if (context_ != nullptr) {
            Impl()->DestroyContext(context_);
        }
    }

    es2panda_Context *Get() const
    {
        return context_;
    }

private:
    es2panda_Context *context_;
};

// Create and parse a context (manual lifecycle, guards own the resources).
static es2panda_Context *CreateParsedContext(es2panda_Config *config, char const *source, char const *fileName)
{
    auto *context = Impl()->CreateContextFromString(config, source, fileName);
    if (context == nullptr) {
        return nullptr;
    }
    auto *result = Impl()->ProceedToState(context, ES2PANDA_STATE_PARSED);
    return result;
}

// Find the first node (pre-order) matching a type predicate. Predicates are
// captureless lambdas converted to plain function pointers, the same trick
// as CountNodesOfKind in null_safety_leak_test.cpp.
struct FirstOfKindPayload {
    es2panda_Impl const *impl = nullptr;
    bool (*predicate)(es2panda_Impl const *, es2panda_AstNode *) = nullptr;
    es2panda_AstNode *found = nullptr;
};

static void FirstOfKindCallback(es2panda_AstNode *node, void *arg)
{
    auto *payload = static_cast<FirstOfKindPayload *>(arg);
    if (payload->found == nullptr && payload->predicate(payload->impl, node)) {
        payload->found = node;
    }
}

static es2panda_AstNode *FindFirstOfKind(es2panda_Impl const *impl, es2panda_AstNode *root,
                                         bool (*predicate)(es2panda_Impl const *, es2panda_AstNode *))
{
    FirstOfKindPayload payload;
    payload.impl = impl;
    payload.predicate = predicate;
    impl->AstNodeForEach(root, FirstOfKindCallback, &payload);
    return payload.found;
}

// ===========================================================================
// Part 1: AstNodeName - exact concrete class name per node kind
// The dispatch chain is generated from concrete ir classes only, so every
// node matches exactly one predicate and the name is order-independent.
// ===========================================================================

TEST_F(AstNodeNameContractTest, AstNodeNameIdentifierIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Alpha {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsIdentifier(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "Identifier");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameClassDeclarationIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Box {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ClassDeclaration");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameClassDefinitionIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Box {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ClassDefinition");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameMethodDefinitionIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Box { size(): int { return 1 } }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsMethodDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "MethodDefinition");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameScriptFunctionIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Box { size(): int { return 1 } }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsScriptFunction(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ScriptFunction");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameFunctionDeclarationIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(): int { return 1 }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsFunctionDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "FunctionDeclaration");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameBlockStatementIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(): int { return 1 }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsBlockStatement(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "BlockStatement");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameReturnStatementIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(): int { return 1 }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsReturnStatement(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ReturnStatement");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameExpressionStatementIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(): void { compute() }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsExpressionStatement(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ExpressionStatement");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameIfStatementIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(x: boolean): int { if (x) { return 1 } else { return 2 } }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsIfStatement(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "IfStatement");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameVariableDeclarationIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let n: int = 5")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsVariableDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "VariableDeclaration");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameVariableDeclaratorIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let n: int = 5")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsVariableDeclarator(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "VariableDeclarator");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameNumberLiteralIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let n: int = 5")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsNumberLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "NumberLiteral");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameStringLiteralIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let s: string = \"hi\"")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsStringLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "StringLiteral");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameBooleanLiteralIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let b: boolean = true")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsBooleanLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "BooleanLiteral");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameClassPropertyIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class P { v: int = 7 }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassProperty(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ClassProperty");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameETSImportDeclarationIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "import { C } from \"mod\"")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsETSImportDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ETSImportDeclaration");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameETSParameterExpressionIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function g(p: int): int { return p }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsETSParameterExpression(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ETSParameterExpression");
    }
}

TEST_F(AstNodeNameContractTest, AstNodeNameETSTypeReferenceIsExact)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Color {}\nfunction paint(c: Color): void {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsETSTypeReference(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->AstNodeName(node), "ETSTypeReference");
    }
}

// Whole-AST probe payload: counts nodes and nodes whose AstNodeName is
// null or empty.
struct NameProbePayload {
    es2panda_Impl const *impl = nullptr;
    size_t nodeCount = 0;
    size_t badNameCount = 0;
};

static void NameProbeCallback(es2panda_AstNode *node, void *arg)
{
    auto *payload = static_cast<NameProbePayload *>(arg);
    payload->nodeCount++;
    auto *name = payload->impl->AstNodeName(node);
    if (name == nullptr || name[0] == '\0') {
        payload->badNameCount++;
    }
}

// Every node of a parsed class snippet has a non-empty concrete name.
TEST_F(AstNodeNameContractTest, EveryNodeOfClassSnippetHasNonEmptyName)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A { m(): int { return 1 } }\nlet x: int = 2")
    {
        NameProbePayload payload;
        payload.impl = GetImpl();
        GetImpl()->AstNodeForEach(CApi(GetAst()), NameProbeCallback, &payload);
        EXPECT_GE(payload.nodeCount, 6U);
        EXPECT_EQ(payload.badNameCount, 0U);
    }
}

// Every node of a parsed function snippet has a non-empty concrete name.
TEST_F(AstNodeNameContractTest, EveryNodeOfFunctionSnippetHasNonEmptyName)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function f(x: boolean): int { if (x) { return 1 } return 2 }")
    {
        NameProbePayload payload;
        payload.impl = GetImpl();
        GetImpl()->AstNodeForEach(CApi(GetAst()), NameProbeCallback, &payload);
        EXPECT_GE(payload.nodeCount, 6U);
        EXPECT_EQ(payload.badNameCount, 0U);
    }
}

// ===========================================================================
// Part 2: literal value contracts - parser output keeps exact source text
// (builder-created literals have an empty string and are covered by
// null_safety_leak_test.cpp; here only parsed literals are asserted)
// ===========================================================================

// Parsed int literal: StrConst is the exact source text of the literal.
TEST_F(LiteralValueContractTest, ParsedNumberLiteralStrConstMatchesSourceText)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let n: int = 5")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsNumberLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->NumberLiteralStrConst(GetContext(), node), "5");
    }
}

// Parsed multi-digit int literal keeps every digit of the source text.
TEST_F(LiteralValueContractTest, ParsedNumberLiteralStrConstTwoDigits)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let n: int = 42")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsNumberLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->NumberLiteralStrConst(GetContext(), node), "42");
    }
}

// Parsed double literal: StrConst keeps the exact text, including the
// decimal point as written in the source.
TEST_F(LiteralValueContractTest, ParsedNumberLiteralStrConstDouble)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let d: double = 0.5")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsNumberLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->NumberLiteralStrConst(GetContext(), node), "0.5");
    }
}

// Parsed class property initializer keeps the exact literal text.
TEST_F(LiteralValueContractTest, ParsedPropertyNumberLiteralStrConst)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class P { v: int = 7 }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsNumberLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->NumberLiteralStrConst(GetContext(), node), "7");
    }
}

// Parsed string literal: StrConst is the exact string content, without the
// surrounding quotes (the token src_ range excludes both quotes).
TEST_F(LiteralValueContractTest, ParsedStringLiteralStrConstWithoutQuotes)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let s: string = \"hi\"")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsStringLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_STREQ(GetImpl()->StringLiteralStrConst(GetContext(), node), "hi");
    }
}

// Parsed true literal: BooleanLiteralValueConst is exactly true.
TEST_F(LiteralValueContractTest, ParsedBooleanLiteralValueTrue)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let b: boolean = true")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsBooleanLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_TRUE(GetImpl()->BooleanLiteralValueConst(GetContext(), node));
    }
}

// Parsed false literal: BooleanLiteralValueConst is exactly false.
TEST_F(LiteralValueContractTest, ParsedBooleanLiteralValueFalse)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "let b: boolean = false")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsBooleanLiteral(ast);
        });
        ASSERT_NE(node, nullptr);
        EXPECT_FALSE(GetImpl()->BooleanLiteralValueConst(GetContext(), node));
    }
}

// ===========================================================================
// Part 3: source position value contracts
//   - SourcePositionIndex / SourcePositionLine return the stored raw
//     (0-based line) values exactly.
//   - SourcePositionCol: sentinel 1 when the owning program is absent
//     (NEW-state context); on a parsed program it is the 1-based column
//     (index - line start + 1).
// ===========================================================================

// Fresh (NEW-state) context: index and line round-trip exactly, and col is
// the sentinel value because no program is attached yet.
TEST_F(SourcePositionContractTest, CreateSourcePositionRoundTripOnFreshContext)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class A {}", "pos-fresh.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *position = Impl()->CreateSourcePosition(guard.Get(), 42, 7);
    ASSERT_NE(position, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), position), 42U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), position), 7U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), position), 1U);
}

// Zero position on a parsed single-line program: col is exactly 1.
TEST_F(SourcePositionContractTest, CreateSourcePositionZeroIndexOnParsedProgram)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {CreateParsedContext(config.Get(), "class A {}", "pos-zero.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *position = Impl()->CreateSourcePosition(guard.Get(), 0, 0);
    ASSERT_NE(position, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), position), 0U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), position), 0U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), position), 1U);
}

// Parsed single-line program: col = index + 1 (line start is 0).
TEST_F(SourcePositionContractTest, CreateSourcePositionColOnParsedSingleLine)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {CreateParsedContext(config.Get(), "class A {}", "pos-single.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *position = Impl()->CreateSourcePosition(guard.Get(), 5, 0);
    ASSERT_NE(position, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), position), 5U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), position), 0U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), position), 6U);
}

// Parsed multi-line program: col is counted from the line start, so the
// same index on the second line yields a smaller column.
TEST_F(SourcePositionContractTest, CreateSourcePositionColOnParsedMultiLine)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {CreateParsedContext(config.Get(), "class A {}\nclass B {}", "pos-multi.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    // Second line starts right after "class A {}\n" (11 characters).
    auto *position = Impl()->CreateSourcePosition(guard.Get(), 13, 1);
    ASSERT_NE(position, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), position), 13U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), position), 1U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), position), 3U);
}

// Class declaration starting at offset 0 of a single-line program.
TEST_F(SourcePositionContractTest, ClassDeclarationStartTripleSingleLine)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *start = GetImpl()->AstNodeStartConst(GetContext(), node);
        ASSERT_NE(start, nullptr);
        EXPECT_EQ(GetImpl()->SourcePositionIndex(GetContext(), start), 0U);
        EXPECT_EQ(GetImpl()->SourcePositionLine(GetContext(), start), 0U);
        EXPECT_EQ(GetImpl()->SourcePositionCol(GetContext(), start), 1U);
    }
}

// Method key "m" is the 11th character (index 10, 0-based) of the source.
TEST_F(SourcePositionContractTest, MethodDefinitionStartTripleSingleLine)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A { m(): int { return 1 } }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsMethodDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *start = GetImpl()->AstNodeStartConst(GetContext(), node);
        ASSERT_NE(start, nullptr);
        EXPECT_EQ(GetImpl()->SourcePositionIndex(GetContext(), start), 10U);
        EXPECT_EQ(GetImpl()->SourcePositionLine(GetContext(), start), 0U);
        EXPECT_EQ(GetImpl()->SourcePositionCol(GetContext(), start), 11U);
    }
}

// Indented method on the second line: index counts from the file start,
// line stays 0-based and col is counted from the line start. Line 1 starts
// at index 10 ("class A {\n" is 10 characters) and the four spaces occupy
// indices 10-13, so the method key "m" starts at index 14 with col 5.
TEST_F(SourcePositionContractTest, MethodDefinitionStartTripleMultiLine)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A {\n    m(): int { return 1 }\n}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsMethodDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *start = GetImpl()->AstNodeStartConst(GetContext(), node);
        ASSERT_NE(start, nullptr);
        EXPECT_EQ(GetImpl()->SourcePositionIndex(GetContext(), start), 14U);
        EXPECT_EQ(GetImpl()->SourcePositionLine(GetContext(), start), 1U);
        EXPECT_EQ(GetImpl()->SourcePositionCol(GetContext(), start), 5U);
    }
}

// One-character identifier "A" (index 6): start col 7, end col 8.
TEST_F(SourcePositionContractTest, IdentifierStartAndEndTriple)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A {}")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsIdentifier(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *start = GetImpl()->AstNodeStartConst(GetContext(), node);
        ASSERT_NE(start, nullptr);
        auto *end = GetImpl()->AstNodeEndConst(GetContext(), node);
        ASSERT_NE(end, nullptr);
        EXPECT_EQ(GetImpl()->SourcePositionIndex(GetContext(), start), 6U);
        EXPECT_EQ(GetImpl()->SourcePositionCol(GetContext(), start), 7U);
        EXPECT_EQ(GetImpl()->SourcePositionIndex(GetContext(), end), 7U);
        EXPECT_EQ(GetImpl()->SourcePositionLine(GetContext(), end), 0U);
        EXPECT_EQ(GetImpl()->SourcePositionCol(GetContext(), end), 8U);
    }
}

// A node always ends after it starts: end index and column are strictly
// greater than the start ones on a single-line source.
TEST_F(SourcePositionContractTest, MethodDefinitionEndAfterStartOrdering)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A { m(): int { return 1 } }")
    {
        auto *node = FindFirstOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsMethodDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *start = GetImpl()->AstNodeStartConst(GetContext(), node);
        ASSERT_NE(start, nullptr);
        auto *end = GetImpl()->AstNodeEndConst(GetContext(), node);
        ASSERT_NE(end, nullptr);
        EXPECT_GT(GetImpl()->SourcePositionIndex(GetContext(), end),
                  GetImpl()->SourcePositionIndex(GetContext(), start));
        EXPECT_GT(GetImpl()->SourcePositionCol(GetContext(), end), GetImpl()->SourcePositionCol(GetContext(), start));
    }
}

// ===========================================================================
// Part 4: CreateSourceRange - positions survive the range round trip
// ===========================================================================

// Fresh context: the range stores copies of both positions; index and line
// round-trip exactly and col keeps the sentinel value.
TEST_F(SourcePositionContractTest, CreateSourceRangeRoundTripOnFreshContext)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class A {}", "range-fresh.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *first = Impl()->CreateSourcePosition(guard.Get(), 3, 0);
    ASSERT_NE(first, nullptr);
    auto *second = Impl()->CreateSourcePosition(guard.Get(), 9, 2);
    ASSERT_NE(second, nullptr);
    auto *range = Impl()->CreateSourceRange(guard.Get(), first, second);
    ASSERT_NE(range, nullptr);
    auto *start = Impl()->SourceRangeStart(guard.Get(), range);
    ASSERT_NE(start, nullptr);
    auto *end = Impl()->SourceRangeEnd(guard.Get(), range);
    ASSERT_NE(end, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), start), 3U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), start), 0U);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), end), 9U);
    EXPECT_EQ(Impl()->SourcePositionLine(guard.Get(), end), 2U);
}

// Parsed single-line program: both range endpoints compute their column
// from the line index (index + 1 for a single-line source).
TEST_F(SourcePositionContractTest, CreateSourceRangeRoundTripOnParsedProgram)
{
    ValueConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    ValueContextGuard guard {CreateParsedContext(config.Get(), "class A {}", "range-parsed.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *first = Impl()->CreateSourcePosition(guard.Get(), 5, 0);
    ASSERT_NE(first, nullptr);
    auto *second = Impl()->CreateSourcePosition(guard.Get(), 8, 0);
    ASSERT_NE(second, nullptr);
    auto *range = Impl()->CreateSourceRange(guard.Get(), first, second);
    ASSERT_NE(range, nullptr);
    auto *start = Impl()->SourceRangeStart(guard.Get(), range);
    ASSERT_NE(start, nullptr);
    auto *end = Impl()->SourceRangeEnd(guard.Get(), range);
    ASSERT_NE(end, nullptr);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), start), 5U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), start), 6U);
    EXPECT_EQ(Impl()->SourcePositionIndex(guard.Get(), end), 8U);
    EXPECT_EQ(Impl()->SourcePositionCol(guard.Get(), end), 9U);
}

}  // namespace ark::es2panda::public_lib::test
