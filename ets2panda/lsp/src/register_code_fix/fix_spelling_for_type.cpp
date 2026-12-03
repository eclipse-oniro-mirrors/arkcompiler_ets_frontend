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

#include "lsp/include/register_code_fix/fix_spelling_for_type.h"

#include <string>
#include <unordered_set>
#include <vector>

#include "checker/ETSchecker.h"
#include "compiler/lowering/util.h"
#include "generated/code_fix_register.h"
#include "ir/base/classDefinition.h"
#include "ir/ets/etsImportDeclaration.h"
#include "ir/ets/etsNewClassInstanceExpression.h"
#include "ir/ets/etsStructDeclaration.h"
#include "ir/expressions/identifier.h"
#include "ir/expressions/newExpression.h"
#include "ir/module/importDefaultSpecifier.h"
#include "ir/module/importNamespaceSpecifier.h"
#include "ir/module/importSpecifier.h"
#include "ir/statements/classDeclaration.h"
#include "ir/ts/tsEnumDeclaration.h"
#include "ir/ts/tsInterfaceDeclaration.h"
#include "ir/ts/tsModuleDeclaration.h"
#include "ir/ts/tsTypeAliasDeclaration.h"
#include "ir/ts/tsTypeParameter.h"
#include "lsp/include/code_fix_provider.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/symbol_reference_index.h"
#include "public/public.h"

