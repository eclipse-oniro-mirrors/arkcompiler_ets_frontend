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
 * API query-contract tests for the static frontend compiler (ets2panda,
 * build/bin/es2panda) public C API: query APIs return exact counts,
 * booleans and text for well-formed inputs.
 *
 * Test targets (public C API of es2panda_lib.h):
 *   - Es2pandaEnumToString / Es2pandaEnumFromString: every verifier
 *     invariant enum value maps to its exact CamelCase CLI name and back.
 *   - FirstDeclarationByNameFrom{Node,Program} /
 *     AllDeclarationsByNameFrom{Node,Program}: exact match counts, method
 *     keys are the only matched declarations, and no-match returns nullptr
 *     with length 0.
 *   - ProgramLocalNameIsExported: exact true/false per export statement
 *     kind (struct / function / enum / interface branches).
 *   - JsdocStringFromDeclaration / GetCommentsStringFromDeclaration /
 *     GetLicenseFromRootNode: exact raw comment text (delimiters included)
 *     and exact empty strings when no comment precedes the node.
 *   - GetAllErrorMessages / IsAnyError: exact empty message string for a
 *     clean program, error text carries the file name and diagnostic type,
 *     and repeated calls are stable.
 *
 * Complements null_safety_leak_test.cpp / null_safety_memory_test.cpp
 * (error-input defense) and api_value_contract_test.cpp (scalar outputs):
 * this file only asserts exact query results for well-formed inputs.
 *
 * Framework: gtest (reuses the AstVerifierTest fixture from
 * test/utils/ast_verifier_test.h; it binds build/bin/es2panda via
 * PandaExecutablePathGetter).
 *
 * Not registered in test/unit/public/CMakeLists.txt on purpose (same
 * pre-seeding approach as the null-safety suites): to compile and run
 * locally, add to that CMakeLists.txt:
 *   ets2panda_add_gtest(es2panda_api_query_contract_tests
 *       CPP_SOURCES api_query_contract_test.cpp
 *   )
 */

#include <gtest/gtest.h>

#include <string>

#include "ir/astNode.h"
#include "public/es2panda_lib.h"
#include "test/utils/ast_verifier_test.h"
#include "test/utils/panda_executable_path_getter.h"

namespace ark::es2panda::public_lib::test {

// ---------------------------------------------------------------------------
// Test fixture aliases: all reuse AstVerifierTest (bound to build/bin/es2panda)
// ---------------------------------------------------------------------------

using EnumTextContractTest = ::test::utils::AstVerifierTest;
using DeclarationQueryContractTest = ::test::utils::AstVerifierTest;
using ExportFactsContractTest = ::test::utils::AstVerifierTest;
using JsdocTextContractTest = ::test::utils::AstVerifierTest;
using DiagnosticMessageContractTest = ::test::utils::AstVerifierTest;

// ---------------------------------------------------------------------------
// Common helpers (file-local)
// ---------------------------------------------------------------------------

// Global impl singleton accessor; the fixture already called MemInitialize.
static es2panda_Impl const *Impl()
{
    return es2panda_GetImpl(ES2PANDA_LIB_VERSION);
}

// Fixture GetAst() returns ir::AstNode*; cast it before passing to the C API.
static es2panda_AstNode *CApi(ark::es2panda::ir::AstNode *node)
{
    return reinterpret_cast<es2panda_AstNode *>(node);
}

// Build a config with the es2panda executable as argv[0] (fixture-style).
static es2panda_Config *NewConfig()
{
    const auto &argv = ::test::utils::PandaExecutablePathGetter::Get();
    return Impl()->CreateConfig(static_cast<int>(argv.size()), argv.data());
}

// RAII guards with names distinct from the sibling suites so several of
// these files can be linked into one gtest target without collisions.
class QueryConfigGuard {
public:
    explicit QueryConfigGuard(es2panda_Config *config) : config_ {config} {}

    QueryConfigGuard(const QueryConfigGuard &) = delete;
    QueryConfigGuard &operator=(const QueryConfigGuard &) = delete;
    QueryConfigGuard(QueryConfigGuard &&) = delete;
    QueryConfigGuard &operator=(QueryConfigGuard &&) = delete;

    ~QueryConfigGuard()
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

class QueryContextGuard {
public:
    explicit QueryContextGuard(es2panda_Context *context) : context_ {context} {}

