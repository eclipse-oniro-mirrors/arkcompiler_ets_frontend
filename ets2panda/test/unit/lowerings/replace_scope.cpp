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

#include <gtest/gtest.h>

#include "checker/ETSchecker.h"
#include "ir/astNode.h"
#include "ir/base/scriptFunction.h"
#include "ir/statements/blockStatement.h"
#include "varbinder/scope.h"

#include "lowering_test.h"

namespace ark::es2panda {

using ReplaceScopeTest = LoweringTest;

namespace {

constexpr char const *ASYNC_FUNCTION_TEXT = R"(
    async function foo(p: int): Promise<void> {
        { let x: int = p; }
    }
)";

struct AsyncFunctionParts {
    ir::ScriptFunction *function {};
    ir::BlockStatement *block {};
};

AsyncFunctionParts FindAsyncFunctionParts(ir::AstNode *root)
{
    AsyncFunctionParts parts {};
    root->IterateRecursively([&parts](ir::AstNode *node) {
        if (parts.function == nullptr && node->IsScriptFunction() && node->AsScriptFunction()->IsAsyncFunc()) {
            parts.function = node->AsScriptFunction();
        }
    });
    if (parts.function != nullptr) {
        for (auto *stmt : parts.function->Body()->AsBlockStatement()->Statements()) {
            if (stmt->IsBlockStatement()) {
                parts.block = stmt->AsBlockStatement();
                break;
            }
        }
    }
    return parts;
}

varbinder::FunctionScope *NewFunctionScopeUnder(checker::ETSChecker *checker, varbinder::Scope *parent)
{
    return checker->ProgramAllocator()->New<varbinder::FunctionScope>(checker->ProgramAllocator(), parent);
}

void CheckAsyncFunctionParts(const AsyncFunctionParts &parts)
{
    ASSERT_NE(parts.function, nullptr);
    ASSERT_NE(parts.block, nullptr);
    ASSERT_NE(parts.block->Scope(), nullptr);
}

}  // namespace

TEST_F(ReplaceScopeTest, ReparentsScopeUnderOldNode)
{
    CONTEXT(ES2PANDA_STATE_CHECKED, ASYNC_FUNCTION_TEXT)
    {
        const auto parts = FindAsyncFunctionParts(GetAst());
        CheckAsyncFunctionParts(parts);
        auto *blockScope = parts.block->Scope();
        ASSERT_EQ(blockScope->Parent(), parts.function->Scope());

        auto *newScope = NewFunctionScopeUnder(GetChecker(), parts.function->Scope());
        GetChecker()->ReplaceScope(parts.function->Body(), parts.function, newScope);

        EXPECT_EQ(blockScope->Parent(), newScope);
    }
}

TEST_F(ReplaceScopeTest, AdoptsScopeWithoutParent)
{
    CONTEXT(ES2PANDA_STATE_CHECKED, ASYNC_FUNCTION_TEXT)
    {
        const auto parts = FindAsyncFunctionParts(GetAst());
        CheckAsyncFunctionParts(parts);
        auto *blockScope = parts.block->Scope();
        blockScope->SetParent(nullptr);

        auto *newScope = NewFunctionScopeUnder(GetChecker(), parts.function->Scope());
        GetChecker()->ReplaceScope(parts.function->Body(), parts.function, newScope);

        EXPECT_EQ(blockScope->Parent(), newScope);
    }
}

TEST_F(ReplaceScopeTest, KeepsScopeWhenChainDoesNotLeadToOldNode)
{
    CONTEXT(ES2PANDA_STATE_CHECKED, ASYNC_FUNCTION_TEXT)
    {
        const auto parts = FindAsyncFunctionParts(GetAst());
        CheckAsyncFunctionParts(parts);
        auto *blockScope = parts.block->Scope();
        auto *globalScope = GetAst()->Scope();
        ASSERT_EQ(globalScope->Parent(), nullptr);
        blockScope->SetParent(globalScope);

        auto *newScope = NewFunctionScopeUnder(GetChecker(), parts.function->Scope());
        GetChecker()->ReplaceScope(parts.function->Body(), parts.function, newScope);

        EXPECT_EQ(globalScope->Parent(), nullptr);
        EXPECT_EQ(blockScope->Parent(), globalScope);
    }
}

TEST_F(ReplaceScopeTest, KeepsScopeWhenItIsAncestorOfNewScope)
{
    CONTEXT(ES2PANDA_STATE_CHECKED, ASYNC_FUNCTION_TEXT)
    {
        const auto parts = FindAsyncFunctionParts(GetAst());
        CheckAsyncFunctionParts(parts);
        auto *globalScope = GetAst()->Scope();
        ASSERT_EQ(globalScope->Parent(), nullptr);
        parts.block->SetScope(globalScope);

        auto *newScope = NewFunctionScopeUnder(GetChecker(), globalScope);
        GetChecker()->ReplaceScope(parts.function->Body(), parts.function, newScope);

        EXPECT_EQ(globalScope->Parent(), nullptr);
    }
}

TEST_F(ReplaceScopeTest, AsyncMethodLoweringKeepsRootScopeWhenChainDoesNotLeadToAsyncFunction)
{
    CONTEXT(ES2PANDA_STATE_CHECKED, ASYNC_FUNCTION_TEXT)
    {
        const auto parts = FindAsyncFunctionParts(GetAst());
        CheckAsyncFunctionParts(parts);
        auto *globalScope = GetAst()->Scope();
        ASSERT_EQ(globalScope->Parent(), nullptr);
        parts.block->Scope()->SetParent(globalScope);

        GetImpl()->ProceedToState(GetContext(), ES2PANDA_STATE_LOWERED);
        ASSERT_EQ(GetImpl()->ContextState(GetContext()), ES2PANDA_STATE_LOWERED) << ContextErrorMessage();

        EXPECT_EQ(globalScope->Parent(), nullptr);
    }
}

}  // namespace ark::es2panda
