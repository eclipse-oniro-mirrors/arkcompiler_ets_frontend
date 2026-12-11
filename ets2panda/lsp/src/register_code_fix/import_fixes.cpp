/**
 * Copyright (c) 2025-2026 Huawei Device Co., Ltd.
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

#include <algorithm>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

#include "generated/code_fix_register.h"
#include "lsp/include/code_fix_provider.h"
#include "lsp/include/completions.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/register_code_fix/import_fixes.h"
#include "lsp/include/symbol_reference_index.h"
#include "public/es2panda_lib.h"
#include "services/import_utils.h"

namespace ark::es2panda::lsp {
using codefixes::ADD_LOCAL_VARIABLE;
using codefixes::ADD_LOCAL_VARIABLE_FOR_CLASS;
using codefixes::FIX_SPELLING_FOR_TYPE;

namespace {
constexpr int G_IMPORT_FIXES_CODE = 1005;
constexpr const char *G_IMPORT_FIXES_ID = "ImportFixes";

std::string GetUnresolvedIdentifierNameAtPosition(es2panda_Context *context, size_t position)
{
    auto *token = GetTouchingTokenRightMatch(context, position);
    if (token == nullptr || !token->IsIdentifier()) {
        return "";
    }

    return std::string(token->AsIdentifier()->Name());
}

std::string GetUnresolvedIdentifierName(es2panda_Context *context, TextSpan span)
{
    auto name = GetUnresolvedIdentifierNameAtPosition(context, span.start);
    if (!name.empty() || span.length == 0) {
        return name;
    }

    name = GetUnresolvedIdentifierNameAtPosition(context, span.start + span.length);
    if (!name.empty()) {
        return name;
    }

    return GetUnresolvedIdentifierNameAtPosition(context, span.start + span.length - 1);
}

struct ImportCodeActionBuildContext {
    const std::string &unresolvedName;
    public_lib::Context *ctx;
    TextChangesContext textChangesContext;
    size_t insertPos;
    std::string_view sourceCode;
};

bool TryBuildImportCodeActionForCollectInfo(const ExternalApiCollectInfo &info, const std::string &moduleName,
                                            ImportCodeActionBuildContext &buildContext, CodeFixAction *codeAction)
{
    auto *mergeImportDecl =
        FindMergeableImportDeclarationForModule(buildContext.ctx->parserProgram, moduleName, info.isDefault);
    auto changes = ChangeTracker::With(buildContext.textChangesContext, [&](ChangeTracker &tracker) {
        if (mergeImportDecl != nullptr) {
            auto mergedImportText =
                BuildImportDeclarationTextWithAddedSymbol(mergeImportDecl, buildContext.unresolvedName, info.isDefault);
            if (mergedImportText.empty()) {
                return;
            }
            tracker.ReplaceRangeWithText(buildContext.ctx->sourceFile,
                                         {mergeImportDecl->Start().index, mergeImportDecl->End().index},
                                         mergedImportText);
            return;
        }

        auto insertText = BuildImportInsertText(buildContext.sourceCode, buildContext.insertPos,
                                                buildContext.unresolvedName, moduleName, info.isDefault);
        tracker.InsertText(buildContext.ctx->sourceFile, buildContext.insertPos, insertText);
    });
    if (changes.empty()) {
        return false;
    }

    codeAction->fixName = G_IMPORT_FIXES_ID;
    codeAction->description = info.isDefault
                                  ? ("Add import " + buildContext.unresolvedName + " from '" + moduleName + "'")
                                  : ("Add import {" + buildContext.unresolvedName + "} from '" + moduleName + "'");
    // The declaration file path, not the import specifier: importDeclaration may carry the
    // importable module form ('dynamic@xxx'), while additionalMessage reports where the
    // symbol is declared.
    codeAction->additionalMessage = info.sourceFile;
    codeAction->changes = std::move(changes);
    return true;
}

std::vector<CodeFixAction> BuildImportCodeActionsForCollectedInfos(
    const std::vector<ExternalApiCollectInfo> &collectedInfos, ImportCodeActionBuildContext &buildContext)
{
    std::vector<CodeFixAction> actions;
    std::unordered_set<std::string> importKeys;
    importKeys.reserve(collectedInfos.size());

    for (const auto &info : collectedInfos) {
        auto moduleName = NormalizeImportModulePath(info.importDeclaration);
        if (moduleName.empty()) {
            continue;
        }

        std::string importKey = moduleName + (info.isDefault ? "#default" : "#named");
        if (!importKeys.insert(importKey).second) {
            continue;
        }

        CodeFixAction codeAction;
        if (!TryBuildImportCodeActionForCollectInfo(info, moduleName, buildContext, &codeAction)) {
            continue;
        }

        actions.push_back(std::move(codeAction));
    }

    return actions;
}
}  // namespace

ImportFixes::ImportFixes()
{
    auto unresolvedCodes = ADD_LOCAL_VARIABLE.GetSupportedCodeNumbers();
    auto unresolvedClassCodes = ADD_LOCAL_VARIABLE_FOR_CLASS.GetSupportedCodeNumbers();
    auto unresolvedTypeCodes = FIX_SPELLING_FOR_TYPE.GetSupportedCodeNumbers();

    std::vector<int> errorCodes {G_IMPORT_FIXES_CODE};
    errorCodes.insert(errorCodes.end(), unresolvedCodes.begin(), unresolvedCodes.end());
    errorCodes.insert(errorCodes.end(), unresolvedClassCodes.begin(), unresolvedClassCodes.end());
    errorCodes.insert(errorCodes.end(), unresolvedTypeCodes.begin(), unresolvedTypeCodes.end());
    std::sort(errorCodes.begin(), errorCodes.end());
    errorCodes.erase(std::unique(errorCodes.begin(), errorCodes.end()), errorCodes.end());

    SetErrorCodes(errorCodes);
    SetFixIds({G_IMPORT_FIXES_ID});
}

std::vector<CodeFixAction> ImportFixes::GetCodeActions(const CodeFixContext &context)
{
    if (context.context == nullptr) {
        return {};
    }

    auto unresolvedName = GetUnresolvedIdentifierName(context.context, context.span);
    if (unresolvedName.empty()) {
        return {};
    }

    auto *ctx = reinterpret_cast<public_lib::Context *>(context.context);
    if (ctx->parserProgram == nullptr || ctx->sourceFile == nullptr) {
        return {};
    }
    if (IsSymbolAlreadyImported(ctx->parserProgram, unresolvedName)) {
        return {};
    }

    const std::string_view sourceCode = ctx->parserProgram->SourceCode();
    size_t insertPos = GetImportInsertPosition(ctx->parserProgram);
    insertPos = AdjustInsertPositionForUseStaticDirective(insertPos, sourceCode);

    ImportCodeActionBuildContext buildContext {
        unresolvedName, ctx, {context.host, context.formatContext, context.preferences}, insertPos, sourceCode};
    auto actions = BuildImportCodeActionsForCollectedInfos(GetExternalApiCollectInfos(unresolvedName), buildContext);
    if (!actions.empty()) {
        return actions;
    }

    const ArkTsConfigLookupCache lookupCache(GetArkTsConfigOrNull(ctx));
    std::unordered_set<std::string> seenModules;
    auto addActionForModule = [&](const SymbolDefSearchResult &def, const std::string &moduleName) {
        if (moduleName.empty() || !seenModules.insert(moduleName).second) {
            return;
        }
        CodeFixAction codeAction;
        ExternalApiCollectInfo info {def.fileName, CompletionEntryKind::VARIABLE, unresolvedName, def.isDefaultExport,
                                     def.fileName};
        if (TryBuildImportCodeActionForCollectInfo(info, moduleName, buildContext, &codeAction)) {
            actions.push_back(std::move(codeAction));
        }
    };

    // The exact-name search replaces the prefix search: the unresolved name is known, and
    // the prefix scan iterated the whole export index with a lowercase transform per
    // entry only for the caller to filter back to the exact name.
    for (const auto &def : FindSymbolDefinitionsByName(unresolvedName, ctx->sourceFileName)) {
        // Keep both import forms: the entry/module alias form ('library', 'dynlib') and the
        // file-level form ('library/utils/Foo', 'dynlib/Utils'). The file-level form keeps
        // inner-file exports importable; the module alias is the form users expect when the
        // module entry exports the symbol.
        if (IsSymbolExportedByModuleEntry(def.fileName, unresolvedName, lookupCache)) {
            addActionForModule(def, lookupCache.ComputeModuleImportPath(def.fileName));
        }
        addActionForModule(def, lookupCache.ComputeRelativeImportPath(ctx->sourceFileName, def.fileName));
    }
    return actions;
}

CombinedCodeActions ImportFixes::GetAllCodeActions(const CodeFixAllContext &codeFixAll)
{
    CombinedCodeActions combinedCodeActions;
    if (codeFixAll.fixId == G_IMPORT_FIXES_ID) {
    }

    return combinedCodeActions;
}
// NOLINTNEXTLINE(fuchsia-statically-constructed-objects, cert-err58-cpp)
AutoCodeFixRegister<ImportFixes> g_importFixes(G_IMPORT_FIXES_ID);
}  // namespace ark::es2panda::lsp