    QueryContextGuard(const QueryContextGuard &) = delete;
    QueryContextGuard &operator=(const QueryContextGuard &) = delete;
    QueryContextGuard(QueryContextGuard &&) = delete;
    QueryContextGuard &operator=(QueryContextGuard &&) = delete;

    ~QueryContextGuard()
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

// String contains helper.
static bool Contains(std::string const &haystack, std::string const &needle)
{
    return haystack.find(needle) != std::string::npos;
}

// Find the first node (pre-order) matching a type predicate; predicates are
// captureless lambdas converted to plain function pointers.
struct NodeSeekPayload {
    es2panda_Impl const *impl = nullptr;
    bool (*predicate)(es2panda_Impl const *, es2panda_AstNode *) = nullptr;
    es2panda_AstNode *found = nullptr;
};

static void NodeSeekCallback(es2panda_AstNode *node, void *arg)
{
    auto *payload = static_cast<NodeSeekPayload *>(arg);
    if (payload->found == nullptr && payload->predicate(payload->impl, node)) {
        payload->found = node;
    }
}

static es2panda_AstNode *FindNodeOfKind(es2panda_Impl const *impl, es2panda_AstNode *root,
                                        bool (*predicate)(es2panda_Impl const *, es2panda_AstNode *))
{
    NodeSeekPayload payload;
    payload.impl = impl;
    payload.predicate = predicate;
    impl->AstNodeForEach(root, NodeSeekCallback, &payload);
    return payload.found;
}

// ===========================================================================
// Part 1: Es2pandaEnum text contract - every invariant value maps to its
// exact CamelCase CLI name (ToString) and back (FromString). The
// null-safety suite proved round-trips for three values with a non-empty
// string; here the exact text is pinned for the full invariant list.
// ===========================================================================

TEST_F(EnumTextContractTest, EnumTextNodeHasParent)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E1 {}", "enum-text-1.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_NODE_HAS_PARENT);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "NodeHasParent");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "NodeHasParent"), Es2pandaEnum::ENUM_NODE_HAS_PARENT);
}

TEST_F(EnumTextContractTest, EnumTextNodeHasSourceRange)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E2 {}", "enum-text-2.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_NODE_HAS_SOURCE_RANGE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "NodeHasSourceRange");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "NodeHasSourceRange"),
              Es2pandaEnum::ENUM_NODE_HAS_SOURCE_RANGE);
}

TEST_F(EnumTextContractTest, EnumTextEveryChildHasValidParent)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E3 {}", "enum-text-3.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_EVERY_CHILD_HAS_VALID_PARENT);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "EveryChildHasValidParent");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "EveryChildHasValidParent"),
              Es2pandaEnum::ENUM_EVERY_CHILD_HAS_VALID_PARENT);
}

TEST_F(EnumTextContractTest, EnumTextEveryChildInParentRange)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E4 {}", "enum-text-4.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_EVERY_CHILD_IN_PARENT_RANGE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "EveryChildInParentRange");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "EveryChildInParentRange"),
              Es2pandaEnum::ENUM_EVERY_CHILD_IN_PARENT_RANGE);
}

TEST_F(EnumTextContractTest, EnumTextCheckStructDeclaration)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E5 {}", "enum-text-5.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_CHECK_STRUCT_DECLARATION);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "CheckStructDeclaration");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "CheckStructDeclaration"),
              Es2pandaEnum::ENUM_CHECK_STRUCT_DECLARATION);
}

TEST_F(EnumTextContractTest, EnumTextVariableHasScope)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E6 {}", "enum-text-6.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_VARIABLE_HAS_SCOPE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "VariableHasScope");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "VariableHasScope"), Es2pandaEnum::ENUM_VARIABLE_HAS_SCOPE);
}

TEST_F(EnumTextContractTest, EnumTextNodeHasType)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E7 {}", "enum-text-7.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_NODE_HAS_TYPE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "NodeHasType");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "NodeHasType"), Es2pandaEnum::ENUM_NODE_HAS_TYPE);
}

TEST_F(EnumTextContractTest, EnumTextNoPrimitiveTypes)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E8 {}", "enum-text-8.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_NO_PRIMITIVE_TYPES);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "NoPrimitiveTypes");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "NoPrimitiveTypes"), Es2pandaEnum::ENUM_NO_PRIMITIVE_TYPES);
}

TEST_F(EnumTextContractTest, EnumTextEnumHasCorrectType)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E9 {}", "enum-text-9.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_ENUM_HAS_CORRECT_TYPE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "EnumHasCorrectType");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "EnumHasCorrectType"),
              Es2pandaEnum::ENUM_ENUM_HAS_CORRECT_TYPE);
}