namespace ark::es2panda::lsp {

using codefixes::FIX_SPELLING_FOR_TYPE;

namespace {

bool IsNewExpressionCallee(const ir::AstNode *token)
{
    auto *node = token;
    while (node != nullptr) {
        auto *parent = node->Parent();
        if (parent == nullptr) {
            return false;
        }
        if (parent->IsNewExpression()) {
            return parent->AsNewExpression()->Callee() == node;
        }
        if (parent->IsETSNewClassInstanceExpression()) {
            return parent->AsETSNewClassInstanceExpression()->GetTypeRef() == node;
        }
        node = parent;
    }
    return false;
}

void AddCandidateName(const ir::Identifier *ident, std::unordered_set<std::string> &seen,
                      std::vector<std::string> &candidates)
{
    if (ident == nullptr) {
        return;
    }
    std::string name(ident->Name().Utf8());
    if (!name.empty() && seen.insert(name).second) {
        candidates.push_back(std::move(name));
    }
}

const ir::AstNode *ResolveImportedDeclaration(const public_lib::Context *ctx, const ir::Identifier *local)
{
    checker::ExportClosureResolver *resolver = nullptr;
    if (ctx != nullptr && ctx->GetChecker() != nullptr && ctx->GetChecker()->IsETSChecker()) {
        resolver = ctx->GetChecker()->AsETSChecker()->GetNavigationExportClosureResolver();
    }
    return compiler::DeclarationFromIdentifier(local, resolver);
}

bool IsImportedTypeLikeBinding(const public_lib::Context *ctx, const ir::Identifier *local, bool isNewExpressionCallee)
{
    if (local == nullptr) {
        return false;
    }
    const auto *decl = ResolveImportedDeclaration(ctx, local);
    // Keep unresolved/namespace import bindings as fallback candidates; resolved bindings are
    // checked against the target declaration node so imported values/functions stay excluded
    // and imported interfaces/type aliases/enums are filtered out in `new` expressions.
    if (decl == nullptr || decl->IsImportSpecifier() || decl->IsImportDefaultSpecifier() ||
        decl->IsImportNamespaceSpecifier()) {
        return true;
    }
    if (decl->IsIdentifier() && decl->Parent() != nullptr) {
        decl = decl->Parent();
    }
    if (decl->IsClassDeclaration()) {
        decl = decl->AsClassDeclaration()->Definition();
    }
    if (decl == nullptr) {
        return false;
    }
    if (decl->IsClassDefinition()) {
        return !isNewExpressionCallee || !decl->AsClassDefinition()->IsEnumTransformed();
    }
    if (decl->IsETSStructDeclaration() || decl->IsETSModule() || decl->IsTSModuleDeclaration()) {
        return true;
    }
    if (decl->IsTSInterfaceDeclaration() || decl->IsTSTypeAliasDeclaration() || decl->IsTSEnumDeclaration()) {
        return !isNewExpressionCallee;
    }
    return false;
}

void CollectImportedTypeCandidates(const public_lib::Context *ctx, const ir::ETSImportDeclaration *importDecl,
                                   bool isNewExpressionCallee, std::unordered_set<std::string> &seen,
                                   std::vector<std::string> &candidates)
{
    for (const auto *spec : importDecl->Specifiers()) {
        if (spec == nullptr) {
            continue;
        }
        const ir::Identifier *local = nullptr;
        if (spec->IsImportSpecifier()) {
            local = spec->AsImportSpecifier()->Local();
        } else if (spec->IsImportDefaultSpecifier()) {
            local = spec->AsImportDefaultSpecifier()->Local();
        } else if (spec->IsImportNamespaceSpecifier()) {
            local = spec->AsImportNamespaceSpecifier()->Local();
        }
        if (IsImportedTypeLikeBinding(ctx, local, isNewExpressionCallee)) {
            AddCandidateName(local, seen, candidates);
        }
    }
}

void CollectNodeTypeCandidate(const public_lib::Context *ctx, const ir::AstNode *node, bool isNewExpressionCallee,
                              std::unordered_set<std::string> &seen, std::vector<std::string> &candidates)
{
    if (node->IsClassDefinition()) {
        const auto *classDef = node->AsClassDefinition();
        if (!classDef->IsGlobal() && !classDef->IsAnonymous() &&
            (!isNewExpressionCallee || !classDef->IsEnumTransformed())) {
            AddCandidateName(classDef->Ident(), seen, candidates);
        }
        return;
    }
    if (node->IsETSStructDeclaration()) {
        const auto *def = node->AsETSStructDeclaration()->Definition();
        AddCandidateName(def != nullptr ? def->Ident() : nullptr, seen, candidates);
        return;
    }
    if (node->IsTSModuleDeclaration()) {
        const auto *name = node->AsTSModuleDeclaration()->Name();
        AddCandidateName(name != nullptr && name->IsIdentifier() ? name->AsIdentifier() : nullptr, seen, candidates);
        return;
    }
    if (node->IsETSImportDeclaration()) {
        CollectImportedTypeCandidates(ctx, node->AsETSImportDeclaration(), isNewExpressionCallee, seen, candidates);
        return;
    }
    if (isNewExpressionCallee) {
        return;
    }
    if (node->IsTSInterfaceDeclaration()) {
        AddCandidateName(node->AsTSInterfaceDeclaration()->Id(), seen, candidates);
    } else if (node->IsTSTypeAliasDeclaration()) {
        AddCandidateName(node->AsTSTypeAliasDeclaration()->Id(), seen, candidates);
    } else if (node->IsTSEnumDeclaration()) {
        AddCandidateName(node->AsTSEnumDeclaration()->Key(), seen, candidates);
    } else if (node->IsTSTypeParameter()) {
        AddCandidateName(node->AsTSTypeParameter()->Name(), seen, candidates);
    }
}

std::vector<std::string> CollectTypeCandidateNames(const public_lib::Context *ctx, bool isNewExpressionCallee)
{
    std::vector<std::string> candidates;
    if (ctx == nullptr || ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return candidates;
    }
    std::unordered_set<std::string> seen;
    auto *ast = reinterpret_cast<ir::AstNode *>(ctx->parserProgram->Ast());
    ast->IterateRecursively([ctx, isNewExpressionCallee, &seen, &candidates](ir::AstNode *child) {
        if (child != nullptr) {
            CollectNodeTypeCandidate(ctx, child, isNewExpressionCallee, seen, candidates);
        }
    });
    return candidates;
}

std::string FindTypeSpellingCandidate(const public_lib::Context *ctx, const ir::Identifier *token)
{
    if (ctx == nullptr || token == nullptr) {
        return "";
    }
    const bool isNewExpressionCallee = IsNewExpressionCallee(token);
    const auto candidates = CollectTypeCandidateNames(ctx, isNewExpressionCallee);
    if (candidates.empty()) {
        return "";
    }
    return GetSpellingSuggestion(std::string(token->Name().Utf8()), candidates);
}

}  // namespace

FixSpellingForType::FixSpellingForType()
{
    auto errorCodes = FIX_SPELLING_FOR_TYPE.GetSupportedCodeNumbers();
    SetErrorCodes({errorCodes.begin(), errorCodes.end()});
    SetFixIds({FIX_SPELLING_FOR_TYPE.GetFixId().data()});
}

void FixSpellingForType::MakeChangeForFixSpellingForType(ChangeTracker &changeTracker, es2panda_Context *context,
                                                         size_t pos, const std::string &target)
{
    auto *token = GetTouchingTokenRightMatch(context, pos);
    if (token == nullptr || !token->IsIdentifier()) {
        return;
    }

    auto ctx = reinterpret_cast<ark::es2panda::public_lib::Context *>(context);
    TextRange range = {token->Start().index, token->End().index};
    changeTracker.ReplaceRangeWithText(ctx->sourceFile, range, target);
}

std::vector<FileTextChanges> FixSpellingForType::GetCodeActionsToFixSpellingForType(const CodeFixContext &context,
                                                                                    const std::string &target)
{
    TextChangesContext textChangesContext = {context.host, context.formatContext, context.preferences};
    return ChangeTracker::With(textChangesContext, [&](ChangeTracker &tracker) {
        MakeChangeForFixSpellingForType(tracker, context.context, context.span.start, target);
    });
}

std::vector<CodeFixAction> FixSpellingForType::GetCodeActions(const CodeFixContext &context)
{
    std::vector<CodeFixAction> returnedActions;

    auto *token = GetTouchingTokenRightMatch(context.context, context.span.start);
    if (token == nullptr || !token->IsIdentifier()) {
        return returnedActions;
    }
    auto *ctx = reinterpret_cast<ark::es2panda::public_lib::Context *>(context.context);
    const auto candidate = FindTypeSpellingCandidate(ctx, token->AsIdentifier());
    if (candidate.empty()) {
        return returnedActions;
    }

    auto changes = GetCodeActionsToFixSpellingForType(context, candidate);
    if (changes.empty()) {
        return returnedActions;
    }

    CodeFixAction action;
    action.fixName = FIX_SPELLING_FOR_TYPE.GetFixId().data();
    action.fixId = FIX_SPELLING_FOR_TYPE.GetFixId().data();
    action.fixAllDescription = "Fix all type spelling errors";
    action.description = "Did you mean '" + candidate + "'?";
    action.changes = changes;
    returnedActions.push_back(action);

    return returnedActions;
}

CombinedCodeActions FixSpellingForType::GetAllCodeActions(const CodeFixAllContext &codeFixAllCtx)
{
    auto *ctx = reinterpret_cast<ark::es2panda::public_lib::Context *>(codeFixAllCtx.context);
    CodeFixProvider provider;
    const auto changes = provider.CodeFixAll(
        codeFixAllCtx, GetErrorCodes(),
        [this, ctx, contextPtr = codeFixAllCtx.context](ChangeTracker &tracker, const DiagnosticWithLocation &diag) {
            auto *token = GetTouchingTokenRightMatch(contextPtr, diag.GetStart());
            if (token == nullptr || !token->IsIdentifier()) {
                return;
            }
            const auto candidate = FindTypeSpellingCandidate(ctx, token->AsIdentifier());
            if (!candidate.empty()) {
                MakeChangeForFixSpellingForType(tracker, contextPtr, diag.GetStart(), candidate);
            }
        });

    CombinedCodeActions combinedCodeActions;
    combinedCodeActions.changes = changes.changes;
    combinedCodeActions.commands = changes.commands;
    return combinedCodeActions;
}

// NOLINTNEXTLINE(fuchsia-statically-constructed-objects, cert-err58-cpp)
AutoCodeFixRegister<FixSpellingForType> g_fixSpellingForType(FIX_SPELLING_FOR_TYPE.GetFixId().data());

}  // namespace ark::es2panda::lsp