TEST_F(EnumTextContractTest, EnumTextIdentifierHasVariable)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E10 {}", "enum-text-10.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_IDENTIFIER_HAS_VARIABLE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "IdentifierHasVariable");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "IdentifierHasVariable"),
              Es2pandaEnum::ENUM_IDENTIFIER_HAS_VARIABLE);
}

TEST_F(EnumTextContractTest, EnumTextReferenceTypeAnnotationIsNull)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E11 {}", "enum-text-11.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_REFERENCE_TYPE_ANNOTATION_IS_NULL);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "ReferenceTypeAnnotationIsNull");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "ReferenceTypeAnnotationIsNull"),
              Es2pandaEnum::ENUM_REFERENCE_TYPE_ANNOTATION_IS_NULL);
}

TEST_F(EnumTextContractTest, EnumTextArithmeticOperationValid)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E12 {}", "enum-text-12.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_ARITHMETIC_OPERATION_VALID);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "ArithmeticOperationValid");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "ArithmeticOperationValid"),
              Es2pandaEnum::ENUM_ARITHMETIC_OPERATION_VALID);
}

TEST_F(EnumTextContractTest, EnumTextSequenceExpressionHasLastType)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E13 {}", "enum-text-13.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_SEQUENCE_EXPRESSION_HAS_LAST_TYPE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "SequenceExpressionHasLastType");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "SequenceExpressionHasLastType"),
              Es2pandaEnum::ENUM_SEQUENCE_EXPRESSION_HAS_LAST_TYPE);
}

TEST_F(EnumTextContractTest, EnumTextForLoopCorrectlyInitialized)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E14 {}", "enum-text-14.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_FOR_LOOP_CORRECTLY_INITIALIZED);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "ForLoopCorrectlyInitialized");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "ForLoopCorrectlyInitialized"),
              Es2pandaEnum::ENUM_FOR_LOOP_CORRECTLY_INITIALIZED);
}

TEST_F(EnumTextContractTest, EnumTextVariableHasEnclosingScope)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E15 {}", "enum-text-15.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_VARIABLE_HAS_ENCLOSING_SCOPE);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "VariableHasEnclosingScope");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "VariableHasEnclosingScope"),
              Es2pandaEnum::ENUM_VARIABLE_HAS_ENCLOSING_SCOPE);
}

TEST_F(EnumTextContractTest, EnumTextModifierAccessValid)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E16 {}", "enum-text-16.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_MODIFIER_ACCESS_VALID);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "ModifierAccessValid");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "ModifierAccessValid"),
              Es2pandaEnum::ENUM_MODIFIER_ACCESS_VALID);
}

TEST_F(EnumTextContractTest, EnumTextVariableNameIdentifierNameSame)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E17 {}", "enum-text-17.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_VARIABLE_NAME_IDENTIFIER_NAME_SAME);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "VariableNameIdentifierNameSame");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "VariableNameIdentifierNameSame"),
              Es2pandaEnum::ENUM_VARIABLE_NAME_IDENTIFIER_NAME_SAME);
}

TEST_F(EnumTextContractTest, EnumTextCheckAbstractMethod)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E18 {}", "enum-text-18.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_CHECK_ABSTRACT_METHOD);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "CheckAbstractMethod");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "CheckAbstractMethod"),
              Es2pandaEnum::ENUM_CHECK_ABSTRACT_METHOD);
}

TEST_F(EnumTextContractTest, EnumTextGetterSetterValidation)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E19 {}", "enum-text-19.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_GETTER_SETTER_VALIDATION);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "GetterSetterValidation");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "GetterSetterValidation"),
              Es2pandaEnum::ENUM_GETTER_SETTER_VALIDATION);
}

TEST_F(EnumTextContractTest, EnumTextCheckScopeDeclaration)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E20 {}", "enum-text-20.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_CHECK_SCOPE_DECLARATION);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "CheckScopeDeclaration");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "CheckScopeDeclaration"),
              Es2pandaEnum::ENUM_CHECK_SCOPE_DECLARATION);
}

TEST_F(EnumTextContractTest, EnumTextCheckConstProperties)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {Impl()->CreateContextFromString(config.Get(), "class E21 {}", "enum-text-21.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    auto *text = Impl()->Es2pandaEnumToString(guard.Get(), Es2pandaEnum::ENUM_CHECK_CONST_PROPERTIES);
    ASSERT_NE(text, nullptr);
    EXPECT_STREQ(text, "CheckConstProperties");
    EXPECT_EQ(Impl()->Es2pandaEnumFromString(guard.Get(), "CheckConstProperties"),
              Es2pandaEnum::ENUM_CHECK_CONST_PROPERTIES);
}

// ===========================================================================
// Part 2: declaration-by-name queries - exact counts and no-match results.
// Only MethodDefinition nodes with a matching Identifier key are matched;
// class, property and variable names never match.
// ===========================================================================

// Single method: All returns exactly one entry and First is that entry.
TEST_F(DeclarationQueryContractTest, AllDeclarationsSingleMethodExactCount)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class M { alpha(): void {} beta(): void {} gamma(): void {} }")
    {
        size_t len = 0;
        auto *all = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "alpha", &len);
        ASSERT_NE(all, nullptr);
        EXPECT_EQ(len, 1U);
        auto *first = GetImpl()->FirstDeclarationByNameFromNode(GetContext(), CApi(GetAst()), "alpha");
        ASSERT_NE(first, nullptr);
        EXPECT_EQ(first, all[0]);
    }
}

// Program-level queries find each of the three methods with count one.
TEST_F(DeclarationQueryContractTest, ProgramDeclarationQueriesExactCountPerName)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class M { alpha(): void {} beta(): void {} gamma(): void {} }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        for (auto const *name : {"alpha", "beta", "gamma"}) {
            size_t len = 42;
            auto *all = GetImpl()->AllDeclarationsByNameFromProgram(GetContext(), program, name, &len);
            ASSERT_NE(all, nullptr);
            EXPECT_EQ(len, 1U);
            auto *first = GetImpl()->FirstDeclarationByNameFromProgram(GetContext(), program, name);
            ASSERT_NE(first, nullptr);
            EXPECT_EQ(first, all[0]);
        }
    }
}

// Same method name in two classes: exactly two matches, from node and program.
TEST_F(DeclarationQueryContractTest, SameMethodNameInTwoClassesExactCount)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class P { run(): void {} }\nclass Q { run(): void {} }")
    {
        size_t len = 0;
        auto *all = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "run", &len);
        ASSERT_NE(all, nullptr);
        EXPECT_EQ(len, 2U);
        auto *first = GetImpl()->FirstDeclarationByNameFromNode(GetContext(), CApi(GetAst()), "run");
        ASSERT_NE(first, nullptr);
        EXPECT_TRUE(first == all[0] || first == all[1]);

        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        size_t programLen = 0;
        auto *programAll = GetImpl()->AllDeclarationsByNameFromProgram(GetContext(), program, "run", &programLen);
        ASSERT_NE(programAll, nullptr);
        EXPECT_EQ(programLen, 2U);
    }
}

// Unknown name from the node: First returns nullptr and All reports 0.
TEST_F(DeclarationQueryContractTest, NoMatchFromNodeReturnsNullAndZero)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class N {}")
    {
        size_t len = 42;
        auto *all = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "missing", &len);
        EXPECT_NE(all, nullptr);
        EXPECT_EQ(len, 0U);
        EXPECT_EQ(GetImpl()->FirstDeclarationByNameFromNode(GetContext(), CApi(GetAst()), "missing"), nullptr);
    }
}

// Unknown name from the program (no external sources): same no-match result.
TEST_F(DeclarationQueryContractTest, NoMatchFromProgramReturnsNullAndZero)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class N {}")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        size_t len = 42;
        auto *all = GetImpl()->AllDeclarationsByNameFromProgram(GetContext(), program, "missing", &len);
        EXPECT_NE(all, nullptr);
        EXPECT_EQ(len, 0U);
        EXPECT_EQ(GetImpl()->FirstDeclarationByNameFromProgram(GetContext(), program, "missing"), nullptr);
    }
}

// The class name is not a method key: no match even though the name exists.
TEST_F(DeclarationQueryContractTest, ClassNameIsNotAMethodMatch)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Named {}")
    {
        size_t len = 42;
        auto *all = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "Named", &len);
        EXPECT_NE(all, nullptr);
        EXPECT_EQ(len, 0U);
        EXPECT_EQ(GetImpl()->FirstDeclarationByNameFromNode(GetContext(), CApi(GetAst()), "Named"), nullptr);
    }
}

// A property key never matches: only method definitions are considered.
TEST_F(DeclarationQueryContractTest, PropertyNameIsNotAMethodMatch)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class R { label: string = \"x\" }")
    {
        size_t len = 42;
        auto *all = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "label", &len);
        EXPECT_NE(all, nullptr);
        EXPECT_EQ(len, 0U);
        EXPECT_EQ(GetImpl()->FirstDeclarationByNameFromNode(GetContext(), CApi(GetAst()), "label"), nullptr);
    }
}

// Mixed members: the method is found, the property next to it is not.
TEST_F(DeclarationQueryContractTest, MethodFoundAndPropertyIgnored)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class S { act(): void {} tag: int = 1 }")
    {
        size_t actLen = 42;
        auto *actAll = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "act", &actLen);
        ASSERT_NE(actAll, nullptr);
        EXPECT_EQ(actLen, 1U);
        size_t tagLen = 42;
        auto *tagAll = GetImpl()->AllDeclarationsByNameFromNode(GetContext(), CApi(GetAst()), "tag", &tagLen);
        EXPECT_NE(tagAll, nullptr);
        EXPECT_EQ(tagLen, 0U);
    }
}

// ===========================================================================
// Part 3: ProgramLocalNameIsExported - exact result per export kind.
// The class branch (true and false) is already covered by the null-safety
// suite; here the struct / function / enum / interface branches are pinned.
// ===========================================================================

TEST_F(ExportFactsContractTest, ExportedStructNameIsExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "export struct Pt { x: int }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_TRUE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "Pt"));
    }
}

TEST_F(ExportFactsContractTest, ExportedFunctionNameIsExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "export function compute(): int { return 1 }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_TRUE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "compute"));
    }
}

TEST_F(ExportFactsContractTest, ExportedEnumNameIsExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "export enum Hue { RED }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_TRUE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "Hue"));
    }
}

TEST_F(ExportFactsContractTest, ExportedInterfaceNameIsExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "export interface Shape { m(): void }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_TRUE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "Shape"));
    }
}

TEST_F(ExportFactsContractTest, NonExportedStructNameIsNotExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "struct Pt2 { x: int }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_FALSE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "Pt2"));
    }
}

TEST_F(ExportFactsContractTest, NonExportedFunctionNameIsNotExported)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "function helper(): int { return 1 }")
    {
        auto *program = GetImpl()->ContextProgram(GetContext());
        ASSERT_NE(program, nullptr);
        EXPECT_FALSE(GetImpl()->ProgramLocalNameIsExported(GetContext(), program, "helper"));
    }
}

// ===========================================================================
// Part 4: comment text contracts - exact raw text including delimiters,
// exact empty strings when nothing precedes the declaration.
// The plugin jsdoc suites only print these values; the exact strings are
// pinned here.
// ===========================================================================

// Jsdoc directly above a class: returned text includes both delimiters.
TEST_F(JsdocTextContractTest, JsdocStringForClassIsExactBlock)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "/** Storage box. */\nclass Box {}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *jsdoc = GetImpl()->JsdocStringFromDeclaration(GetContext(), node);
        ASSERT_NE(jsdoc, nullptr);
        EXPECT_STREQ(jsdoc, "/** Storage box. */");
    }
}

// Multi-line jsdoc: the returned text keeps the inner line breaks.
TEST_F(JsdocTextContractTest, JsdocStringMultiLineIsExactBlock)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "/**\n * Multi-line docs.\n */\nclass Multi {}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *jsdoc = GetImpl()->JsdocStringFromDeclaration(GetContext(), node);
        ASSERT_NE(jsdoc, nullptr);
        EXPECT_STREQ(jsdoc, "/**\n * Multi-line docs.\n */");
    }
}

// Jsdoc directly above an indented method: same exact-block contract.
TEST_F(JsdocTextContractTest, JsdocStringForMethodIsExactBlock)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Calc {\n    /** Adds one. */\n    inc(): int { return 1 }\n}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsMethodDefinition(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *jsdoc = GetImpl()->JsdocStringFromDeclaration(GetContext(), node);
        ASSERT_NE(jsdoc, nullptr);
        EXPECT_STREQ(jsdoc, "/** Adds one. */");
    }
}

// No jsdoc above the class: the result is the exact empty string.
TEST_F(JsdocTextContractTest, JsdocStringEmptyWithoutJsdoc)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class Plain {}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *jsdoc = GetImpl()->JsdocStringFromDeclaration(GetContext(), node);
        ASSERT_NE(jsdoc, nullptr);
        EXPECT_STREQ(jsdoc, "");
    }
}

// License header at the top of the file: returned text is the exact block.
TEST_F(JsdocTextContractTest, LicenseFromRootIsExactBlock)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "/*\n * Copyright (c) 2026 Example.\n */\nclass A {}")
    {
        auto *jsdoc = GetImpl()->GetLicenseFromRootNode(GetContext(), CApi(GetAst()));
        ASSERT_NE(jsdoc, nullptr);
        EXPECT_STREQ(jsdoc, "/*\n * Copyright (c) 2026 Example.\n */");
    }
}

// License wins over the jsdoc below it: the first block comment in the file
// is returned, not the jsdoc attached to the class.
TEST_F(JsdocTextContractTest, LicenseReturnsFirstBlockBeforeJsdoc)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "/*\n * SPDX short.\n */\n/** Doc. */\nclass B {}")
    {
        auto *license = GetImpl()->GetLicenseFromRootNode(GetContext(), CApi(GetAst()));
        ASSERT_NE(license, nullptr);
        EXPECT_STREQ(license, "/*\n * SPDX short.\n */");
    }
}

// Line comment directly above a class: exact comment text is returned.
TEST_F(JsdocTextContractTest, CommentsBeforeClassIsExactLineComment)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "// top-level note\nclass C {}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *comments = GetImpl()->GetCommentsStringFromDeclaration(GetContext(), node);
        ASSERT_NE(comments, nullptr);
        EXPECT_STREQ(comments, "// top-level note");
    }
}

// No comment before the class: the result is the exact empty string.
TEST_F(JsdocTextContractTest, CommentsEmptyWithoutComment)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class D {}")
    {
        auto *node = FindNodeOfKind(GetImpl(), CApi(GetAst()), [](es2panda_Impl const *impl, es2panda_AstNode *ast) {
            return impl->IsClassDeclaration(ast);
        });
        ASSERT_NE(node, nullptr);
        auto *comments = GetImpl()->GetCommentsStringFromDeclaration(GetContext(), node);
        ASSERT_NE(comments, nullptr);
        EXPECT_STREQ(comments, "");
    }
}

// ===========================================================================
// Part 5: diagnostic message contracts - exact empty string on a clean
// program, file name and diagnostic type in the syntax-error text, and
// stable output across repeated calls.
// ===========================================================================

// Clean program: no error at all, and the message list is exactly empty.
TEST_F(DiagnosticMessageContractTest, CleanContextAllErrorMessagesExactlyEmpty)
{
    CONTEXT(ES2PANDA_STATE_PARSED, "class A {}")
    {
        EXPECT_FALSE(GetImpl()->IsAnyError(GetContext()));
        auto *messages = GetImpl()->GetAllErrorMessages(GetContext());
        ASSERT_NE(messages, nullptr);
        EXPECT_STREQ(messages, "");
    }
}

// Syntax error: the message carries the source file base name, the 1-based
// line and the "Syntax error" diagnostic type label.
TEST_F(DiagnosticMessageContractTest, SyntaxErrorMessagesContainFileLineAndType)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {CreateParsedContext(config.Get(), "class SE { x: }", "syntax_err.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    EXPECT_TRUE(Impl()->IsAnyError(guard.Get()));
    auto *all = Impl()->GetAllErrorMessages(guard.Get());
    ASSERT_NE(all, nullptr);
    auto text = std::string(all);
    EXPECT_NE(text, "");
    EXPECT_TRUE(Contains(text, "[syntax_err.ats:1:"));
    EXPECT_TRUE(Contains(text, "Syntax error"));
}

// Repeated calls return the same message text: collecting the messages is
// non-destructive for the log storage.
TEST_F(DiagnosticMessageContractTest, AllErrorMessagesStableAcrossRepeatedCalls)
{
    QueryConfigGuard config {NewConfig()};
    ASSERT_NE(config.Get(), nullptr);
    QueryContextGuard guard {CreateParsedContext(config.Get(), "class SE { x: }", "syntax_err-repeat.ats")};
    ASSERT_NE(guard.Get(), nullptr);
    EXPECT_TRUE(Impl()->IsAnyError(guard.Get()));
    auto *first = Impl()->GetAllErrorMessages(guard.Get());
    ASSERT_NE(first, nullptr);
    EXPECT_NE(std::string(first), "");
    auto *second = Impl()->GetAllErrorMessages(guard.Get());
    ASSERT_NE(second, nullptr);
    EXPECT_STREQ(second, first);
}

}  // namespace ark::es2panda::public_lib::test
