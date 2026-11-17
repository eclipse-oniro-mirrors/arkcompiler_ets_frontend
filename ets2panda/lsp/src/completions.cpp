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

#include "completions.h"
#include "checker/ETSchecker.h"
#include "checker/exportClosureResolver.h"
#include "checker/types/ets/etsObjectType.h"
#include "internal_api.h"
#include "quick_info.h"
#include "services/import_utils.h"
#include "symbol_reference_index.h"
#include "compiler/lowering/util.h"
#include "ir/astNode.h"
#include "ir/ets/etsUnionType.h"
#include "public/public.h"
#include <algorithm>
#include <iterator>
#include <regex>
#include <cstddef>
#include <optional>
#include <string>
#include <unordered_set>
#include "generated/tokenType.h"
#include <cstdio>
#include "public/es2panda_lib.h"
#include "lexer/token/letters.h"
#include "ir/base/classProperty.h"
#include "ir/base/methodDefinition.h"
#include "ir/base/scriptFunction.h"
#include "ir/ts/tsModuleDeclaration.h"
#include "ir/ts/tsModuleBlock.h"
#include "ir/ts/tsInterfaceDeclaration.h"
#include "ir/statements/classDeclaration.h"
#include "ir/statements/functionDeclaration.h"
#include "ir/statements/variableDeclaration.h"
#include "ir/statements/variableDeclarator.h"
#include "ir/ets/etsParameterExpression.h"
#include <sstream>
namespace ark::es2panda::lsp {

static std::vector<CompletionEntry> GetCompletionsForDeclaration(ir::AstNode *decl, const std::string &triggerWord,
                                                                 bool isStatic = false,
                                                                 const ir::ClassDefinition *accessClass = nullptr);
static std::vector<CompletionEntry> GetPropertyCompletionsImpl(ir::AstNode *preNode, const std::string &triggerWord,
                                                               std::optional<bool> staticContextOverride,
                                                               checker::ExportClosureResolver *resolver = nullptr);
static std::string NormalizeCompletionMatchPrefix(const std::string &prefix);

static std::unordered_map<std::string, std::vector<ExternalApiCollectInfo>> g_externalApiCollects {};

// The source file of the program currently being walked by the API collection; entries
// collected from it carry it as the origin of their nodes.
static std::string g_currentCollectSourceFile;

inline fs::path NormalizePath(const fs::path &p)
{
#if defined(__cpp_lib_filesystem)
    return p.lexically_normal();
#else
    try {
        return fs::canonical(p);
    } catch (...) {
        return fs::absolute(p);
    }
#endif
}

inline bool IsDirectory(const fs::directory_entry &e)
{
#if defined(__cpp_lib_filesystem)
    return e.is_directory();
#else
    return fs::is_directory(e.path());
#endif
}

inline bool IsRegularFile(const fs::directory_entry &e)
{
#if defined(__cpp_lib_filesystem)
    return e.is_regular_file();
#else
    return fs::is_regular_file(e.path());
#endif
}

// Import path completions list the ArkTS source files of a module: both the
// current '.ats' static sources and the legacy '.ets' ones.
inline bool IsImportableSourceFile(const fs::directory_entry &e)
{
    const auto extension = e.path().extension();
    return extension == ".ets" || extension == ".ats";
}

std::string ToLowerCase(const std::string &str)
{
    std::string lowerStr = str;
    std::transform(lowerStr.begin(), lowerStr.end(), lowerStr.begin(), [](unsigned char c) { return std::tolower(c); });
    return lowerStr;
}

static bool ContainsIgnoreCase(const std::string &text, const std::string &pattern)
{
    return ToLowerCase(text).find(ToLowerCase(pattern)) != std::string::npos;
}

static bool StartsWithIgnoreCase(const std::string &text, const std::string &prefix)
{
    return ToLowerCase(text).rfind(ToLowerCase(prefix), 0) == 0;
}

static void AddCollectApiEntry(const std::string &name, const std::string &path, CompletionEntryKind kind,
                               const std::string &insertText = "", const bool isDefault = false)
{
    if (name.empty() || path.empty()) {
        return;
    }

    auto resolvedInsertText = insertText.empty() ? name : insertText;
    auto &entries = g_externalApiCollects[name];
    for (auto &entry : entries) {
        if (entry.importDeclaration != path) {
            continue;
        }
        // The same symbol of the same module keeps a single importable form: 'export default'
        // and the local-export binding of the referenced declaration can both record it, and
        // the default-export record wins so one module never yields both import forms.
        if (entry.isDefault || !isDefault) {
            return;
        }
        entry.isDefault = true;
        return;
    }
    entries.push_back({path, kind, resolvedInsertText, isDefault, g_currentCollectSourceFile});
}

static bool AddCollectApiEntryByDecl(const std::string &name, const std::string &path, const ir::AstNode *decl,
                                     const bool isDefault = false)
{
    if (decl == nullptr) {
        return false;
    }

    if (decl->IsClassDeclaration()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::CLASS, "", isDefault);
        return true;
    } else if (decl->IsClassDefinition() && decl->AsClassDefinition()->IsNamespaceTransformed()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::MODULE, "", isDefault);
        return true;
    } else if (decl->IsClassDefinition() && decl->AsClassDefinition()->IsEnumTransformed()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::ENUM, "", isDefault);
        return true;
    } else if (decl->IsETSStructDeclaration()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::STRUCT, "", isDefault);
        return true;
    } else if (decl->IsAnnotationDeclaration()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::ANNOTATION, "", isDefault);
        return true;
    } else if (decl->IsTSTypeAliasDeclaration()) {
        // Map type alias to INTERFACE (8) to comply with LSP 3.17 CompletionItemKind spec.
        AddCollectApiEntry(name, path, CompletionEntryKind::INTERFACE, "", isDefault);
        return true;
    } else if (decl->IsTSInterfaceDeclaration()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::INTERFACE, "", isDefault);
        return true;
    } else if (decl->IsFunctionDeclaration() || decl->IsMethodDefinition()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::FUNCTION, name + "()", isDefault);
        return true;
    } else if (decl->IsVariableDeclaration()) {
        auto kind = decl->AsVariableDeclaration()->Kind() == ir::VariableDeclaration::VariableDeclarationKind::CONST
                        ? CompletionEntryKind::CONSTANT
                        : CompletionEntryKind::VARIABLE;
        AddCollectApiEntry(name, path, kind, "", isDefault);
        return true;
    } else if (decl->IsClassProperty()) {
        auto kind = decl->AsClassProperty()->IsConst() ? CompletionEntryKind::CONSTANT : CompletionEntryKind::VARIABLE;
        AddCollectApiEntry(name, path, kind, "", isDefault);
        return true;
    } else if (decl->IsTSModuleDeclaration()) {
        AddCollectApiEntry(name, path, CompletionEntryKind::MODULE, "", isDefault);
        return true;
    }
    return false;
}

static void CollectExportFromSpecifier(const ir::ExportSpecifier *specifier, const std::string &path)
{
    if (specifier == nullptr || specifier->Local() == nullptr) {
        return;
    }

    auto localName = std::string(specifier->Local()->Name());
    auto *decl = compiler::DeclarationFromIdentifier(specifier->Local());
    if (!AddCollectApiEntryByDecl(localName, path, decl, specifier->IsDefault())) {
        AddCollectApiEntry(localName, path, CompletionEntryKind::VARIABLE, "", specifier->IsDefault());
    }
}

static bool IsAtPrefixedFileName(const std::string &path)
{
    auto fileName = fs::path(path).filename().string();
    return !fileName.empty() && fileName.front() == '@';
}

// The importable module form of a declaration file path: dynamic dependency
// declarations import through their dynamic module name ('dynamic@xxx'), every other
// file keeps its own path.
static std::string ResolveImportDeclaration(
    const std::string &path, const std::unordered_map<std::string, std::string> &dynamicImportDeclarations)
{
    auto dynamicIt = dynamicImportDeclarations.find(NormalizePath(fs::path(path)).string());
    if (dynamicIt != dynamicImportDeclarations.end()) {
        return dynamicIt->second;
    }
    return path;
}

static void CollectFromKitImportSpecifier(const ir::AstNode *specifier, const std::string &importPath)
{
    if (specifier == nullptr || importPath.empty()) {
        return;
    }

    const ir::Identifier *localIdent = nullptr;
    const ir::AstNode *decl = nullptr;

    if (specifier->IsImportSpecifier()) {
        auto *importSpecifier = specifier->AsImportSpecifier();
        localIdent = importSpecifier->Local();
        decl = compiler::DeclarationFromIdentifier(importSpecifier->Imported());
        if (decl == nullptr) {
            decl = compiler::DeclarationFromIdentifier(localIdent);
        }
    } else if (specifier->IsImportDefaultSpecifier()) {
        auto *importSpecifier = specifier->AsImportDefaultSpecifier();
        localIdent = importSpecifier->Local();
        decl = compiler::DeclarationFromIdentifier(localIdent);
    }

    if (localIdent == nullptr) {
        return;
    }

    auto localName = std::string(localIdent->Name());
    if (!AddCollectApiEntryByDecl(localName, importPath, decl)) {
        AddCollectApiEntry(localName, importPath, CompletionEntryKind::FILE);
    }
}

static void CollectExportsFromKitImports(parser::Program *program,
                                         const std::unordered_map<std::string, std::string> &dynamicImportDeclarations)
{
    if (program == nullptr || program->Ast() == nullptr) {
        return;
    }
    auto kitPath = std::string(program->SourceFilePath());
    if (kitPath.empty()) {
        return;
    }
    g_currentCollectSourceFile = kitPath;
    auto importDeclaration = ResolveImportDeclaration(kitPath, dynamicImportDeclarations);

    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }

        for (auto *specifier : statement->AsETSImportDeclaration()->Specifiers()) {
            CollectFromKitImportSpecifier(specifier, importDeclaration);
        }
    }
}

static bool TryCollectClassExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsClassDeclaration()) {
        return false;
    }

    auto *definition = node->AsClassDeclaration()->Definition();
    if (definition == nullptr) {
        return true;
    }
    auto *ident = definition->Ident();
    auto kind = CompletionEntryKind::CLASS;
    if (definition->IsEnumTransformed()) {
        kind = CompletionEntryKind::ENUM;
    } else if (definition->IsNamespaceTransformed()) {
        kind = CompletionEntryKind::MODULE;
    }
    if (ident != nullptr) {
        AddCollectApiEntry(std::string(ident->Name()), path, kind, "", isDefault);
    }
    return true;
}

static bool TryCollectStructExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsETSStructDeclaration()) {
        return false;
    }

    auto *definition = node->AsETSStructDeclaration()->Definition();
    auto *ident = definition == nullptr ? nullptr : definition->Ident();
    if (ident != nullptr) {
        AddCollectApiEntry(std::string(ident->Name()), path, CompletionEntryKind::STRUCT, "", isDefault);
    }
    return true;
}

static bool TryCollectAnnotationExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsAnnotationDeclaration()) {
        return false;
    }

    auto *expr = node->AsAnnotationDeclaration()->Expr();
    if (expr != nullptr && expr->IsIdentifier()) {
        AddCollectApiEntry(std::string(expr->AsIdentifier()->Name()), path, CompletionEntryKind::ANNOTATION, "",
                           isDefault);
    }
    return true;
}

static bool TryCollectTypeAliasExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsTSTypeAliasDeclaration()) {
        return false;
    }

    auto *id = node->AsTSTypeAliasDeclaration()->Id();
    if (id != nullptr) {
        // Map type alias to INTERFACE (8) to comply with LSP 3.17 CompletionItemKind spec.
        AddCollectApiEntry(std::string(id->Name()), path, CompletionEntryKind::INTERFACE, "", isDefault);
    }
    return true;
}

static bool TryCollectInterfaceExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsTSInterfaceDeclaration()) {
        return false;
    }

    auto *id = node->AsTSInterfaceDeclaration()->Id();
    if (id != nullptr) {
        AddCollectApiEntry(std::string(id->Name()), path, CompletionEntryKind::INTERFACE, "", isDefault);
    }
    return true;
}

static bool TryCollectFunctionExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsFunctionDeclaration()) {
        return false;
    }

    auto *func = node->AsFunctionDeclaration()->Function();
    if (func != nullptr && func->Id() != nullptr) {
        auto name = std::string(func->Id()->Name());
        AddCollectApiEntry(name, path, CompletionEntryKind::FUNCTION, name + "()", isDefault);
    }
    return true;
}

static bool TryCollectVariableExport(const ir::AstNode *node, const std::string &path, bool isDefault)
{
    if (!node->IsVariableDeclaration()) {
        return false;
    }

    auto kind = node->AsVariableDeclaration()->Kind() == ir::VariableDeclaration::VariableDeclarationKind::CONST
                    ? CompletionEntryKind::CONSTANT
                    : CompletionEntryKind::VARIABLE;
    for (auto *declarator : node->AsVariableDeclaration()->Declarators()) {
        if (declarator == nullptr || declarator->Id() == nullptr || !declarator->Id()->IsIdentifier()) {
            continue;
        }
        AddCollectApiEntry(std::string(declarator->Id()->AsIdentifier()->Name()), path, kind, "", isDefault);
    }
    return true;
}

static void CollectExportFromNode(const ir::AstNode *node, const std::string &path, const bool isDefault = false)
{
    if (node == nullptr) {
        return;
    }

    switch (node->Type()) {
        case ir::AstNodeType::CLASS_DECLARATION:
            TryCollectClassExport(node, path, isDefault);
            return;
        case ir::AstNodeType::STRUCT_DECLARATION:
            TryCollectStructExport(node, path, isDefault);
            return;
        case ir::AstNodeType::ANNOTATION_DECLARATION:
            TryCollectAnnotationExport(node, path, isDefault);
            return;
        case ir::AstNodeType::TS_TYPE_ALIAS_DECLARATION:
            TryCollectTypeAliasExport(node, path, isDefault);
            return;
        case ir::AstNodeType::TS_INTERFACE_DECLARATION:
            TryCollectInterfaceExport(node, path, isDefault);
            return;
        case ir::AstNodeType::FUNCTION_DECLARATION:
            TryCollectFunctionExport(node, path, isDefault);
            return;
        case ir::AstNodeType::VARIABLE_DECLARATION:
            TryCollectVariableExport(node, path, isDefault);
            return;
        default:
            return;
    }
}

static void CollectExportsFromProgram(parser::Program *program, const std::string &path)
{
    if (program == nullptr || program->Ast() == nullptr) {
        return;
    }
    g_currentCollectSourceFile = std::string(program->SourceFilePath());

    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr) {
            continue;
        }

        if (statement->IsExportNamedDeclaration()) {
            auto *exportDecl = statement->AsExportNamedDeclaration();
            for (auto *specifier : exportDecl->Specifiers()) {
                CollectExportFromSpecifier(specifier, path);
            }
            CollectExportFromNode(statement->AsExportNamedDeclaration()->Decl(), path);
            continue;
        }

        if (statement->IsExportDefaultDeclaration()) {
            CollectExportFromNode(statement->AsExportDefaultDeclaration()->Decl(), path, true);
            continue;
        }

        if (!statement->IsExported() && !statement->IsDefaultExported()) {
            continue;
        }

        CollectExportFromNode(statement, path, statement->IsDefaultExported());
    }
}

// Map dynamic sdk declaration files to their importable module names ("dynamic@xxx")
// so that auto import completions use the module name instead of the file path; the
// dynamic specifier rules live in internal_api (GetDynamicImportSpecifierOrNull).
static std::unordered_map<std::string, std::string> BuildDynamicImportDeclarations(public_lib::Context *ctx)
{
    std::unordered_map<std::string, std::string> importDeclarations;
    if (ctx->config == nullptr || ctx->config->options == nullptr) {
        return importDeclarations;
    }
    for (const auto &[moduleName, moduleData] : ctx->config->options->ArkTSConfig().Dependencies()) {
        auto importSpecifier = GetDynamicImportSpecifierOrNull(moduleName, moduleData);
        if (!importSpecifier.has_value() || moduleData.Path().empty()) {
            continue;
        }
        importDeclarations.emplace(NormalizePath(fs::path(moduleData.Path())).string(), std::move(*importSpecifier));
    }
    return importDeclarations;
}

// Collect all the exported API in the SDK
bool CollectApiCompletionInfo(es2panda_Context *context)
{
    if (context == nullptr) {
        return false;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->GetExternalPrograms() == nullptr) {
        return false;
    }

    g_externalApiCollects.clear();
    SnapshotSdkDeclarations(context);

    const auto dynamicImportDeclarations = BuildDynamicImportDeclarations(ctx);
    const auto &externalSourceDecls = ctx->parserProgram->GetExternalPrograms()->Get<util::ModuleKind::SOURCE_DECL>();
    for (const auto &extProg : externalSourceDecls) {
        if (extProg == nullptr) {
            continue;
        }
        auto path = std::string(extProg->SourceFilePath());
        if (!IsAtPrefixedFileName(path)) {
            continue;
        }
        CollectExportsFromProgram(extProg, ResolveImportDeclaration(path, dynamicImportDeclarations));
    }

    const auto &externalModules = ctx->parserProgram->GetExternalPrograms()->Get<util::ModuleKind::MODULE>();
    for (const auto &extProg : externalModules) {
        if (extProg == nullptr) {
            continue;
        }
        CollectExportsFromKitImports(extProg, dynamicImportDeclarations);
    }

    // Simultaneous-mode contexts (compileKits) register every parsed source file in the
    // direct external map instead of the transitive ones: the SDK kit files live there,
    // and their import specifiers are the kit's re-export surface. Only kit files are
    // processed, so ordinary project sources of other simultaneous contexts stay out.
    for (const auto &entry : ctx->parserProgram->GetExternalPrograms()->Direct()) {
        auto *kitProg = entry.second;
        if (kitProg == nullptr) {
            continue;
        }
        auto kitPath = std::string(kitProg->SourceFilePath());
        if (fs::path(kitPath).filename().string().rfind("@kit.", 0) != 0) {
            continue;
        }
        CollectExportsFromKitImports(kitProg, dynamicImportDeclarations);
    }
    g_currentCollectSourceFile.clear();
    return true;
}

std::vector<ExternalApiCollectInfo> GetExternalApiCollectInfos(const std::string &name)
{
    auto it = g_externalApiCollects.find(name);
    if (it == g_externalApiCollects.end()) {
        return {};
    }

    return it->second;
}

std::vector<CompletionEntry> AllKeywordsCompletions()
{
    std::vector<CompletionEntry> keywords;
    std::string name;
    for (int i = static_cast<int>(lexer::TokenType::FIRST_KEYW); i <= static_cast<int>(lexer::TokenType::KEYW_YIELD);
         i++) {
        name = TokenToString(static_cast<lexer::TokenType>(i));
        keywords.emplace_back(lsp::CompletionEntry(name, CompletionEntryKind::KEYWORD,
                                                   std::string(sort_text::GLOBALS_OR_KEYWORDS), name));
    }
    return keywords;
}

std::vector<CompletionEntry> GetKeywordCompletions(const std::string &input)
{
    std::vector<CompletionEntry> allKeywords = AllKeywordsCompletions();
    std::vector<CompletionEntry> completions;
    std::string lowerInput = ToLowerCase(input);

    for (const auto &entry : allKeywords) {
        if (ToLowerCase(entry.GetName()).find(lowerInput) != std::string::npos) {
            completions.push_back(entry);
        }
    }
    return completions;
}

std::string GetTypeSig(const ir::AstNode *node)
{
    if (!node->IsMethodDefinition() && !node->IsClassProperty()) {
        return "";
    }

    if (node->IsMethodDefinition()) {
        auto func = node->AsMethodDefinition()->Function();
        std::string sig;
        sig.append("(");
        bool first = true;
        for (auto *param : func->Params()) {
            if (!first) {
                sig.append(",");
            }
            first = false;
            std::string typeStr;
            if (param->IsETSParameterExpression() && (param->AsETSParameterExpression()->TypeAnnotation() != nullptr)) {
                typeStr = param->AsETSParameterExpression()->TypeAnnotation()->DumpEtsSrc();
            } else if (param->IsIdentifier() && (param->AsIdentifier()->TypeAnnotation() != nullptr)) {
                typeStr = param->AsIdentifier()->TypeAnnotation()->DumpEtsSrc();
            } else {
                typeStr = "Any";
            }
            typeStr.erase(std::remove_if(typeStr.begin(), typeStr.end(), [](unsigned char c) { return IsSpace(c); }),
                          typeStr.end());
            sig.append(typeStr);
        }
        sig.append(")");
        if (func->ReturnTypeAnnotation() != nullptr) {
            std::string retStr = func->ReturnTypeAnnotation()->DumpEtsSrc();
            retStr.erase(std::remove_if(retStr.begin(), retStr.end(), [](unsigned char c) { return IsSpace(c); }),
                         retStr.end());
            sig.append(":");
            sig.append(retStr);
        }
        return sig;
    }
    if (node->IsClassProperty()) {
        auto type = node->AsClassProperty()->TypeAnnotation();
        if (type != nullptr) {
            std::string typeStr = type->DumpEtsSrc();
            typeStr.erase(std::remove_if(typeStr.begin(), typeStr.end(), [](unsigned char c) { return IsSpace(c); }),
                          typeStr.end());
            return typeStr;
        }
    }
    return "";
}

static std::string NormalizeTypeTextForCompletion(std::string typeText)
{
    std::string normalized;
    normalized.reserve(typeText.size());
    bool pendingSpace = false;
    for (unsigned char c : typeText) {
        if (std::isspace(c)) {
            pendingSpace = !normalized.empty();
            continue;
        }
        if (pendingSpace) {
            normalized.push_back(' ');
            pendingSpace = false;
        }
        normalized.push_back(static_cast<char>(c));
    }
    return normalized;
}

static std::string GetTypeTextForCompletion(const ir::TypeNode *typeAnnotation, const checker::Type *tsType)
{
    if (typeAnnotation != nullptr) {
        auto typeText = NormalizeTypeTextForCompletion(typeAnnotation->DumpEtsSrc());
        if (!typeText.empty()) {
            return typeText;
        }
        if (typeAnnotation->TsType() != nullptr) {
            typeText = NormalizeTypeTextForCompletion(typeAnnotation->TsType()->ToString());
            if (!typeText.empty()) {
                return typeText;
            }
        }
    }
    if (tsType != nullptr) {
        auto typeText = NormalizeTypeTextForCompletion(tsType->ToString());
        if (!typeText.empty()) {
            return typeText;
        }
    }
    return "";
}

static std::string BuildValueCompletionName(const std::string &name, const std::string &typeText)
{
    if (name.empty() || typeText.empty()) {
        return name;
    }
    return name + ": " + typeText;
}

static std::string GetDeclTypeForCompletion(const ir::AstNode *decl)
{
    if (decl == nullptr) {
        return "";
    }
    if (decl->IsIdentifier()) {
        auto *id = decl->AsIdentifier();
        auto *tsType = id->TsType();
        if (id->Variable() != nullptr && id->Variable()->TsType() != nullptr) {
            tsType = id->Variable()->TsType();
        }
        return GetTypeTextForCompletion(id->TypeAnnotation(), tsType);
    }
    if (decl->IsETSParameterExpression()) {
        auto *param = decl->AsETSParameterExpression();
        auto *tsType = param->TsType();
        if (param->Variable() != nullptr && param->Variable()->TsType() != nullptr) {
            tsType = param->Variable()->TsType();
        }
        return GetTypeTextForCompletion(param->TypeAnnotation(), tsType);
    }
    if (decl->IsClassProperty()) {
        auto *prop = decl->AsClassProperty();
        return GetTypeTextForCompletion(prop->TypeAnnotation(), prop->TsType());
    }
    return "";
}

static std::string GetFunctionReturnTypeForCompletion(const ir::ScriptFunction *func)
{
    if (func == nullptr) {
        return "void";
    }
    auto *retAnno = func->ReturnTypeAnnotation();
    if (retAnno != nullptr) {
        auto ret = NormalizeTypeTextForCompletion(retAnno->DumpEtsSrc());
        if (!ret.empty()) {
            return ret;
        }
    }
    if (retAnno != nullptr && retAnno->TsType() != nullptr) {
        auto ret = NormalizeTypeTextForCompletion(retAnno->TsType()->ToString());
        if (!ret.empty()) {
            return ret;
        }
    }
    auto *signature = func->Signature();
    if (signature != nullptr && signature->ReturnType() != nullptr) {
        auto ret = NormalizeTypeTextForCompletion(signature->ReturnType()->ToString());
        if (!ret.empty()) {
            return retAnno == nullptr && ret == "undefined" ? "void" : ret;
        }
    }
    if (retAnno != nullptr) {
        auto ret = NormalizeTypeTextForCompletion(retAnno->DumpEtsSrc());
        if (!ret.empty()) {
            return ret;
        }
    }
    return "void";
}

static std::string BuildFunctionCompletionName(const std::string &functionName, const ir::ScriptFunction *func)
{
    if (func == nullptr || functionName.empty()) {
        return "";
    }

    std::string completionName = functionName;
    completionName.append("(");
    bool first = true;
    for (auto *param : func->Params()) {
        if (!first) {
            completionName.append(", ");
        }
        first = false;

        std::string paramName;
        std::string paramType = "Any";
        if (param->IsETSParameterExpression()) {
            auto *etsParam = param->AsETSParameterExpression();
            paramName = etsParam->Name().Mutf8();
            auto *typeAnnotation = etsParam->TypeAnnotation();
            auto *ident = etsParam->Ident();
            paramType = GetTypeTextForCompletion(typeAnnotation, ident != nullptr ? ident->TsType() : nullptr);
            if (paramType.empty()) {
                paramType = "Any";
            }
        } else if (param->IsIdentifier()) {
            auto *ident = param->AsIdentifier();
            paramName = ident->Name().Mutf8();
            paramType = GetTypeTextForCompletion(ident->TypeAnnotation(), ident->TsType());
            if (paramType.empty()) {
                paramType = "Any";
            }
        } else {
            paramName = param->DumpEtsSrc();
            paramType.clear();
        }

        completionName.append(paramName);
        if (!paramType.empty()) {
            completionName.append(": ");
            completionName.append(paramType);
        }
    }
    completionName.append(")");

    completionName.append(": ");
    completionName.append(GetFunctionReturnTypeForCompletion(func));

    return completionName;
}

static CompletionEntryKind GetExportDeclarationCompletionKind(const ir::AstNode *node)
{
    if (node == nullptr) {
        return CompletionEntryKind::PROPERTY;
    }
    if (node->IsClassDeclaration()) {
        node = node->AsClassDeclaration()->Definition();
    }
    if (node == nullptr) {
        return CompletionEntryKind::PROPERTY;
    }
    if (node->IsClassDefinition()) {
        if (node->AsClassDefinition()->IsNamespaceTransformed()) {
            return CompletionEntryKind::MODULE;
        }
        if (node->AsClassDefinition()->IsEnumTransformed()) {
            return CompletionEntryKind::ENUM;
        }
        return CompletionEntryKind::CLASS;
    }
    if (node->IsFunctionDeclaration() || node->IsMethodDefinition() || node->IsOverloadDeclaration()) {
        return CompletionEntryKind::METHOD;
    }
    if (node->IsTSInterfaceDeclaration()) {
        return CompletionEntryKind::INTERFACE;
    }
    if (node->IsTSTypeAliasDeclaration()) {
        // LSP 3.17 defines CompletionItemKind from 1 to 25 without a dedicated ALIAS_TYPE kind.
        // Type aliases are mapped to INTERFACE (8) following standard TypeScript/LSP conventions
        // to represent type definitions and ensure IDE client compatibility.
        return CompletionEntryKind::INTERFACE;
    }
    if (node->IsTSEnumDeclaration()) {
        return CompletionEntryKind::ENUM;
    }
    if (node->IsAnnotationDeclaration()) {
        return CompletionEntryKind::ANNOTATION;
    }
    if (node->IsETSStructDeclaration()) {
        return CompletionEntryKind::STRUCT;
    }
    if (node->IsTSModuleDeclaration()) {
        return CompletionEntryKind::MODULE;
    }
    return CompletionEntryKind::PROPERTY;
}

CompletionEntry BuildCallableDeclarationEntry(ir::AstNode *node, const std::string &name,
                                              const ir::ScriptFunction *func, bool isInETSImportStatement)
{
    auto completionName = BuildFunctionCompletionName(name, func);
    if (completionName.empty()) {
        completionName = name;
    }
    auto insertText = isInETSImportStatement ? name : name + "()";
    return CompletionEntry(completionName, GetExportDeclarationCompletionKind(node),
                           std::string(sort_text::GLOBALS_OR_KEYWORDS), insertText, std::nullopt, GetTypeSig(node));
}

CompletionEntry GetInterfaceDeclarationEntry(ir::TSInterfaceDeclaration *interfaceDecl)
{
    if (interfaceDecl->Id() == nullptr) {
        return CompletionEntry();
    }
    auto name = std::string(interfaceDecl->Id()->Name());
    return CompletionEntry(name, GetExportDeclarationCompletionKind(interfaceDecl),
                           std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
}

CompletionEntry GetStructDeclarationEntry(ir::ETSStructDeclaration *structDecl)
{
    auto *definition = structDecl->Definition();
    if (definition == nullptr || definition->Ident() == nullptr) {
        return CompletionEntry();
    }
    auto name = std::string(definition->Ident()->Name());
    return CompletionEntry(name, GetExportDeclarationCompletionKind(structDecl),
                           std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
}

CompletionEntry GetDeclarationEntry(ir::AstNode *node, bool isInETSImportStatement)
{
    if (node == nullptr) {
        return CompletionEntry();
    }
    std::string name;
    // GetClassPropertyName function could get name of ClassDeclaration
    if (node->IsClassDeclaration()) {
        name = GetClassPropertyName(node);
        return CompletionEntry(name, GetExportDeclarationCompletionKind(node),
                               std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
    }
    if (node->IsTSInterfaceDeclaration()) {
        return GetInterfaceDeclarationEntry(node->AsTSInterfaceDeclaration());
    }
    if (node->IsTSTypeAliasDeclaration()) {
        auto *id = node->AsTSTypeAliasDeclaration()->Id();
        if (id == nullptr) {
            return CompletionEntry();
        }
        name = std::string(id->Name());
        return CompletionEntry(name, GetExportDeclarationCompletionKind(node),
                               std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
    }
    if (node->IsFunctionDeclaration()) {
        auto *func = node->AsFunctionDeclaration()->Function();
        if (func == nullptr || func->Id() == nullptr) {
            return CompletionEntry();
        }
        name = std::string(func->Id()->Name());
        return BuildCallableDeclarationEntry(node, name, func, isInETSImportStatement);
    }
    if (node->IsMethodDefinition()) {
        auto *key = node->AsMethodDefinition()->Key();
        if (!key->IsIdentifier()) {
            return CompletionEntry();
        }
        name = std::string(key->AsIdentifier()->Name());
        return BuildCallableDeclarationEntry(node, name, node->AsMethodDefinition()->Function(),
                                             isInETSImportStatement);
    }
    if (node->IsClassProperty()) {
        name = GetClassPropertyName(node);
        auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(node));
        return CompletionEntry(completionName, GetExportDeclarationCompletionKind(node),
                               std::string(sort_text::GLOBALS_OR_KEYWORDS), name, std::nullopt, GetTypeSig(node));
    }
    if (node->IsETSStructDeclaration()) {
        return GetStructDeclarationEntry(node->AsETSStructDeclaration());
    }
    return CompletionEntry();
}

static CompletionEntry GetExportEntry(ir::AstNode *node, bool isInImportStatement)
{
    auto entry = GetDeclarationEntry(node, isInImportStatement);
    if (!isInImportStatement || !node->IsDefaultExported() || node->IsExported() || entry.GetName().empty()) {
        return entry;
    }
    return CompletionEntry(entry.GetName(), entry.GetCompletionKind(), entry.GetSortText(),
                           "default as " + entry.GetInsertText(), std::nullopt, entry.GetTypeSig());
}

static void MaterializeLazyMembers(ir::ClassDefinition *classDef)
{
    if (classDef == nullptr || classDef->Parent() == nullptr) {
        return;
    }
    auto *const program = classDef->GetTopStatement() != nullptr && classDef->GetTopStatement()->IsETSModule()
                              ? classDef->GetTopStatement()->AsETSModule()->Program()
                              : nullptr;
    if (program == nullptr || program->VarBinder() == nullptr) {
        return;
    }
    if (auto *const lazyCtx = program->VarBinder()->GetContext(); lazyCtx != nullptr && lazyCtx->materializeMembers) {
        lazyCtx->materializeMembers(classDef);
    }
}

static void GetExportFromClass(ir::ClassDefinition *classDef, std::vector<CompletionEntry> &exportEntries,
                               const std::string &fileName = "", bool isInImportStatement = false,
                               bool includeNamespaceMembers = true)
{
    MaterializeLazyMembers(classDef);
    for (auto &prop : classDef->Body()) {
        if (includeNamespaceMembers && prop->IsClassDeclaration() &&
            prop->AsClassDeclaration()->Definition()->IsNamespaceTransformed()) {
            GetExportFromClass(prop->AsClassDeclaration()->Definition(), exportEntries, fileName, isInImportStatement);
        }
        if (prop->IsExported()) {
            auto entry = GetDeclarationEntry(prop, isInImportStatement);
            if (!entry.GetName().empty() &&
                (fileName.empty() || entry.GetName().compare(0, fileName.length(), fileName) == 0)) {
                exportEntries.emplace_back(entry);
            }
        }
    }
}

std::vector<CompletionEntry> GetExportsFromProgram(parser::Program *program, const std::string &fileName = "",
                                                   bool isInImportStatement = false,
                                                   bool includeNamespaceMembers = true)
{
    std::vector<CompletionEntry> exportEntries;
    for (auto &stmt : program->Ast()->Statements()) {
        if (stmt->IsClassDeclaration()) {
            auto classDef = stmt->AsClassDeclaration()->Definition();
            if (classDef->IsGlobal() || (includeNamespaceMembers && classDef->IsNamespaceTransformed())) {
                GetExportFromClass(classDef, exportEntries, fileName, isInImportStatement, includeNamespaceMembers);
            }
        }
        if (stmt->IsExported() || (isInImportStatement && stmt->IsDefaultExported())) {
            auto entry = GetExportEntry(stmt, isInImportStatement);
            if (!entry.GetName().empty() &&
                (fileName.empty() || entry.GetName().compare(0, fileName.length(), fileName) == 0)) {
                exportEntries.emplace_back(entry);
            }
        }
    }

    return exportEntries;
}

static std::string GetCompletionSymbolName(CompletionEntry *entry);

static varbinder::Variable *FindGlobalVariable(parser::Program *program, const std::string &symbolName)
{
    if (program == nullptr || program->Ast() == nullptr) {
        return nullptr;
    }

    auto name = util::StringView(std::string_view(symbolName));
    auto *globalClass = program->GlobalClass();
    if (globalClass != nullptr && globalClass->Scope() != nullptr) {
        auto *variable = globalClass->Scope()->AsClassScope()->FindLocal(name, varbinder::ResolveBindingOptions::ALL);
        if (variable != nullptr) {
            return variable;
        }
    }

    auto *scope = program->Ast()->Scope();
    if (scope == nullptr || (!scope->IsGlobalScope() && !scope->IsModuleScope())) {
        return nullptr;
    }
    return program->GlobalScope()->FindLocal(name, varbinder::ResolveBindingOptions::ALL);
}

struct SystemCompletionCandidate {
    CompletionEntry entry;
    varbinder::Variable *variable {};
};

static std::vector<SystemCompletionCandidate> GetSystemInterfaceCompletions(const std::string &input,
                                                                            parser::Program *program)
{
    std::vector<SystemCompletionCandidate> completions;
    std::string lowerInput = ToLowerCase(input);

    program->GetExternalPrograms()->Visit([&completions, &lowerInput](auto *extProg) {
        if (!extProg->IsDeclarationModule() && !extProg->template Is<util::ModuleKind::METADATA_DECL>()) {
            return;
        }
        // Namespace members need a qualifier and are handled by member completion.
        auto exports = GetExportsFromProgram(extProg, "", false, false);
        for (auto &entry : exports) {
            if (ToLowerCase(entry.GetName()).find(lowerInput) == std::string::npos) {
                continue;
            }
            auto symbolName = GetCompletionSymbolName(&entry);
            auto *variable = FindGlobalVariable(extProg, symbolName);
            completions.push_back({std::move(entry), variable});
        }
    });
    return completions;
}

bool IsPointValid(const std::string &str)
{
    constexpr char newPrefix[] = "new ";
    constexpr size_t newPrefixLen = sizeof(newPrefix) - 1;

    std::string normalized = str;
    if (StartsWith(normalized, newPrefix)) {
        normalized = normalized.substr(newPrefixLen);
    }
    std::regex pattern(R"(^[a-zA-Z_$][a-zA-Z0-9_$().\-]*(\?)?\.$)");
    return std::regex_match(normalized, pattern);
}

bool IsEndWithValidPoint(std::string str)
{
    return !str.empty() && str.back() == '.' && IsPointValid(str);
}

bool IsEndWithToken(ir::AstNode *preNode, std::string str)
{
    if (str.empty()) {
        return preNode->IsIdentifier();
    }
    return str.back() != '.' && preNode->IsIdentifier();
}

size_t GetPrecedingTokenPosition(std::string sourceCode, size_t pos)
{
    while (pos > 0) {
        char c = sourceCode[pos];
        if (std::isalnum(c) != 0 || c == '_') {
            return pos;
        }
        pos--;
    }
    return pos;
}

bool IsIgnoredName(const std::string &name)
{
    static const std::unordered_set<std::string> IGNORED_NAMES = {"constructor", "_$init$_",
                                                                  "_$initializerBlockInit$_"};
    return IGNORED_NAMES.find(name) != IGNORED_NAMES.end();
}

bool IsWordPartOfIdentifierName(ir::AstNode *node, std::string triggerWord)
{
    if (node == nullptr || !node->IsIdentifier()) {
        return false;
    }
    std::string name(node->AsIdentifier()->Name());
    std::string lowerTrigger = std::move(triggerWord);
    std::string lowerName = name;
    std::transform(lowerTrigger.begin(), lowerTrigger.end(), lowerTrigger.begin(), ::tolower);
    std::transform(lowerName.begin(), lowerName.end(), lowerName.begin(), ::tolower);

    return lowerName.find(lowerTrigger) != std::string::npos && !IsIgnoredName(name);
}

static bool IsNamespaceBodyMember(const ir::AstNode *node)
{
    if (node->Parent() == nullptr || !node->Parent()->IsClassDefinition()) {
        return false;
    }
    auto *classDef = node->Parent()->AsClassDefinition();
    return classDef != nullptr && classDef->IsModule() && !classDef->IsDeclare();
}

static void AppendUniqueNode(std::vector<ir::AstNode *> &res, ir::AstNode *candidate)
{
    if (candidate != nullptr && std::find(res.begin(), res.end(), candidate) == res.end()) {
        res.emplace_back(candidate);
    }
}

static void AppendMethodIfMatch(std::vector<ir::AstNode *> &res, ir::MethodDefinition *method,
                                const std::string &triggerWord, std::optional<bool> isStatic)
{
    if (method == nullptr) {
        return;
    }
    if (isStatic.has_value() && isStatic.value() && !method->IsStatic()) {
        return;
    }
    if (IsWordPartOfIdentifierName(method->Key(), triggerWord)) {
        AppendUniqueNode(res, method);
    }
}

static void AppendMethodAndOverloadsIfMatch(std::vector<ir::AstNode *> &res, ir::MethodDefinition *method,
                                            const std::string &triggerWord, std::optional<bool> isStatic)
{
    AppendMethodIfMatch(res, method, triggerWord, isStatic);
    if (method == nullptr) {
        return;
    }
    for (auto *overload : method->Overloads()) {
        AppendMethodIfMatch(res, overload, triggerWord, isStatic);
    }
}

static void AppendClassPropertyIfMatch(std::vector<ir::AstNode *> &res, ir::ClassProperty *property,
                                       const std::string &triggerWord, bool isStatic)
{
    if (property == nullptr) {
        return;
    }
    if (isStatic && !property->IsStatic()) {
        return;
    }
    if (IsWordPartOfIdentifierName(property->Key(), triggerWord)) {
        AppendUniqueNode(res, property);
    }
}

static void AppendClassDeclarationIfMatch(std::vector<ir::AstNode *> &res, ir::ClassDeclaration *decl,
                                          const std::string &triggerWord)
{
    if (decl == nullptr || decl->Definition() == nullptr) {
        return;
    }
    auto *def = decl->Definition()->AsClassDefinition();
    if (def != nullptr && def->Ident() != nullptr && IsWordPartOfIdentifierName(def->Ident(), triggerWord)) {
        AppendUniqueNode(res, decl);
    }
}

static bool ShouldSkipNamespaceMember(const ir::AstNode *node)
{
    return IsNamespaceBodyMember(node) && !node->IsExported();
}

static void TryAppendBodyNodeCompletion(ir::AstNode *node, const std::string &triggerWord, bool isStatic,
                                        std::vector<ir::AstNode *> &res)
{
    if (node == nullptr || ShouldSkipNamespaceMember(node)) {
        return;
    }
    if (node->IsClassProperty()) {
        AppendClassPropertyIfMatch(res, node->AsClassProperty(), triggerWord, isStatic);
        return;
    }
    if (node->IsClassDeclaration()) {
        AppendClassDeclarationIfMatch(res, node->AsClassDeclaration(), triggerWord);
        return;
    }
    if (node->IsMethodDefinition()) {
        AppendMethodAndOverloadsIfMatch(res, node->AsMethodDefinition(), triggerWord, isStatic);
        return;
    }
    if (node->IsTSInterfaceDeclaration()) {
        AppendUniqueNode(res, node);
    }
}

std::vector<ir::AstNode *> FilterFromBody(const ArenaVector<ir::AstNode *> &bodyNodes, const std::string &triggerWord,
                                          bool isStatic)
{
    std::vector<ir::AstNode *> res;
    if (bodyNodes.empty()) {
        return res;
    }

    for (auto node : bodyNodes) {
        TryAppendBodyNodeCompletion(node, triggerWord, isStatic, res);
    }
    return res;
}

std::vector<ir::AstNode *> FilterFromEnumMember(const ArenaVector<ir::AstNode *> &members,
                                                const std::string &triggerWord)
{
    std::vector<ir::AstNode *> res;
    if (members.empty()) {
        return res;
    }
    for (auto member : members) {
        if (member->IsTSEnumMember() && IsWordPartOfIdentifierName(member->AsTSEnumMember()->Key(), triggerWord)) {
            res.emplace_back(member);
        }
    }
    return res;
}

std::vector<ir::AstNode *> FilterFromInterfaceBody(const ArenaVector<ir::AstNode *> &members,
                                                   const std::string &triggerWord)
{
    std::vector<ir::AstNode *> res;
    if (members.empty()) {
        return res;
    }
    for (auto member : members) {
        if (member->IsMethodDefinition()) {
            AppendMethodAndOverloadsIfMatch(res, member->AsMethodDefinition(), triggerWord, std::nullopt);
            continue;
        }
        if (member->IsClassProperty() && IsWordPartOfIdentifierName(member->AsClassProperty()->Key(), triggerWord)) {
            AppendUniqueNode(res, member);
        }
    }
    return res;
}

std::string GetClassPropertyName(const ir::AstNode *node)
{
    // property in class
    if (node->IsClassProperty()) {
        auto key = node->AsClassProperty()->Key();
        if (key != nullptr && key->IsIdentifier()) {
            return std::string(key->AsIdentifier()->Name());
        }
    }
    // class in namespace
    if (node->IsClassDeclaration()) {
        auto def = node->AsClassDeclaration()->Definition();
        if (def != nullptr && def->IsClassDefinition() && def->AsClassDefinition()->Ident() != nullptr &&
            def->AsClassDefinition()->Ident()->IsIdentifier()) {
            return std::string(def->AsClassDefinition()->Ident()->AsIdentifier()->Name());
        }
    }
    if (node->IsTSInterfaceDeclaration()) {
        auto def = node->AsTSInterfaceDeclaration()->Id();
        if (def != nullptr) {
            return std::string(def->Name());
        }
    }
    return "";
}

std::string GetEnumMemberName(ir::AstNode *node)
{
    if (!node->IsTSEnumMember()) {
        return "";
    }
    auto id = node->AsTSEnumMember()->Key();
    if (id == nullptr || !id->IsIdentifier()) {
        return "";
    }
    return std::string(id->AsIdentifier()->Name());
}

std::string GetMethodDefinitionName(ir::AstNode *node)
{
    if (!node->IsMethodDefinition()) {
        return "";
    }
    auto key = node->AsMethodDefinition()->Key();
    if (key == nullptr || !key->IsIdentifier()) {
        return "";
    }
    return std::string(key->AsIdentifier()->Name());
}

static const ir::AstNode *GetInterfacePropertyFromMethod(const ir::AstNode *node)
{
    if (node == nullptr || !node->IsMethodDefinition()) {
        return nullptr;
    }
    if (node->Parent() == nullptr || !node->Parent()->IsTSInterfaceBody()) {
        return nullptr;
    }
    auto *originalNode = node->OriginalNode();
    if (originalNode == nullptr) {
        return nullptr;
    }
    return originalNode;
}

ir::AstNode *GetDefinitionFromTypeAnnotation(ir::TypeNode *type)
{
    if (type == nullptr || !type->IsETSTypeReference()) {
        return nullptr;
    }
    auto typeRefPart = type->AsETSTypeReference()->Part();
    if (typeRefPart == nullptr) {
        return nullptr;
    }
    auto id = typeRefPart->Name();
    if (id == nullptr || !id->IsIdentifier()) {
        return nullptr;
    }
    return compiler::DeclarationFromIdentifier(id->AsIdentifier());
}

static ir::AstNode *FindRelevantParentDeclaration(ir::AstNode *decl)
{
    while (decl != nullptr && (decl->IsIdentifier() || decl->IsMemberExpression())) {
        decl = decl->Parent();
        if (decl != nullptr && (decl->IsTSModuleDeclaration() || decl->IsClassDefinition() ||
                                decl->IsClassDeclaration() || decl->IsTSInterfaceDeclaration())) {
            break;
        }
    }
    return decl;
}

static ir::AstNode *UnwrapDeclarationDefinition(ir::AstNode *def)
{
    if (def == nullptr) {
        return nullptr;
    }
    if (def->IsExportNamedDeclaration() && def->AsExportNamedDeclaration()->Decl() != nullptr) {
        return UnwrapDeclarationDefinition(const_cast<ir::AstNode *>(def->AsExportNamedDeclaration()->Decl()));
    }
    if (def->IsClassDeclaration()) {
        return def->AsClassDeclaration()->Definition();
    }
    if (def->IsETSStructDeclaration()) {
        return def->AsETSStructDeclaration()->Definition();
    }
    return def;
}

static ir::TypeNode *CollectDefinitionsFromDecl(ir::AstNode *decl, std::vector<ir::AstNode *> &definitions)
{
    if (decl == nullptr) {
        return nullptr;
    }
    if (decl->IsETSParameterExpression()) {
        return decl->AsETSParameterExpression()->TypeAnnotation();
    }
    if (decl->IsClassProperty()) {
        return decl->AsClassProperty()->TypeAnnotation();
    }
    auto *unwrapped = UnwrapDeclarationDefinition(decl);
    if (unwrapped != nullptr && (unwrapped->IsClassDefinition() || unwrapped->IsMethodDefinition() ||
                                 unwrapped->IsTSInterfaceDeclaration() || unwrapped->IsTSModuleDeclaration())) {
        definitions.push_back(unwrapped);
    }
    return nullptr;
}

static void AddDefinitionFromTypeAnnotation(ir::TypeNode *type, std::vector<ir::AstNode *> &definitions)
{
    auto *def = UnwrapDeclarationDefinition(GetDefinitionFromTypeAnnotation(type));
    if (def != nullptr) {
        definitions.push_back(def);
    }
}

static void CollectDefinitionsFromType(ir::TypeNode *type, std::vector<ir::AstNode *> &definitions)
{
    if (type == nullptr) {
        return;
    }
    if (type->IsETSTypeReference()) {
        AddDefinitionFromTypeAnnotation(type, definitions);
        return;
    }
    if (type->IsETSUnionType()) {
        for (auto *combine : type->AsETSUnionType()->Types()) {
            AddDefinitionFromTypeAnnotation(combine, definitions);
        }
    }
}

std::vector<ir::AstNode *> GetDefinitionFromDeclType(ir::AstNode *node)
{
    std::vector<ir::AstNode *> definitions;
    if (node == nullptr || !node->IsIdentifier()) {
        return definitions;
    }
    auto decl = compiler::DeclarationFromIdentifier(node->AsIdentifier());
    if (decl == nullptr) {
        return definitions;
    }

    decl = FindRelevantParentDeclaration(decl);
    if (decl == nullptr) {
        return definitions;
    }

    ir::TypeNode *type = CollectDefinitionsFromDecl(decl, definitions);
    if (type != nullptr) {
        CollectDefinitionsFromType(type, definitions);
    }
    return definitions;
}

static ir::AstNode *GetNodeFromType(checker::Type *type)
{
    if (type != nullptr && (type->Variable() != nullptr) && (type->Variable()->Declaration() != nullptr)) {
        return type->Variable()->Declaration()->Node();
    }
    if (type != nullptr && type->IsETSObjectType() && type->AsETSObjectType()->GetDeclNode() != nullptr) {
        return type->AsETSObjectType()->GetDeclNode();
    }
    return nullptr;
}

std::vector<ir::AstNode *> GetDefinitionFromIdentifier(ir::AstNode *node)
{
    std::vector<ir::AstNode *> definitions;
    if (node == nullptr || !node->IsIdentifier()) {
        return definitions;
    }

    auto *tsType = node->AsIdentifier()->TsType();
    if (tsType == nullptr) {
        return GetDefinitionFromDeclType(node);
    }

    if (node->AsIdentifier()->TsType()->IsETSUnionType()) {
        auto *unionType = tsType->AsETSUnionType();
        for (auto *assemblerType : unionType->ConstituentTypes()) {
            auto *defNode = GetNodeFromType(assemblerType);
            if (defNode != nullptr && std::find(definitions.begin(), definitions.end(), defNode) == definitions.end()) {
                definitions.push_back(defNode);
            }
        }
    } else if (tsType->IsETSObjectType() || tsType->IsETSFunctionType()) {
        if (auto *defNode = GetNodeFromType(tsType)) {
            definitions.push_back(defNode);
        }
    }

    if (definitions.empty()) {
        return GetDefinitionFromDeclType(node);
    }

    return definitions;
}

static void GetClassDeclarationCompletion(ir::AstNode *node, std::vector<CompletionEntry> &completions)
{
    std::string name = GetClassPropertyName(node);
    auto kind = CompletionEntryKind::CLASS;
    auto def = node->AsClassDeclaration()->Definition();
    if (def != nullptr && def->IsEnumTransformed()) {
        kind = CompletionEntryKind::ENUM;
    } else if (def != nullptr && def->IsNamespaceTransformed()) {
        kind = CompletionEntryKind::MODULE;
    }
    completions.emplace_back(
        lsp::CompletionEntry(name, kind, std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT), name));
}

std::vector<CompletionEntry> GetEntriesForClassDeclaration(
    const std::vector<ark::es2panda::ir::AstNode *> &propertyNodes, bool includePrivateMembers = false,
    bool includeProtectedMembers = false)
{
    if (propertyNodes.empty()) {
        return {};
    }
    std::vector<CompletionEntry> completions;
    completions.reserve(propertyNodes.size());
    std::string name;
    for (auto node : propertyNodes) {
        if (!includePrivateMembers && node->IsMethodDefinition() && node->AsMethodDefinition()->IsPrivate()) {
            continue;
        }
        if (!includeProtectedMembers && node->IsMethodDefinition() && node->AsMethodDefinition()->IsProtected()) {
            continue;
        }
        if (!includePrivateMembers && node->IsClassProperty() && node->AsClassProperty()->IsPrivate()) {
            continue;
        }
        if (!includeProtectedMembers && node->IsClassProperty() && node->AsClassProperty()->IsProtected()) {
            continue;
        }
        if (node->IsClassProperty()) {
            name = GetClassPropertyName(node);
            auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(node));
            completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::PROPERTY,
                                                          std::string(sort_text::SUGGESTED_CLASS_MEMBERS), name,
                                                          std::nullopt, GetTypeSig(node)));
        }
        if (node->IsClassDeclaration()) {
            GetClassDeclarationCompletion(node, completions);
        }
        if (node->IsMethodDefinition()) {
            name = GetMethodDefinitionName(node);
            auto completionName = BuildFunctionCompletionName(name, node->AsMethodDefinition()->Function());
            if (completionName.empty()) {
                completionName = name;
            }
            completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::METHOD,
                                                          std::string(sort_text::CLASS_MEMBER_SNIPPETS), name + "()",
                                                          std::nullopt, GetTypeSig(node)));
        }
        if (node->IsTSInterfaceDeclaration()) {
            completions.emplace_back(lsp::CompletionEntry(GetClassPropertyName(node), CompletionEntryKind::INTERFACE,
                                                          std::string(sort_text::SUGGESTED_CLASS_MEMBERS)));
        }
    }
    return completions;
}

static const ir::ClassDefinition *GetEnclosingClassDefinition(const ir::AstNode *node)
{
    auto *current = node;
    while (current != nullptr) {
        if (current->IsClassDefinition()) {
            return current->AsClassDefinition();
        }
        if (current->IsClassDeclaration()) {
            return current->AsClassDeclaration()->Definition();
        }
        current = current->Parent();
    }
    return nullptr;
}

static const ir::ClassDefinition *ResolveDirectBaseClass(const ir::ClassDefinition *classDef)
{
    if (classDef == nullptr || classDef->Super() == nullptr) {
        return nullptr;
    }

    auto *ident = GetIdentifierFromSuper(const_cast<ir::Expression *>(classDef->Super()));
    if (ident == nullptr) {
        return nullptr;
    }

    auto decls = GetDefinitionFromIdentifier(ident);
    for (auto *decl : decls) {
        if (decl != nullptr && decl->IsClassDefinition()) {
            return decl->AsClassDefinition();
        }
    }
    return nullptr;
}

static bool IsSameOrDerivedClass(const ir::ClassDefinition *candidate, const ir::ClassDefinition *base)
{
    if (candidate == nullptr || base == nullptr) {
        return false;
    }
    if (candidate == base) {
        return true;
    }

    const ir::ClassDefinition *current = candidate;
    std::unordered_set<const ir::ClassDefinition *> visited;
    while (current != nullptr && visited.insert(current).second) {
        const ir::ClassDefinition *next = ResolveDirectBaseClass(current);
        if (next == nullptr) {
            return false;
        }
        if (next == base) {
            return true;
        }
        current = next;
    }
    return false;
}

std::vector<CompletionEntry> GetEntriesForTSInterfaceDeclaration(
    const std::vector<ark::es2panda::ir::AstNode *> &propertyNodes)
{
    if (propertyNodes.empty()) {
        return {};
    }
    std::vector<CompletionEntry> completions;
    completions.reserve(propertyNodes.size());
    std::string name;
    for (auto node : propertyNodes) {
        if (auto *interfaceProperty = GetInterfacePropertyFromMethod(node); interfaceProperty != nullptr) {
            name = GetClassPropertyName(interfaceProperty);
            auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(interfaceProperty));
            completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::PROPERTY,
                                                          std::string(sort_text::CLASS_MEMBER_SNIPPETS), name,
                                                          std::nullopt, GetTypeSig(interfaceProperty)));
            continue;
        }
        if (node->IsMethodDefinition()) {
            auto *method = node->AsMethodDefinition();
            if (method->Function()->IsInterfaceProperty()) {
                // The getter above restores the source property; do not expose its lowered setter overload as a method.
                continue;
            }
            name = GetMethodDefinitionName(node);
            auto completionName = BuildFunctionCompletionName(name, method->Function());
            if (completionName.empty()) {
                completionName = name;
            }
            if (method->IsGetter() || method->IsSetter()) {
                // Each of properties in interface no need to add '()'
                completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::METHOD,
                                                              std::string(sort_text::CLASS_MEMBER_SNIPPETS), name,
                                                              std::nullopt, GetTypeSig(node)));
            } else {
                completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::METHOD,
                                                              std::string(sort_text::CLASS_MEMBER_SNIPPETS),
                                                              name + "()", std::nullopt, GetTypeSig(node)));
            }
            continue;
        }
        if (node->IsClassProperty()) {
            name = GetClassPropertyName(node);
            auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(node));
            completions.emplace_back(lsp::CompletionEntry(completionName, CompletionEntryKind::PROPERTY,
                                                          std::string(sort_text::CLASS_MEMBER_SNIPPETS), name,
                                                          std::nullopt, GetTypeSig(node)));
        }
    }
    return completions;
}

std::vector<CompletionEntry> GetEntriesForEnumDeclaration(
    const std::vector<ark::es2panda::ir::AstNode *> &qualifiedMembers)
{
    if (qualifiedMembers.empty()) {
        return {};
    }
    std::vector<CompletionEntry> completions;
    completions.reserve(qualifiedMembers.size());
    std::string name;
    for (auto member : qualifiedMembers) {
        name = GetEnumMemberName(member);
        completions.emplace_back(lsp::CompletionEntry(name, CompletionEntryKind::ENUM_MEMBER,
                                                      std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT),
                                                      name));
    }

    return completions;
}

static void AddClassCompletion(ir::Statement *stmt, const std::string &triggerWord,
                               std::vector<CompletionEntry> &completions)
{
    std::string name = stmt->AsClassDeclaration()->Definition()->Ident()->Name().Mutf8();
    if (StartsWithIgnoreCase(name, triggerWord)) {
        completions.emplace_back(name, CompletionEntryKind::CLASS,
                                 std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT), name);
    }
}

static void AddInterfaceCompletion(ir::Statement *stmt, const std::string &triggerWord,
                                   std::vector<CompletionEntry> &completions)
{
    std::string name = stmt->AsTSInterfaceDeclaration()->Id()->Name().Mutf8();
    if (StartsWithIgnoreCase(name, triggerWord)) {
        completions.emplace_back(name, CompletionEntryKind::INTERFACE,
                                 std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT), name);
    }
}

static void AddModuleCompletion(ir::Statement *stmt, const std::string &triggerWord,
                                std::vector<CompletionEntry> &completions)
{
    if (!stmt->AsTSModuleDeclaration()->Name()->IsIdentifier()) {
        return;
    }
    std::string name = stmt->AsTSModuleDeclaration()->Name()->AsIdentifier()->Name().Mutf8();
    if (StartsWithIgnoreCase(name, triggerWord)) {
        completions.emplace_back(name, CompletionEntryKind::MODULE,
                                 std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT), name);
    }
}

static void AddVariableCompletion(ir::Statement *stmt, const std::string &triggerWord,
                                  std::vector<CompletionEntry> &completions)
{
    for (auto *declarator : stmt->AsVariableDeclaration()->Declarators()) {
        if (!declarator->Id()->IsIdentifier()) {
            continue;
        }
        std::string name = declarator->Id()->AsIdentifier()->Name().Mutf8();
        if (!StartsWithIgnoreCase(name, triggerWord)) {
            continue;
        }
        auto kind = stmt->AsVariableDeclaration()->Kind() == ir::VariableDeclaration::VariableDeclarationKind::CONST
                        ? CompletionEntryKind::CONSTANT
                        : CompletionEntryKind::VARIABLE;
        auto completionName =
            BuildValueCompletionName(name, GetTypeTextForCompletion(declarator->Id()->AsIdentifier()->TypeAnnotation(),
                                                                    declarator->Id()->AsIdentifier()->TsType()));
        completions.emplace_back(completionName, kind, std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT),
                                 name);
    }
}

static void AddFunctionCompletion(ir::Statement *stmt, const std::string &triggerWord,
                                  std::vector<CompletionEntry> &completions)
{
    auto *func = stmt->AsFunctionDeclaration()->Function();
    if (func == nullptr || func->Id() == nullptr) {
        return;
    }
    std::string functionName = func->Id()->Name().Mutf8();
    if (StartsWithIgnoreCase(functionName, triggerWord)) {
        std::string completionName = BuildFunctionCompletionName(functionName, func);
        completions.emplace_back(completionName, CompletionEntryKind::FUNCTION,
                                 std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT), functionName + "()");
    }
}

static CompletionEntry BuildNamespaceExportCompletion(const checker::VisibleExportEntry &exportEntry)
{
    const auto &name = exportEntry.exportedName;
    const auto sortText = std::string(sort_text::MEMBER_DECLARED_BY_SPREAD_ASSIGNMENT);
    if (exportEntry.entry.surface.program != nullptr) {
        return CompletionEntry(name, CompletionEntryKind::MODULE, sortText, name);
    }

    auto *variable = exportEntry.entry.variable;
    auto *declaration = variable == nullptr ? nullptr : variable->Declaration();
    auto *node = declaration == nullptr ? nullptr : const_cast<ir::AstNode *>(declaration->Node());
    if (node == nullptr) {
        return CompletionEntry(name, CompletionEntryKind::PROPERTY, sortText, name);
    }
    if (node->IsIdentifier() && node->Parent() != nullptr && node->Parent()->IsVariableDeclarator()) {
        node = node->Parent();
    }
    auto kind = GetExportDeclarationCompletionKind(node);
    if (node->IsVariableDeclarator()) {
        auto *id = node->AsVariableDeclarator()->Id();
        auto *ident = id != nullptr && id->IsIdentifier() ? id->AsIdentifier() : nullptr;
        auto typeText = ident == nullptr ? "" : GetTypeTextForCompletion(ident->TypeAnnotation(), ident->TsType());
        return CompletionEntry(BuildValueCompletionName(name, typeText), kind, sortText, name);
    }
    if (node->IsFunctionDeclaration()) {
        auto *func = node->AsFunctionDeclaration()->Function();
        return CompletionEntry(BuildFunctionCompletionName(name, func), kind, sortText, name + "()");
    }
    if (node->IsMethodDefinition()) {
        auto *func = node->AsMethodDefinition()->Function();
        return CompletionEntry(BuildFunctionCompletionName(name, func), kind, sortText, name + "()", std::nullopt,
                               GetTypeSig(node));
    }
    if (node->IsClassProperty()) {
        return CompletionEntry(BuildValueCompletionName(name, GetDeclTypeForCompletion(node)), kind, sortText, name,
                               std::nullopt, GetTypeSig(node));
    }
    if (node->IsOverloadDeclaration()) {
        return CompletionEntry(name + "()", kind, sortText, name + "()");
    }
    return CompletionEntry(name, kind, sortText, name);
}

static CompletionEntry BuildImportExportCompletion(const checker::VisibleExportEntry &exportEntry)
{
    auto entry = BuildNamespaceExportCompletion(exportEntry);
    return CompletionEntry(entry.GetName(), entry.GetCompletionKind(), std::string(sort_text::GLOBALS_OR_KEYWORDS),
                           exportEntry.exportedName, entry.GetCompletionEntryData(), entry.GetTypeSig(),
                           entry.GetHasAction());
}

static std::string GetImportCompletionExportedName(const CompletionEntry &entry)
{
    if (StartsWith(entry.GetInsertText(), "default as ")) {
        return entry.GetName();
    }
    return entry.GetInsertText().empty() ? entry.GetName() : entry.GetInsertText();
}

static checker::ExportClosureResolver *GetNavigationExportClosureResolver(es2panda_Context *context)
{
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *checker = ctx == nullptr || ctx->GetChecker() == nullptr ? nullptr : ctx->GetChecker()->AsETSChecker();
    return checker == nullptr ? nullptr : checker->GetNavigationExportClosureResolver();
}

static std::vector<CompletionEntry> GetImportExportCompletions(parser::Program *program, const std::string &prefix,
                                                               const std::unordered_set<std::string> &hasImported,
                                                               checker::ExportClosureResolver *resolver)
{
    if (resolver == nullptr) {
        checker::ExportClosureResolver fallbackResolver(program->Allocator(), nullptr);
        return GetImportExportCompletions(program, prefix, hasImported, &fallbackResolver);
    }
    auto exports = resolver->GetVisibleNamespaceExports(resolver->GetSurface(program));
    std::vector<CompletionEntry> completions;
    completions.reserve(exports.size() + 1U);
    std::unordered_set<std::string> seen;
    for (const auto &exportEntry : exports) {
        if (hasImported.count(exportEntry.exportedName) != 0U || !seen.insert(exportEntry.exportedName).second) {
            continue;
        }
        if (prefix.empty() || exportEntry.exportedName.compare(0, prefix.length(), prefix) == 0) {
            completions.emplace_back(BuildImportExportCompletion(exportEntry));
        }
    }
    for (auto &entry : GetExportsFromProgram(program, prefix, true)) {
        auto exportedName = GetImportCompletionExportedName(entry);
        if (!exportedName.empty() && hasImported.count(exportedName) == 0U && seen.insert(exportedName).second) {
            completions.emplace_back(std::move(entry));
        }
    }
    return completions;
}

static std::optional<std::vector<CompletionEntry>> GetNamespaceExportCompletions(
    ir::Identifier *receiver, const std::string &triggerWord, checker::ExportClosureResolver *resolver)
{
    auto *type = receiver->Variable() == nullptr ? receiver->TsType() : receiver->Variable()->TsType();
    if (type == nullptr || !type->IsETSObjectType() || !type->AsETSObjectType()->HasExportSurface()) {
        return std::nullopt;
    }

    auto surface = type->AsETSObjectType()->ExportSurface();
    if (surface.program == nullptr) {
        return std::vector<CompletionEntry> {};
    }
    if (resolver == nullptr) {
        checker::ExportClosureResolver fallbackResolver(surface.program->Allocator(), nullptr);
        return GetNamespaceExportCompletions(receiver, triggerWord, &fallbackResolver);
    }
    auto exports = resolver->GetVisibleNamespaceExports(surface);
    std::vector<CompletionEntry> completions;
    completions.reserve(exports.size());
    for (const auto &exportEntry : exports) {
        if (StartsWithIgnoreCase(exportEntry.exportedName, triggerWord)) {
            completions.emplace_back(BuildNamespaceExportCompletion(exportEntry));
        }
    }
    return completions;
}

static void AddCompletionFromStatement(ir::Statement *stmt, const std::string &triggerWord,
                                       std::vector<CompletionEntry> &completions)
{
    if (!stmt->IsExported()) {
        return;
    }

    if (stmt->IsClassDeclaration()) {
        AddClassCompletion(stmt, triggerWord, completions);
    } else if (stmt->IsTSInterfaceDeclaration()) {
        AddInterfaceCompletion(stmt, triggerWord, completions);
    } else if (stmt->IsTSModuleDeclaration()) {
        AddModuleCompletion(stmt, triggerWord, completions);
    } else if (stmt->IsVariableDeclaration()) {
        AddVariableCompletion(stmt, triggerWord, completions);
    } else if (stmt->IsFunctionDeclaration()) {
        AddFunctionCompletion(stmt, triggerWord, completions);
    }
}

std::vector<CompletionEntry> GetCompletionFromTSModuleDeclaration(ir::TSModuleDeclaration *decl,
                                                                  const std::string &triggerWord)
{
    std::vector<CompletionEntry> completions;
    auto *body = decl->Body();
    if (body == nullptr) {
        return completions;
    }

    if (!body->IsTSModuleBlock()) {
        return completions;
    }

    for (auto *stmt : body->AsTSModuleBlock()->Statements()) {
        AddCompletionFromStatement(stmt, triggerWord, completions);
    }
    return completions;
}

ir::AstNode *GetIdentifierFromSuper(ir::AstNode *super)
{
    if (super == nullptr || !super->IsETSTypeReference()) {
        return nullptr;
    }
    auto part = super->AsETSTypeReference()->Part();
    if (part == nullptr || !part->IsETSTypeReferencePart()) {
        return nullptr;
    }
    return part->AsETSTypeReferencePart()->Name();
}

std::vector<CompletionEntry> GetCompletionFromClassDefinition(ir::ClassDefinition *decl, const std::string &triggerWord,
                                                              bool isStatic,
                                                              const ir::ClassDefinition *accessClass = nullptr)
{
    // After enum refactoring, enum declaration is transformed to a class declaration
    if (compiler::ClassDefinitionIsEnumTransformed(decl)) {
        if (decl->AsClassDefinition()->OrigEnumDecl() == nullptr) {
            return {};
        }
        auto members = decl->AsClassDefinition()->OrigEnumDecl()->AsTSEnumDeclaration()->Members();
        auto qualifiedMembers = FilterFromEnumMember(members, triggerWord);
        return GetEntriesForEnumDeclaration(qualifiedMembers);
    }
    auto bodyNodes = decl->Body();
    std::vector<CompletionEntry> extendCompletions;
    auto super = decl->Super();
    if (super != nullptr) {
        auto ident = GetIdentifierFromSuper(super);
        if (ident != nullptr) {
            auto decls = GetDefinitionFromIdentifier(ident);
            for (auto superDecl : decls) {
                auto superItems = GetCompletionsForDeclaration(superDecl, triggerWord, isStatic, accessClass);
                extendCompletions.insert(extendCompletions.end(), superItems.begin(), superItems.end());
            }
        }
    }
    auto propertyNodes = FilterFromBody(bodyNodes, triggerWord, isStatic);
    const bool includePrivateMembers = accessClass != nullptr && accessClass == decl;
    const bool includeProtectedMembers = IsSameOrDerivedClass(accessClass, decl);
    auto res = GetEntriesForClassDeclaration(propertyNodes, includePrivateMembers, includeProtectedMembers);
    res.insert(res.end(), extendCompletions.begin(), extendCompletions.end());
    return res;
}

ir::AstNode *GetIdentifierFromTSInterfaceHeritage(ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }
    ir::AstNode *expr = nullptr;
    if (node->IsTSInterfaceHeritage()) {
        expr = node->AsTSInterfaceHeritage()->Expr();
    } else if (node->IsTSClassImplements()) {
        expr = node->AsTSClassImplements()->Expr();
    } else {
        return nullptr;
    }
    if (expr == nullptr) {
        return nullptr;
    }
    auto part = expr->AsETSTypeReference()->Part();
    if (part == nullptr) {
        return nullptr;
    }
    return part->AsETSTypeReferencePart()->Name();
}

std::vector<CompletionEntry> GetCompletionFromTSInterfaceDeclaration(ir::TSInterfaceDeclaration *decl,
                                                                     const std::string &triggerWord)
{
    std::vector<CompletionEntry> completions;
    auto body = decl->AsTSInterfaceDeclaration()->Body();
    if (body == nullptr) {
        return {};
    }
    auto bodies = body->Body();
    std::vector<CompletionEntry> extendCompletions;
    auto extends = decl->AsTSInterfaceDeclaration()->Extends();
    for (auto extend : extends) {
        auto ident = GetIdentifierFromTSInterfaceHeritage(extend);
        if (ident != nullptr && ident->IsIdentifier()) {
            auto extendInterf = compiler::DeclarationFromIdentifier(ident->AsIdentifier());
            if (extendInterf == nullptr) {
                continue;
            }
            auto extendCom =
                extendInterf->IsTSInterfaceDeclaration()
                    ? GetCompletionFromTSInterfaceDeclaration(extendInterf->AsTSInterfaceDeclaration(), triggerWord)
                    : completions;
            extendCompletions.insert(extendCompletions.end(), extendCom.begin(), extendCom.end());
        }
    }
    auto qualifiedBodies = FilterFromInterfaceBody(bodies, triggerWord);
    auto res = GetEntriesForTSInterfaceDeclaration(qualifiedBodies);
    res.insert(res.end(), extendCompletions.begin(), extendCompletions.end());
    return res;
}

ir::AstNode *GetDefinitionOfThisExpression(ir::AstNode *preNode)
{
    if (preNode == nullptr || (!preNode->IsThisExpression() && !preNode->IsTSThisType())) {
        return nullptr;
    }
    while (preNode->Parent() != nullptr) {
        preNode = preNode->Parent();
        // class and namespace
        if (preNode->IsClassDeclaration() && IsDefinedClassOrStruct(preNode)) {
            return preNode->AsClassDeclaration()->Definition();
        }
        if (preNode->IsETSStructDeclaration() && IsDefinedClassOrStruct(preNode)) {
            return preNode->AsETSStructDeclaration()->Definition();
        }
        if (preNode->IsTSInterfaceDeclaration()) {
            return preNode;
        }
    }
    return nullptr;
}

ir::AstNode *GetIdentifierOfThisExpression(ir::AstNode *preNode)
{
    if (preNode == nullptr || (!preNode->IsThisExpression() && !preNode->IsTSThisType())) {
        return nullptr;
    }
    auto def = GetDefinitionOfThisExpression(preNode);
    if (def->IsClassDefinition()) {
        return def->AsClassDefinition()->Ident();
    }
    if (def->IsTSInterfaceDeclaration()) {
        return def->AsTSInterfaceDeclaration()->Id();
    }
    return nullptr;
}

std::vector<CompletionEntry> GetCompletionFromMethodDefinition(ir::MethodDefinition *decl,
                                                               const std::string &triggerWord)
{
    auto value = decl->AsMethodDefinition()->Value();
    if (value == nullptr || !value->IsFunctionExpression()) {
        return {};
    }
    auto func = value->AsFunctionExpression()->Function();
    if (func == nullptr || func->ReturnTypeAnnotation() == nullptr) {
        return {};
    }
    auto returnType = func->ReturnTypeAnnotation();
    if (returnType->IsTSThisType()) {
        auto ident = GetIdentifierOfThisExpression(returnType);
        if (ident == nullptr || !ident->IsIdentifier()) {
            return {};
        }
        return GetPropertyCompletions(reinterpret_cast<ir::AstNode *>(ident), triggerWord);
    }
    if (returnType->IsETSTypeReference()) {
        auto expr = returnType->AsETSTypeReference()->Part()->Name();
        if (expr == nullptr || !expr->IsIdentifier()) {
            return {};
        }
        return GetPropertyCompletions(reinterpret_cast<ir::AstNode *>(expr), triggerWord);
    }
    return {};
}

ir::AstNode *GetIndentifierFromCallExpression(ir::AstNode *node)
{
    if (node == nullptr) {
        return nullptr;
    }
    if (!node->IsCallExpression() && !node->IsMemberExpression()) {
        return nullptr;
    }
    auto callee = node;
    if (node->IsCallExpression()) {
        callee = node->AsCallExpression()->Callee();
    }
    if (callee->IsIdentifier()) {
        return callee;
    }
    if (callee == nullptr || !callee->IsMemberExpression()) {
        return nullptr;
    }
    return callee->AsMemberExpression()->Property();
}

util::StringView GetNameFromDefinition(ir::AstNode *preNode)
{
    if (preNode == nullptr || !preNode->IsClassDefinition()) {
        return "";
    }
    auto ident = preNode->AsClassDefinition()->Ident();
    if (ident == nullptr) {
        return "";
    }
    return ident->Name();
}

bool IsDeclarationNameDefined(util::StringView name)
{
    static const std::unordered_set<util::StringView> IGNORED_NAMES = {"ETSGLOBAL"};
    return IGNORED_NAMES.find(name) == IGNORED_NAMES.end();
}

bool IsDefinedClassOrStruct(ir::AstNode *preNode)
{
    if (preNode == nullptr) {
        return false;
    }
    if (!preNode->IsClassDeclaration() && !preNode->IsETSStructDeclaration()) {
        return false;
    }
    if (preNode->IsClassDeclaration()) {
        return IsDeclarationNameDefined(GetNameFromDefinition(preNode->AsClassDeclaration()->Definition()));
    }
    if (preNode->IsETSStructDeclaration()) {
        return IsDeclarationNameDefined(GetNameFromDefinition(preNode->AsETSStructDeclaration()->Definition()));
    }
    return false;
}

std::vector<CompletionEntry> GetCompletionFromThisExpression(ir::AstNode *preNode, const std::string &triggerWord)
{
    if (preNode == nullptr || !preNode->IsThisExpression()) {
        return {};
    }
    auto def = GetDefinitionOfThisExpression(preNode);
    if (def == nullptr) {
        return {};
    }
    if (def->IsClassDefinition()) {
        auto *defClass = def->AsClassDefinition();
        return GetCompletionFromClassDefinition(defClass, triggerWord, false, defClass);
    }
    if (def->IsTSInterfaceDeclaration()) {
        return GetCompletionFromTSInterfaceDeclaration(def->AsTSInterfaceDeclaration(), triggerWord);
    }
    return {};
}

std::vector<CompletionEntry> GetCompletionsForDeclaration(ir::AstNode *decl, const std::string &triggerWord,
                                                          bool isStatic, const ir::ClassDefinition *accessClass)
{
    decl = UnwrapDeclarationDefinition(decl);
    if (decl == nullptr) {
        return {};
    }
    if (decl->IsMethodDefinition()) {
        return GetCompletionFromMethodDefinition(decl->AsMethodDefinition(), triggerWord);
    }
    if (decl->IsTSInterfaceDeclaration()) {
        return GetCompletionFromTSInterfaceDeclaration(decl->AsTSInterfaceDeclaration(), triggerWord);
    }
    if (decl->IsClassDefinition()) {
        return GetCompletionFromClassDefinition(decl->AsClassDefinition(), triggerWord, isStatic, accessClass);
    }
    if (decl->IsTSModuleDeclaration()) {
        return GetCompletionFromTSModuleDeclaration(decl->AsTSModuleDeclaration(), triggerWord);
    }
    return {};
}

void IntersectCompletions(std::vector<CompletionEntry> &completions, const std::vector<CompletionEntry> &currentItems)
{
    auto it = std::remove_if(completions.begin(), completions.end(), [&currentItems](const CompletionEntry &existing) {
        auto compare = [&existing](const CompletionEntry &current) {
            if (existing.GetCompletionKind() == CompletionEntryKind::METHOD &&
                current.GetCompletionKind() == CompletionEntryKind::METHOD) {
                return existing.GetInsertText() == current.GetInsertText() &&
                       existing.GetTypeSig() == current.GetTypeSig();
            }
            return existing.GetName() == current.GetName() &&
                   existing.GetCompletionKind() == current.GetCompletionKind() &&
                   existing.GetTypeSig() == current.GetTypeSig();
        };
        return std::find_if(currentItems.begin(), currentItems.end(), compare) == currentItems.end();
    });
    completions.erase(it, completions.end());
}

static bool IsStaticContext(ir::AstNode *node)
{
    if (node == nullptr || !node->IsIdentifier()) {
        return false;
    }
    auto var = node->AsIdentifier()->Variable();
    if (var == nullptr) {
        return false;
    }
    auto decl = var->Declaration();
    if (decl == nullptr) {
        return false;
    }
    auto defNode = decl->Node();
    if (defNode == nullptr) {
        return false;
    }
    return defNode->IsClassDeclaration() || defNode->IsClassDefinition() || defNode->IsTSModuleDeclaration() ||
           defNode->IsTSEnumDeclaration() || defNode->IsTSInterfaceDeclaration();
}

std::vector<CompletionEntry> GetPropertyCompletions(ir::AstNode *preNode, const std::string &triggerWord)
{
    return GetPropertyCompletionsImpl(preNode, triggerWord, std::nullopt, nullptr);
}

static ir::AstNode *NormalizePropertyCompletionReceiver(ir::AstNode *preNode)
{
    if (preNode == nullptr) {
        return nullptr;
    }
    if (preNode->IsCallExpression() || preNode->IsMemberExpression()) {
        preNode = GetIndentifierFromCallExpression(preNode);
    }
    if (preNode != nullptr && preNode->IsNewExpression()) {
        auto *callee = preNode->AsNewExpression()->Callee();
        preNode = callee == nullptr ? nullptr : const_cast<ir::Expression *>(callee);
    }
    if (preNode != nullptr && preNode->IsETSNewClassInstanceExpression()) {
        preNode = preNode->AsETSNewClassInstanceExpression()->GetTypeRef();
    }
    if (preNode != nullptr && preNode->IsETSTypeReference()) {
        auto *part = preNode->AsETSTypeReference()->Part();
        preNode = part == nullptr ? nullptr : part->Name();
    }
    if (preNode != nullptr && preNode->IsETSTypeReferencePart()) {
        preNode = preNode->AsETSTypeReferencePart()->Name();
    }
    if (preNode != nullptr && preNode->IsTSQualifiedName()) {
        auto *qualifiedName = preNode->AsTSQualifiedName();
        auto *right = qualifiedName->Right();
        if (right != nullptr && !GetDefinitionFromIdentifier(right).empty()) {
            preNode = right;
        } else {
            preNode = qualifiedName->Left();
        }
    }
    return preNode;
}

static std::vector<CompletionEntry> CollectCompletionsFromDecls(const std::vector<ir::AstNode *> &decls,
                                                                const std::string &triggerWord, bool isStatic,
                                                                const ir::ClassDefinition *accessClass)
{
    std::vector<CompletionEntry> completions;
    bool isFirst = true;
    for (auto *decl : decls) {
        auto currentItems = GetCompletionsForDeclaration(decl, triggerWord, isStatic, accessClass);
        if (isFirst) {
            completions = std::move(currentItems);
            isFirst = false;
        } else {
            IntersectCompletions(completions, currentItems);
        }
        if (completions.empty()) {
            return {};
        }
    }
    return completions;
}

static std::vector<CompletionEntry> GetPropertyCompletionsImpl(ir::AstNode *preNode, const std::string &triggerWord,
                                                               std::optional<bool> staticContextOverride,
                                                               checker::ExportClosureResolver *resolver)
{
    preNode = NormalizePropertyCompletionReceiver(preNode);
    if (preNode == nullptr) {
        return {};
    }
    if (preNode->IsThisExpression()) {
        return GetCompletionFromThisExpression(preNode, triggerWord);
    }
    if (!preNode->IsIdentifier()) {
        return {};
    }

    if (auto namespaceCompletions = GetNamespaceExportCompletions(preNode->AsIdentifier(), triggerWord, resolver);
        namespaceCompletions.has_value()) {
        return std::move(namespaceCompletions.value());
    }

    auto decls = GetDefinitionFromIdentifier(preNode);
    if (decls.empty()) {
        return {};
    }

    bool isStatic = staticContextOverride.has_value() ? staticContextOverride.value() : IsStaticContext(preNode);
    const bool isDirectMemberReceiver = preNode->Parent() != nullptr && preNode->Parent()->IsMemberExpression() &&
                                        preNode->Parent()->AsMemberExpression()->Object() == preNode;
    const bool isTypeOnlyReceiver = std::all_of(decls.begin(), decls.end(), [](const ir::AstNode *decl) {
        return decl != nullptr && (decl->IsTSInterfaceDeclaration() || decl->IsTSTypeAliasDeclaration());
    });
    if (isDirectMemberReceiver && isStatic && isTypeOnlyReceiver) {
        return {};
    }
    auto *accessClass = GetEnclosingClassDefinition(preNode);
    return CollectCompletionsFromDecls(decls, triggerWord, isStatic, accessClass);
}

Request KeywordCompletionData(const std::string &input)
{
    return {
        CompletionDataKind::KEYWORDS,
        GetKeywordCompletions(input),
    };
}

static std::string GetKeyName(const ir::Expression *key)
{
    if (key != nullptr && key->IsIdentifier()) {
        return key->AsIdentifier()->ToString();
    }
    return "";
}

std::string GetDeclName(const ir::AstNode *decl)
{
    decl = UnwrapDeclarationDefinition(const_cast<ir::AstNode *>(decl));
    if (decl == nullptr) {
        return "";
    }
    switch (decl->Type()) {
        case ir::AstNodeType::IDENTIFIER:
            return GetKeyName(decl->AsIdentifier());
        case ir::AstNodeType::ETS_PARAMETER_EXPRESSION:
            return GetKeyName(decl->AsETSParameterExpression()->Ident());
        case ir::AstNodeType::METHOD_DEFINITION:
            return GetKeyName(decl->AsMethodDefinition()->Key());
        case ir::AstNodeType::CLASS_PROPERTY:
            return GetKeyName(decl->AsClassProperty()->Key());
        case ir::AstNodeType::CLASS_DEFINITION:
            return GetKeyName(decl->AsClassDefinition()->Ident());
        case ir::AstNodeType::TS_INTERFACE_DECLARATION:
            return GetKeyName(decl->AsTSInterfaceDeclaration()->Id());
        default:
            return "";
    }
}

struct DeclNameHash {
    size_t operator()(const ir::AstNode *node) const
    {
        static std::hash<std::string> strHasher;
        return strHasher(GetDeclName(node));
    }
};

struct DeclNameEqual {
    bool operator()(const ir::AstNode *lhs, const ir::AstNode *rhs) const
    {
        return GetDeclName(lhs) == GetDeclName(rhs);
    }
};

using DeclSet = std::unordered_set<ir::AstNode *, DeclNameHash, DeclNameEqual>;

bool IsGlobalVar(const ir::AstNode *node)
{
    return node != nullptr && node->IsClassProperty() && node->Parent() != nullptr &&
           node->Parent()->IsClassDefinition() && node->Parent()->AsClassDefinition()->IsGlobal();
}

bool IsNamespaceVar(const ir::AstNode *node)
{
    return node != nullptr && node->IsClassProperty() && node->Parent() != nullptr &&
           node->Parent()->IsClassDefinition() && node->Parent()->AsClassDefinition()->IsModule();
}

bool IsVariableOfKind(const ir::Identifier *node, ir::VariableDeclaration::VariableDeclarationKind kind)
{
    /** A VariableDeclaration statement:
     *  - type: VariableDeclaration
     *      - type: VariableDeclarator
     *      - id
     *          - type: Identifier
     *  - Declaration kind
     */
    return node->Parent() != nullptr &&  // try to get the VariableDeclarator
           node->Parent()->IsVariableDeclarator() &&
           node->Parent()->Parent() != nullptr &&  // try to get the VariableDeclaration
           node->Parent()->Parent()->IsVariableDeclaration() &&
           node->Parent()->Parent()->AsVariableDeclaration()->Kind() == kind;
}

bool IsConstVar(const ir::AstNode *node)
{
    if (!node->IsIdentifier()) {
        return false;
    }
    return IsVariableOfKind(node->AsIdentifier(), ir::VariableDeclaration::VariableDeclarationKind::CONST);
}

bool IsLetVar(const ir::AstNode *node)
{
    if (!node->IsIdentifier()) {
        return false;
    }
    return IsVariableOfKind(node->AsIdentifier(), ir::VariableDeclaration::VariableDeclarationKind::LET);
}

bool IsSyntheticStructClassDefinition(const ir::AstNode *node)
{
    return node != nullptr && node->IsClassDefinition() && node->AsClassDefinition()->IsFromStruct();
}

bool IsOrdinaryParameter(const ir::AstNode *node)
{
    return node != nullptr && node->IsETSParameterExpression() &&
           node->AsETSParameterExpression()->Ident() != nullptr &&
           !node->AsETSParameterExpression()->Ident()->IsReceiver();
}

bool IsValidDecl(const ir::AstNode *decl)
{
    return decl != nullptr && (NodeHasTokens(decl) || IsSyntheticStructClassDefinition(decl)) &&
           (decl->IsMethodDefinition() || IsLetVar(decl) || IsConstVar(decl) || IsGlobalVar(decl) ||
            IsNamespaceVar(decl) || decl->IsClassDefinition() || decl->IsTSInterfaceDeclaration() ||
            IsOrdinaryParameter(decl));
}

static void AddScopeDecl(DeclSet &decls, ir::AstNode *decl)
{
    if (decl == nullptr) {
        return;
    }
    if (!decl->IsVariableDeclaration()) {
        if (IsValidDecl(decl)) {
            decls.insert(decl);
        }
        return;
    }
    for (auto *declarator : decl->AsVariableDeclaration()->Declarators()) {
        auto *id = declarator == nullptr ? nullptr : declarator->Id();
        if (id != nullptr && id->IsIdentifier() && IsValidDecl(id)) {
            decls.insert(id);
        }
    }
}

CompletionEntry InitEntry(const ir::AstNode *decl)
{
    auto name = GetDeclName(decl);
    auto sortText = sort_text::GLOBALS_OR_KEYWORDS;
    auto kind = CompletionEntryKind::KEYWORD;
    auto insertText = name;
    if (decl->IsETSParameterExpression()) {
        kind = CompletionEntryKind::VARIABLE;
    } else if (IsLetVar(decl)) {
        kind = CompletionEntryKind::VARIABLE;
    } else if (IsConstVar(decl)) {
        kind = CompletionEntryKind::CONSTANT;
    } else if (IsNamespaceVar(decl)) {
        kind = decl->AsClassProperty()->IsConst() ? CompletionEntryKind::CONSTANT : CompletionEntryKind::VARIABLE;
    } else if (IsGlobalVar(decl)) {
        auto globalDefinition = decl->Parent()->AsClassDefinition();
        auto cctor = globalDefinition->FindChild([&globalDefinition](ir::AstNode *child) {
            return child->IsClassStaticBlock() && child->Parent()->IsClassDefinition() &&
                   child->Parent()->AsClassDefinition() == globalDefinition;
        });
        if (cctor == nullptr) {
            auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(decl));
            return CompletionEntry(completionName, CompletionEntryKind::CONSTANT, std::string(sortText), name);
        }
        auto found = cctor->FindChild([&name](ir::AstNode *child) {
            return child->IsAssignmentExpression() && child->AsAssignmentExpression()->Left()->IsIdentifier() &&
                   child->AsAssignmentExpression()->Left()->AsIdentifier()->ToString() == name;
        });
        if (found != nullptr && !decl->AsClassProperty()->IsConst()) {
            // let variable in global definition need to be assigned in _$init$_ method
            kind = CompletionEntryKind::VARIABLE;
        } else {
            kind = CompletionEntryKind::CONSTANT;
        }
    } else if (decl->IsMethodDefinition()) {
        kind = CompletionEntryKind::FUNCTION;
        auto completionName = BuildFunctionCompletionName(name, decl->AsMethodDefinition()->Function());
        if (!completionName.empty()) {
            name = std::move(completionName);
        }
        insertText.append("()");
    } else if (decl->IsClassDefinition()) {
        kind = decl->AsClassDefinition()->IsFromStruct() ? CompletionEntryKind::STRUCT : CompletionEntryKind::MODULE;
    }
    if (kind == CompletionEntryKind::VARIABLE || kind == CompletionEntryKind::CONSTANT) {
        auto completionName = BuildValueCompletionName(name, GetDeclTypeForCompletion(decl));
        if (!completionName.empty()) {
            name = std::move(completionName);
        }
    }
    return CompletionEntry(name, kind, std::string(sortText), insertText);
}

bool IsAnnotationBeginning(std::string sourceCode, size_t pos)
{
    return pos > 0 && pos <= sourceCode.size() && sourceCode.at(pos - 1) == '@';
}

static bool IsImportKeywordBoundaryChar(char ch)
{
    return std::isalnum(static_cast<unsigned char>(ch)) == 0 && ch != '_' && ch != '$';
}

// True when the position sits inside an import module specifier string, where a
// trailing '@' belongs to the module name (e.g. typing 'dynamic@' or '@') instead of
// starting an annotation.
bool IsInsideImportStringLiteral(std::string_view sourceCode, size_t pos)
{
    const auto lastNewline = sourceCode.rfind('\n', pos == 0 ? 0 : pos - 1);
    const auto lineStart = lastNewline == std::string_view::npos ? 0 : lastNewline + 1;
    // The line is examined through its end: the closing quote at or after the cursor must
    // stay visible, otherwise "inside the specifier" cannot be told from "at its end".
    const auto nextNewline = sourceCode.find('\n', pos);
    const auto lineEnd = nextNewline == std::string_view::npos ? sourceCode.size() : nextNewline;
    const auto line = sourceCode.substr(lineStart, lineEnd - lineStart);
    const auto cursor = pos - lineStart;
    if (cursor == 0) {
        return false;
    }
    constexpr size_t fromLen = 4U;
    size_t searchEnd = cursor;
    while (searchEnd > 0U) {
        const auto fromPos = line.rfind("from", searchEnd - 1U);
        if (fromPos == std::string_view::npos) {
            return false;
        }
        const bool leftOk = fromPos == 0 || IsImportKeywordBoundaryChar(line[fromPos - 1U]);
        const size_t afterFrom = fromPos + fromLen;
        const bool rightOk = afterFrom < cursor && (line[afterFrom] == ' ' || line[afterFrom] == '\t' ||
                                                    line[afterFrom] == '\'' || line[afterFrom] == '"');
        if (leftOk && rightOk) {
            size_t quote = afterFrom;
            while (quote < cursor && (line[quote] == ' ' || line[quote] == '\t')) {
                ++quote;
            }
            if (quote < cursor && (line[quote] == '\'' || line[quote] == '"')) {
                const auto closingQuote = line.find(line[quote], quote + 1U);
                return closingQuote == std::string_view::npos || cursor <= closingQuote;
            }
        }
        searchEnd = fromPos;
    }
    return false;
}

std::vector<CompletionEntry> GetCompletionFromPath(es2panda_Context *context, std::vector<CompletionEntry> &completions,
                                                   ir::ETSImportDeclaration *importDecl, ir::AstNode *node = nullptr,
                                                   bool isSelectiveImport = true)
{
    if (importDecl == nullptr || !importDecl->IsValid()) {
        return completions;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *program = ctx->parser->GetImportPathManager()->SearchResolved(importDecl->ImportInfo());
    if (program == nullptr) {
        return completions;
    }

    auto specifiers = importDecl->Specifiers();
    std::unordered_set<std::string> hasImported;
    bool hasDefaultImport = false;
    for (auto &specifier : specifiers) {
        if (specifier->IsImportSpecifier()) {
            auto name = specifier->AsImportSpecifier()->Imported()->Name();
            hasImported.emplace(name.Utf8());
        } else if (specifier->IsImportDefaultSpecifier() && (node == nullptr || node->Parent() != specifier)) {
            hasDefaultImport = true;
        }
    }

    std::string specStr;
    if (node != nullptr && node->IsIdentifier() && !node->AsIdentifier()->Name().Is(ERROR_LITERAL)) {
        specStr = node->AsIdentifier()->Name().Utf8();
    }

    auto ans = GetImportExportCompletions(program, specStr, hasImported, GetNavigationExportClosureResolver(context));
    for (auto &entry : ans) {
        const bool isDefaultImport = StartsWith(entry.GetInsertText(), "default as ");
        if (hasImported.count(entry.GetName()) == 0U && (!isDefaultImport || !hasDefaultImport)) {
            if (isSelectiveImport) {
                completions.emplace_back(std::move(entry));
                continue;
            }
            auto insertText = isDefaultImport ? entry.GetName() : "{ " + entry.GetInsertText() + " }";
            completions.emplace_back(entry.GetName(), entry.GetCompletionKind(), entry.GetSortText(), insertText,
                                     entry.GetCompletionEntryData(), entry.GetTypeSig(), entry.GetHasAction());
        }
    }
    return completions;
}

static bool IsSelectiveImportPosition(es2panda_Context *context, const ir::ETSImportDeclaration *importDecl, size_t pos)
{
    if (context == nullptr || importDecl == nullptr) {
        return false;
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    std::string sourceCode(ctx->parserProgram->SourceCode());
    auto start = importDecl->Start().index;
    if (start >= pos || pos > sourceCode.length()) {
        return false;
    }
    for (auto bracePos = sourceCode.find('{', start); bracePos < pos; bracePos = sourceCode.find('{', bracePos + 1)) {
        CommentRange commentRange;
        commentRange.pos_ = 0;
        commentRange.end_ = 0;
        commentRange.kind_ = CommentKind::SINGLE_LINE;
        GetRangeOfCommentFromContext(sourceCode, start, pos, bracePos, &commentRange);
        if (commentRange.pos_ == 0 && commentRange.end_ == 0) {
            return true;
        }
    }
    return false;
}

std::vector<CompletionEntry> GetImportStatementPathCompletions(std::vector<CompletionEntry> &completions,
                                                               fs::path &searchDir, std::string &prefix)
{
    if (!fs::exists(searchDir) || !fs::is_directory(searchDir)) {
        return completions;
    }
    for (const auto &entry : fs::directory_iterator(searchDir)) {
        std::string name = entry.path().stem().string();
        bool isPrefix = prefix.empty() || StartsWithIgnoreCase(name, prefix);
        if (IsDirectory(entry) && isPrefix) {
            completions.emplace_back(name, CompletionEntryKind::FOLDER, std::string(sort_text::GLOBALS_OR_KEYWORDS),
                                     name);
        } else if (IsRegularFile(entry) && IsImportableSourceFile(entry) && isPrefix) {
            completions.emplace_back(name, CompletionEntryKind::FILE, std::string(sort_text::GLOBALS_OR_KEYWORDS),
                                     name);
        }
    }
    return completions;
}

bool TryCompleteMissingFromKeyword(std::vector<CompletionEntry> &completions, ir::AstNode *node)
{
    auto parent = node->Parent();
    if (parent == nullptr || !parent->IsETSImportDeclaration()) {
        return false;
    }
    auto importDecl = parent->AsETSImportDeclaration();
    // When Source has a real range, the import path is already present
    // (e.g. `import {x} from 'f'`), so don't suggest `from` again.
    if (importDecl->Source()->Start().index != importDecl->Source()->End().index) {
        return false;
    }
    auto sourceStr = node->AsStringLiteral()->Str();
    std::string name = lexer::TokenToString(lexer::TokenType::KEYW_FROM);
    if (name.compare(0, sourceStr.Length(), sourceStr.Utf8()) == 0) {
        completions.emplace_back(name, CompletionEntryKind::KEYWORD, std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
    }
    return true;
}

// Matches a module specifier candidate against the typed import string and computes its
// insertText. When the user has already typed a separator ('.' or '/'), the IDE replaces
// only the segment after the last separator, so only specifiers sharing that prefix match
// and insertText carries the remaining suffix (avoiding doubled prefixes like
// '@ohos.@ohos.hilog' and invalid cross-prefix suggestions such as 'dynamic@ohos.hilog'
// under '@ohos.hi').
static std::optional<std::string> ResolveModuleSpecifierInsertText(std::string_view specifier,
                                                                   const std::string &importText)
{
    auto text = std::string(specifier);
    const auto sepPos = importText.find_last_of("./");
    if (sepPos == std::string::npos) {
        if (!ContainsIgnoreCase(text, importText)) {
            return std::nullopt;
        }
        return text;
    }
    const auto typedPrefix = importText.substr(0U, sepPos + 1U);
    if (!StartsWithIgnoreCase(text, typedPrefix)) {
        return std::nullopt;
    }
    auto suffix = text.substr(typedPrefix.size());
    const auto tailQuery = importText.substr(sepPos + 1U);
    if (!tailQuery.empty() && !ContainsIgnoreCase(suffix, tailQuery)) {
        return std::nullopt;
    }
    return suffix;
}

static std::string ExtractImportStringPrefix(const ir::StringLiteral *node, size_t pos)
{
    auto importText = node->ToString();
    const size_t contentStart = node->Start().index + 1U;
    if (pos >= contentStart && pos - contentStart < importText.size()) {
        importText.resize(pos - contentStart);
    }
    return importText;
}

// Module specifier suggestions inside an import statement string literal: module aliases
// registered by the arktsconfig 'paths' section and dependency specifiers from the
// 'dependencies' section are offered (e.g. 'library', '@ohos.hilog', 'dynamic@ohos.hilog').
// Relative path segments are completed by the IDE itself and are not covered here.
static std::vector<CompletionEntry> GetImportModuleSpecifierCompletions(const std::string &importText,
                                                                        const public_lib::Context *ctx)
{
    std::vector<CompletionEntry> completions;
    const auto *arkTsConfig = GetArkTsConfigOrNull(ctx);
    if (arkTsConfig == nullptr) {
        return completions;
    }
    std::unordered_set<std::string> seenSpecifiers;
    auto tryEmplace = [&completions, &seenSpecifiers, &importText](std::string_view specifier) {
        auto insertText = ResolveModuleSpecifierInsertText(specifier, importText);
        if (!insertText.has_value()) {
            return;
        }
        auto text = std::string(specifier);
        if (!seenSpecifiers.insert(text).second) {
            return;
        }
        completions.emplace_back(text, CompletionEntryKind::MODULE, std::string(sort_text::GLOBALS_OR_KEYWORDS),
                                 std::move(*insertText));
    };
    // SDK category modules (e.g. 'arkui.SymbolGlyphModifier') live under the SDK api
    // directory and are imported only by the SDK's own declarations; they are not part of
    // the user-facing module syntax and stay out of the suggestions. The standard library
    // aliases and project modules resolve outside the SDK api tree and remain visible.
    // An entry is internal when its resolved target sits under an api/ directory that
    // belongs to the SDK: a real install path, or - for the bindings test fixture layout
    // which mirrors the SDK tree without the install prefix - a category-qualified alias
    // (dotted name such as 'arkui.X'); project api/ modules keep single-segment names
    // and stay visible. Shared with IsImmutableSdkDeclFile in symbol_reference_index.cpp
    // - update both together.
    auto isSdkInternalModule = [](std::string_view alias, const std::vector<std::string> &targets) {
        if (alias.empty() || alias.front() == '@' || targets.empty()) {
            return false;
        }
        auto target = targets.front();
        std::replace(target.begin(), target.end(), '\\', '/');
        if (target.find("/api/") == std::string::npos) {
            return false;
        }
        static constexpr std::string_view SDK_INSTALL_ANCHOR = "/sdk/default/openharmony/ets/";
        if (target.find(SDK_INSTALL_ANCHOR) != std::string::npos) {
            return true;
        }
        return alias.find('.') != std::string_view::npos;
    };
    for (const auto &[alias, targets] : arkTsConfig->Paths()) {
        if (isSdkInternalModule(alias, targets)) {
            continue;
        }
        tryEmplace(alias);
    }
    for (const auto &[dependencyKey, moduleData] : arkTsConfig->Dependencies()) {
        tryEmplace(dependencyKey);
        // Build-system-format dependency items carry the import aliases ('@ohos.x' and
        // 'dynamic@ohos.x') alongside the 'dynamic/'-prefixed key.
        for (const auto &alias : moduleData.Alias()) {
            tryEmplace(alias);
        }
    }
    return completions;
}

std::vector<CompletionEntry> GetImportStatementCompletions(es2panda_Context *context, ir::AstNode *node, size_t pos)
{
    std::vector<CompletionEntry> completions;
    if (node->IsETSImportDeclaration()) {
        auto importDecl = node->AsETSImportDeclaration();
        auto source = GetCurrentTokenValueImpl(context, pos, importDecl);
        if (source.find('}') == std::string::npos) {
            return GetCompletionFromPath(context, completions, importDecl, nullptr,
                                         IsSelectiveImportPosition(context, importDecl, pos));
        }
        auto sourceStr = importDecl->Source()->Str();
        // Handle the input code "import {x} from " again reminder "from" keyword.
        if (sourceStr.Is(ERROR_LITERAL)) {
            return completions;
        }
        std::string name = lexer::TokenToString(lexer::TokenType::KEYW_FROM);
        // 1.If input code "import {x} ", the sourceStr is not "ERROR_LITERAL", it need to complete the "from" keyword.
        // 2.If input code "import {x} A" case, the "from" keyword should not be completed
        // because the prefix does not match.
        if (name.compare(0, sourceStr.Length(), sourceStr.Utf8()) != 0) {
            return completions;
        }
        completions.emplace_back(name, CompletionEntryKind::KEYWORD, std::string(sort_text::GLOBALS_OR_KEYWORDS), name);
    } else if (node->IsStringLiteral()) {
        if (TryCompleteMissingFromKeyword(completions, node)) {
            return completions;
        }
        auto ctx = reinterpret_cast<public_lib::Context *>(context);
        auto importText = ExtractImportStringPrefix(node->AsStringLiteral(), pos);
        auto filePath = ctx->sourceFile->filePath;
        fs::path baseDir = fs::path(filePath).parent_path();
        fs::path importPath(importText);
        fs::path normalized = NormalizePath(baseDir / importPath);
        std::string prefix = importPath.filename().string();
        fs::path searchDir = NormalizePath(baseDir / importPath.parent_path());
        // Determine whether the scene ends with '/' or './xx'
        if (!importText.empty() && importText.back() == '/') {
            searchDir = normalized;
            prefix.clear();
        }
        GetImportStatementPathCompletions(completions, searchDir, prefix);
        auto moduleSpecifiers = GetImportModuleSpecifierCompletions(importText, ctx);
        completions.insert(completions.end(), moduleSpecifiers.begin(), moduleSpecifiers.end());
        return completions;
    } else if (node->IsIdentifier()) {
        // Get completion of export var from import path
        auto parent = node->Parent();
        ir::ETSImportDeclaration *importDecl = nullptr;
        if (parent->IsETSImportDeclaration()) {
            importDecl = parent->AsETSImportDeclaration();
        } else if (parent->IsImportSpecifier() || parent->IsImportDefaultSpecifier() ||
                   parent->IsImportNamespaceSpecifier()) {
            importDecl = parent->Parent()->AsETSImportDeclaration();
        }
        return GetCompletionFromPath(context, completions, importDecl, node,
                                     IsSelectiveImportPosition(context, importDecl, pos));
    }
    return completions;
}

std::vector<CompletionEntry> GetAnnotationCompletions(es2panda_Context *context, size_t pos,
                                                      ir::AstNode *node = nullptr)
{
    std::vector<CompletionEntry> completions;
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto ast = ctx->parserProgram->Ast();
    auto importStatements = std::vector<ir::AstNode *>();
    auto annotationDeclarations = std::vector<ir::AstNode *>();
    for (auto &statement : ast->Statements()) {
        if (statement != nullptr && statement->IsETSImportDeclaration()) {
            importStatements.push_back(statement);
        }
        if (statement != nullptr && statement->Range().end.index < pos && statement->IsAnnotationDeclaration()) {
            annotationDeclarations.push_back(statement);
        }
    }
    auto addAnnotationCompletion = [&completions, &node](const std::string &name) {
        if (node == nullptr ||
            (node->IsIdentifier() && name.find(node->AsIdentifier()->Name().Utf8()) != std::string::npos)) {
            completions.emplace_back(name, CompletionEntryKind::ANNOTATION, std::string(sort_text::GLOBALS_OR_KEYWORDS),
                                     name);
        }
    };
    for (auto &import : importStatements) {
        auto specifiers = import->AsETSImportDeclaration()->Specifiers();
        for (auto &specifier : specifiers) {
            std::string localName;
            ir::AstNode *decl = nullptr;
            if (specifier->IsImportSpecifier()) {
                localName = std::string(specifier->AsImportSpecifier()->Local()->AsIdentifier()->Name());
                decl = compiler::DeclarationFromIdentifier(specifier->AsImportSpecifier()->Imported());
            } else if (specifier->IsImportDefaultSpecifier()) {
                localName = std::string(specifier->AsImportDefaultSpecifier()->Local()->AsIdentifier()->Name());
                decl = compiler::DeclarationFromIdentifier(specifier->AsImportDefaultSpecifier()->Local());
            }
            if (decl != nullptr && decl->IsAnnotationDeclaration()) {
                addAnnotationCompletion(localName);
            }
        }
    }
    for (auto &annotation : annotationDeclarations) {
        auto annotationName = std::string(annotation->AsAnnotationDeclaration()->GetBaseName()->Name());
        addAnnotationCompletion(annotationName);
    }
    return completions;
}

varbinder::Scope *NearestScope(const ir::AstNode *ast)
{
    // A same function in ets2panda/compiler/lowering/util.cpp is not suitable here
    // We modify it to let it find the right scope of class and interface
    while (ast != nullptr && !ast->IsScopeBearer()) {
        ast = ast->Parent();
        if (ast != nullptr && (ast->IsClassDefinition() || ast->IsTSInterfaceDeclaration())) {
            ast = ast->Parent();
        }
    }

    return ast == nullptr ? nullptr : ast->Scope();
}

void GetIdentifiersInScope(const varbinder::Scope *scope, std::vector<ir::AstNode *> &results)
{
    if (scope->Node() == nullptr) {
        return;
    }
    auto checkFunc = [scope](ir::AstNode *child) -> bool {
        return NodeHasTokens(child) && NearestScope(child) == scope && child->IsIdentifier();
    };
    FindAllChild(scope->Node(), checkFunc, results);
}

DeclSet GetDeclByScopePath(std::vector<varbinder::Scope *> &scopePath)
{
    DeclSet decls;
    for (auto scope : scopePath) {
        auto nodes = std::vector<ir::AstNode *>();
        GetIdentifiersInScope(scope, nodes);
        for (auto node : nodes) {
            auto decl = compiler::DeclarationFromIdentifier(node->AsIdentifier());
            AddScopeDecl(decls, decl);
        }
    }
    return decls;
}

std::vector<CompletionEntry> SortCompletionEntries(std::vector<CompletionEntry> &completions, std::string prefix)
{
    auto lowerPrefix = ToLowerCase(prefix);
    auto sort = [&lowerPrefix](const CompletionEntry &a, const CompletionEntry &b) -> bool {
        bool aPrefix = ToLowerCase(a.GetName()).find(lowerPrefix) == 0;
        bool bPrefix = ToLowerCase(b.GetName()).find(lowerPrefix) == 0;
        if (aPrefix != bPrefix) {
            return aPrefix;  // prefix match first
        }
        return false;  // keep original order
    };
    std::stable_sort(completions.begin(), completions.end(), sort);
    return completions;
}

static std::vector<CompletionEntry> GetCollectedApiCompletions(const std::string &prefix,
                                                               const std::unordered_set<std::string> &existingNames)
{
    std::vector<CompletionEntry> completions;
    auto lowerPrefix = ToLowerCase(prefix);
    // The same SDK symbol may be collected from several declarations (e.g. the interop
    // declaration visited more than once); entries sharing the module specifier produce the
    // same import statement, so only the first of each is kept.
    std::unordered_set<std::string> seenModuleSpecifiers;

    for (const auto &[name, infos] : g_externalApiCollects) {
        if (ToLowerCase(name).find(lowerPrefix) == std::string::npos ||
            existingNames.find(name) != existingNames.end()) {
            continue;
        }

        for (const auto &info : infos) {
            // The import declaration mirrors the module specifier of the import statement:
            // an alias for SDK components, e.g. '@ohos.hilog' or 'dynamic@ohos.hilog'.
            auto importDeclaration = NormalizeImportModulePath(info.importDeclaration);
            if (!seenModuleSpecifiers.insert(name + '\0' + importDeclaration).second) {
                continue;
            }
            completions.emplace_back(name, info.kind, std::string(sort_text::AUTO_IMPORT_SUGGESTIONS), info.insertText,
                                     CompletionEntryData(info.sourceFile, name, importDeclaration, info.insertText), "",
                                     true);
        }
    }

    return completions;
}

static CompletionEntryKind InferCompletionKindFromDeclType(ir::AstNodeType declType)
{
    switch (declType) {
        case ir::AstNodeType::FUNCTION_DECLARATION:
            return CompletionEntryKind::METHOD;
        case ir::AstNodeType::CLASS_DECLARATION:
            return CompletionEntryKind::CLASS;
        case ir::AstNodeType::TS_INTERFACE_DECLARATION:
            return CompletionEntryKind::INTERFACE;
        case ir::AstNodeType::TS_ENUM_DECLARATION:
            return CompletionEntryKind::ENUM;
        case ir::AstNodeType::TS_TYPE_ALIAS_DECLARATION:
            // Map type alias to INTERFACE (8) to comply with LSP 3.17 CompletionItemKind spec.
            return CompletionEntryKind::INTERFACE;
        case ir::AstNodeType::TS_MODULE_DECLARATION:
            return CompletionEntryKind::MODULE;
        case ir::AstNodeType::VARIABLE_DECLARATION:
            return CompletionEntryKind::VARIABLE;
        default:
            return CompletionEntryKind::VARIABLE;
    }
}

static std::vector<CompletionEntry> GetSymbolIndexedApiCompletions(const std::string &prefix, const char *fileName,
                                                                   const std::unordered_set<std::string> &existingNames,
                                                                   const ArkTsConfig *arkTsConfig)
{
    std::vector<CompletionEntry> completions;
    // A symbol exported from both the module source and its declaration file resolves to the
    // same module specifier; both definitions would produce identical import statements, so
    // only the first definition per (name, module specifier) pair is kept.
    std::unordered_set<std::string> seenModuleSpecifiers;
    const ArkTsConfigLookupCache lookupCache(arkTsConfig);
    auto defs = FindCompletionExportSymbolsByPrefix(prefix, fileName);
    for (const auto &def : defs) {
        auto modulePath = lookupCache.ComputeRelativeImportPath(fileName, def.fileName);
        if (modulePath.empty()) {
            continue;
        }
        auto kind = InferCompletionKindFromDeclType(def.declType);
        auto displayName = def.symbolName;
        if (kind == CompletionEntryKind::METHOD) {
            auto returnType = def.returnType.empty() ? std::string("void") : def.returnType;
            displayName = def.symbolName + "(): " + returnType;
        }
        if (existingNames.find(def.symbolName) != existingNames.end() ||
            existingNames.find(displayName) != existingNames.end() ||
            existingNames.find(def.symbolName + "()") != existingNames.end()) {
            continue;
        }
        std::vector<std::string> modulePaths {modulePath};
        if (IsSymbolExportedByModuleEntry(def.fileName, def.symbolName, lookupCache)) {
            auto moduleAlias = lookupCache.ComputeModuleImportPath(def.fileName);
            if (!moduleAlias.empty() && moduleAlias != modulePath) {
                modulePaths.push_back(std::move(moduleAlias));
            }
        }
        auto insertText = kind == CompletionEntryKind::METHOD ? def.symbolName + "()" : def.symbolName;
        for (const auto &path : modulePaths) {
            if (!seenModuleSpecifiers.insert(displayName + '\0' + path).second) {
                continue;
            }
            completions.emplace_back(displayName, kind, std::string(sort_text::AUTO_IMPORT_SUGGESTIONS), insertText,
                                     CompletionEntryData(def.fileName, def.symbolName, path, def.symbolName), "", true);
        }
    }
    return completions;
}

static std::string NormalizeCompletionMatchPrefix(const std::string &prefix)
{
    if (prefix.empty()) {
        return prefix;
    }
    size_t end = prefix.size();
    while (end > 0) {
        auto c = static_cast<unsigned char>(prefix[end - 1]);
        if (std::isalnum(c) != 0 || c == '_' || c == '$') {
            break;
        }
        --end;
    }
    size_t start = end;
    while (start > 0) {
        auto c = static_cast<unsigned char>(prefix[start - 1]);
        if (std::isalnum(c) == 0 && c != '_' && c != '$') {
            break;
        }
        --start;
    }
    if (start == end) {
        return prefix;
    }
    return prefix.substr(start, end - start);
}

static bool IsInsideTypeAnnotationNode(ir::AstNode *token, const ir::TypeNode *typeAnno)
{
    return token != nullptr && typeAnno != nullptr &&
           (typeAnno == token ||
            typeAnno->FindChild([token](ir::AstNode *child) { return child == token; }) != nullptr);
}

static bool IsTypeContextNode(ir::AstNode *token)
{
    if (token == nullptr) {
        return false;
    }
    for (auto *node = token; node != nullptr; node = node->Parent()) {
        if (node->IsETSParameterExpression() &&
            IsInsideTypeAnnotationNode(token, node->AsETSParameterExpression()->TypeAnnotation())) {
            return true;
        }
        if (node->IsClassProperty() && IsInsideTypeAnnotationNode(token, node->AsClassProperty()->TypeAnnotation())) {
            return true;
        }
        if (node->IsIdentifier() && IsInsideTypeAnnotationNode(token, node->AsIdentifier()->TypeAnnotation())) {
            return true;
        }
        if (node->IsScriptFunction() &&
            IsInsideTypeAnnotationNode(token, node->AsScriptFunction()->ReturnTypeAnnotation())) {
            return true;
        }
        if (node->IsTSTypeAliasDeclaration() &&
            IsInsideTypeAnnotationNode(token, node->AsTSTypeAliasDeclaration()->TypeAnnotation())) {
            return true;
        }
        if (node->IsTSPropertySignature() &&
            IsInsideTypeAnnotationNode(token, node->AsTSPropertySignature()->TypeAnnotation())) {
            return true;
        }
        if (node->IsTSTypeParameter()) {
            auto *param = node->AsTSTypeParameter();
            if (IsInsideTypeAnnotationNode(token, param->Constraint()) ||
                IsInsideTypeAnnotationNode(token, param->DefaultType())) {
                return true;
            }
        }
        if (node->IsTSInterfaceBody() || node->IsTSSignatureDeclaration()) {
            return true;
        }
    }
    return false;
}

static std::string GetCompletionMatchPrefixFromToken(ir::AstNode *precedingToken, const std::string &fallbackPrefix)
{
    auto normalizedFallback = NormalizeCompletionMatchPrefix(fallbackPrefix);
    if (!normalizedFallback.empty()) {
        return normalizedFallback;
    }
    if (precedingToken != nullptr && precedingToken->IsIdentifier()) {
        return std::string(precedingToken->AsIdentifier()->Name());
    }
    return normalizedFallback;
}

static void AppendTypeContextInterfaceCompletions(const DeclSet &decls, const std::string &matchPrefix,
                                                  std::vector<CompletionEntry> *completions)
{
    ES2PANDA_ASSERT(completions != nullptr);
    std::unordered_set<std::string> existingNames;
    existingNames.reserve(completions->size());
    for (const auto &entry : *completions) {
        existingNames.insert(entry.GetName());
    }
    for (auto decl : decls) {
        if (decl == nullptr || !decl->IsTSInterfaceDeclaration()) {
            continue;
        }
        auto name = GetDeclName(decl);
        static constexpr std::string_view SUFFIX = "Interface";
        if (name.size() < SUFFIX.size() || name.compare(name.size() - SUFFIX.size(), SUFFIX.size(), SUFFIX) != 0) {
            continue;
        }
        if (!ContainsIgnoreCase(name, matchPrefix) || existingNames.find(name) != existingNames.end()) {
            continue;
        }
        completions->emplace_back(name, CompletionEntryKind::KEYWORD, std::string(sort_text::SUGGESTED_CLASS_MEMBERS),
                                  name);
        existingNames.insert(name);
    }
}

static void AppendScopeDeclCompletions(const DeclSet &decls, const std::string &matchPrefix, bool inTypeContext,
                                       std::vector<CompletionEntry> *completions)
{
    ES2PANDA_ASSERT(completions != nullptr);
    for (auto decl : decls) {
        if (decl == nullptr || (!inTypeContext && decl->IsTSInterfaceDeclaration())) {
            continue;
        }
        auto entry = InitEntry(decl);
        if (!ContainsIgnoreCase(entry.GetName(), matchPrefix)) {
            continue;
        }
        entry = ProcessAutoImportForEntry(entry);
        completions->push_back(entry);
    }
}

static std::unordered_set<std::string> GetExistingCompletionNames(const std::vector<CompletionEntry> &completions)
{
    std::unordered_set<std::string> existingCompletionNames;
    existingCompletionNames.reserve(completions.size());
    for (const auto &entry : completions) {
        existingCompletionNames.insert(entry.GetName());
    }
    return existingCompletionNames;
}

static void AppendAutoImportCompletions(const std::string &prefix, const char *fileName, const ArkTsConfig *arkTsConfig,
                                        std::vector<CompletionEntry> *completions)
{
    ES2PANDA_ASSERT(completions != nullptr);
    auto existingCompletionNames = GetExistingCompletionNames(*completions);
    auto collectedApiCompletions = GetCollectedApiCompletions(prefix, existingCompletionNames);
    completions->insert(completions->end(), collectedApiCompletions.begin(), collectedApiCompletions.end());
    for (const auto &entry : collectedApiCompletions) {
        existingCompletionNames.insert(entry.GetName());
    }

    auto indexedApiCompletions = GetSymbolIndexedApiCompletions(prefix, fileName, existingCompletionNames, arkTsConfig);
    completions->insert(completions->end(), indexedApiCompletions.begin(), indexedApiCompletions.end());
}

static std::string GetCompletionSymbolName(CompletionEntry *entry)
{
    ES2PANDA_ASSERT(entry != nullptr);
    if (auto data = entry->GetCompletionEntryData(); data.has_value() && !data->GetNamedExport().empty()) {
        return data->GetNamedExport();
    }

    auto insertText = entry->GetInsertText();
    static constexpr std::string_view CALL_SUFFIX = "()";
    if (insertText.size() >= CALL_SUFFIX.size() &&
        insertText.compare(insertText.size() - CALL_SUFFIX.size(), CALL_SUFFIX.size(), CALL_SUFFIX) == 0) {
        insertText.resize(insertText.size() - CALL_SUFFIX.size());
    }
    return insertText.empty() ? entry->GetName() : insertText;
}

static varbinder::Variable *ResolveVisibleVariable(varbinder::Variable *variable,
                                                   checker::ExportClosureResolver *resolver)
{
    if (variable == nullptr) {
        return nullptr;
    }

    auto *resolved = resolver->ResolveEffectiveImportVariable(variable, {false, false});
    if (resolved != nullptr || !variable->IsLocalVariable() ||
        !variable->HasFlag(varbinder::VariableFlags::IMPORT_BINDING)) {
        return resolved;
    }
    return checker::ExportClosureResolver::ResolveEffectiveImportVariableForDeclaration(
        variable->AsLocalVariable()->ImportBinding(), resolver);
}

static bool IsVisibleSystemCompletion(varbinder::Scope *scope, checker::ExportClosureResolver *resolver,
                                      const std::string &symbolName, const SystemCompletionCandidate &candidate)
{
    if (scope == nullptr || candidate.variable == nullptr) {
        return false;
    }
    auto name = util::StringView(std::string_view(symbolName));
    auto *visibleVariable = scope->Find(name, varbinder::ResolveBindingOptions::ALL).variable;
    auto *resolvedVariable = ResolveVisibleVariable(visibleVariable, resolver);
    return resolvedVariable != nullptr && resolvedVariable == ResolveVisibleVariable(candidate.variable, resolver);
}

static void MergeSystemAndAutoImportCompletions(std::vector<SystemCompletionCandidate> systemCompletions,
                                                parser::Program *queryProgram, varbinder::Scope *scope,
                                                std::vector<CompletionEntry> *completions)
{
    ES2PANDA_ASSERT(queryProgram != nullptr);
    ES2PANDA_ASSERT(completions != nullptr);
    checker::ExportClosureResolver resolver(queryProgram->Allocator(), nullptr);
    std::unordered_set<std::string> autoImportsToRemove;
    std::vector<CompletionEntry> systemEntriesToAppend;
    for (auto &candidate : systemCompletions) {
        auto symbolName = GetCompletionSymbolName(&candidate.entry);
        if (!IsVisibleSystemCompletion(scope, &resolver, symbolName, candidate)) {
            continue;
        }

        // The exact visible binding shadows imports using this local name, even
        // from other modules. An invisible same-named export cannot do so.
        autoImportsToRemove.insert(std::move(symbolName));
        systemEntriesToAppend.emplace_back(std::move(candidate.entry));
    }

    auto shouldRemoveAutoImport = [&autoImportsToRemove](auto &entry) {
        return entry.GetHasAction() && entry.GetSortText() == sort_text::AUTO_IMPORT_SUGGESTIONS &&
               autoImportsToRemove.find(GetCompletionSymbolName(&entry)) != autoImportsToRemove.end();
    };
    auto newEnd = std::remove_if(completions->begin(), completions->end(), shouldRemoveAutoImport);
    completions->erase(newEnd, completions->end());
    completions->insert(completions->end(), std::make_move_iterator(systemEntriesToAppend.begin()),
                        std::make_move_iterator(systemEntriesToAppend.end()));
}

// Support: global variables, local variables, functions, keywords
std::vector<CompletionEntry> GetGlobalCompletions(es2panda_Context *context, size_t position)
{
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    auto precedingToken = FindPrecedingToken(position, ctx->parserProgram->Ast());
    if (precedingToken == nullptr) {
        return {};
    }
    auto scopePath = BuildScopePath(compiler::NearestScope(precedingToken));
    auto prefix = GetCurrentTokenValueImpl(context, position, precedingToken);
    if (precedingToken->IsIdentifier() && precedingToken->AsIdentifier()->IsErrorPlaceHolder() && prefix == "") {
        return {};
    }
    auto matchPrefix = GetCompletionMatchPrefixFromToken(precedingToken, prefix);
    bool inTypeContext = IsTypeContextNode(precedingToken);
    if (!inTypeContext && position > 0) {
        auto *precedingAtLeft = FindPrecedingToken(position - 1, ctx->parserProgram->Ast());
        inTypeContext = IsTypeContextNode(precedingAtLeft);
    }
    auto decls = GetDeclByScopePath(scopePath);
    std::vector<CompletionEntry> completions;

    AppendScopeDeclCompletions(decls, matchPrefix, inTypeContext, &completions);
    if (inTypeContext) {
        AppendTypeContextInterfaceCompletions(decls, matchPrefix, &completions);
    }

    auto keywordCompletions = GetKeywordCompletions(prefix);
    completions.insert(completions.end(), keywordCompletions.begin(), keywordCompletions.end());

    AppendAutoImportCompletions(prefix, ctx->sourceFileName.c_str(), GetArkTsConfigOrNull(ctx), &completions);

    auto systemInterfaceCompletions = GetSystemInterfaceCompletions(prefix, ctx->parserProgram);
    MergeSystemAndAutoImportCompletions(std::move(systemInterfaceCompletions), ctx->parserProgram,
                                        compiler::NearestScope(precedingToken), &completions);
    return SortCompletionEntries(completions, prefix);
}

std::vector<varbinder::Scope *> BuildScopePath(varbinder::Scope *startScope)
{
    std::vector<varbinder::Scope *> scopePath;
    for (auto scope = startScope; scope != nullptr; scope = scope->Parent()) {
        scopePath.push_back(scope);
    }
    return scopePath;
}

class ScopedContext {
public:
    explicit ScopedContext(const char *fileName)
    {
        ctx_ = initializer_.CreateContext(fileName, ES2PANDA_STATE_CHECKED);
    }

    const ArkTsConfig &GetArkTsConfig()
    {
        return reinterpret_cast<ark::es2panda::public_lib::Context *>(ctx_)->config->options->ArkTSConfig();
    }

    ~ScopedContext()
    {
        initializer_.DestroyContext(ctx_);
    }

    NO_COPY_SEMANTIC(ScopedContext);
    NO_MOVE_SEMANTIC(ScopedContext);

private:
    Initializer initializer_ {};
    es2panda_Context *ctx_ {};
};

CompletionEntry ProcessAutoImportForEntry(CompletionEntry &entry)
{
    auto dataOpt = entry.GetCompletionEntryData();
    if (!dataOpt.has_value()) {
        return entry;
    }

    ScopedContext ctx {dataOpt->GetFileName().c_str()};
    const auto &config = ctx.GetArkTsConfig();

    auto autoImportData = GetAutoImportCompletionEntry(&dataOpt.value(), &config, entry.GetName());
    if (!autoImportData.has_value()) {
        return entry;
    }

    return CompletionEntry(entry.GetName(), entry.GetCompletionKind(), entry.GetSortText(), entry.GetInsertText(),
                           autoImportData);
}

bool IsNameForDelaration(ir::AstNode *node)
{
    return node->Parent() != nullptr &&
           (node->Parent()->IsClassDefinition() || node->Parent()->IsTSInterfaceDeclaration() ||
            node->Parent()->IsMethodDefinition());
}

bool IsTokenAfterPoint(ir::AstNode *precedingToken)
{
    return precedingToken->IsMemberExpression() || precedingToken->IsTSQualifiedName();
}

bool IsStandaloneNode(ir::AstNode *node)
{
    return node->IsBlockStatement() || node->IsCallExpression();
}

ir::AstNode *GetMemberExprOfIdentifier(ir::AstNode *memberExp)
{
    while (memberExp->Parent() != nullptr && !IsTokenAfterPoint(memberExp) && !IsStandaloneNode(memberExp)) {
        memberExp = memberExp->Parent();
    }
    return memberExp;
}

static ir::AstNode *FindNewExpressionAncestor(ir::AstNode *node)
{
    auto *current = node;
    while (current != nullptr) {
        if (current->IsNewExpression() || current->IsETSNewClassInstanceExpression()) {
            return current;
        }
        current = current->Parent();
    }
    return nullptr;
}

static std::vector<CompletionEntry> GetPropertyCompletionsWithoutPoint(ir::AstNode *precedingToken,
                                                                       const std::string &triggerWord,
                                                                       checker::ExportClosureResolver *resolver)
{
    if (precedingToken == nullptr) {
        return {};
    }
    if (precedingToken->IsIdentifier()) {
        auto *parent = precedingToken->Parent();
        if (parent != nullptr && parent->IsTSQualifiedName()) {
            auto *newExprAncestor = FindNewExpressionAncestor(parent);
            if (newExprAncestor != nullptr) {
                return GetPropertyCompletionsImpl(newExprAncestor, triggerWord, false, resolver);
            }
        }
        return GetPropertyCompletionsImpl(precedingToken, triggerWord, std::nullopt, resolver);
    }
    if (precedingToken->IsCallExpression() || precedingToken->IsMemberExpression() ||
        precedingToken->IsThisExpression() || precedingToken->IsNewExpression() ||
        precedingToken->IsETSNewClassInstanceExpression()) {
        return GetPropertyCompletionsImpl(precedingToken, triggerWord, std::nullopt, resolver);
    }
    return {};
}

static std::vector<CompletionEntry> GetPropertyCompletionsFromMemberExpression(ir::AstNode *memberExp,
                                                                               const std::string &triggerWord,
                                                                               checker::ExportClosureResolver *resolver)
{
    auto *object = memberExp->AsMemberExpression()->Object();
    if (object != nullptr && (object->IsNewExpression() || object->IsETSNewClassInstanceExpression())) {
        return GetPropertyCompletionsImpl(object, triggerWord, false, resolver);
    }
    return GetPropertyCompletionsImpl(object, triggerWord, std::nullopt, resolver);
}

static ir::AstNode *ResolveQualifiedNameReceiver(ir::AstNode *precedingToken, ir::TSQualifiedName *qualifiedName)
{
    if (precedingToken->IsIdentifier() && qualifiedName->Right() == precedingToken) {
        auto *right = qualifiedName->Right();
        return !GetDefinitionFromIdentifier(right).empty() ? right : qualifiedName->Left();
    }
    return qualifiedName->Left();
}

static std::vector<CompletionEntry> GetPropertyCompletionsFromQualifiedName(ir::AstNode *memberExp,
                                                                            ir::AstNode *precedingToken,
                                                                            const std::string &triggerWord,
                                                                            checker::ExportClosureResolver *resolver)
{
    auto *newExprAncestor = FindNewExpressionAncestor(memberExp);
    if (newExprAncestor != nullptr) {
        return GetPropertyCompletionsImpl(newExprAncestor, triggerWord, false, resolver);
    }
    auto *qualifiedName = memberExp->AsTSQualifiedName();
    auto *receiver = ResolveQualifiedNameReceiver(precedingToken, qualifiedName);
    return GetPropertyCompletionsImpl(receiver, triggerWord, std::nullopt, resolver);
}

std::vector<CompletionEntry> GetPropertyCompletionsWithValidPoint(ir::AstNode *precedingToken,
                                                                  const std::string &triggerWord,
                                                                  checker::ExportClosureResolver *resolver)
{
    if (precedingToken == nullptr) {
        return {};
    }
    auto memberExp = precedingToken;
    while (memberExp->Parent() != nullptr && !IsTokenAfterPoint(memberExp)) {
        memberExp = memberExp->Parent();
    }
    if (!IsTokenAfterPoint(memberExp)) {
        return GetPropertyCompletionsWithoutPoint(precedingToken, triggerWord, resolver);
    }
    if (memberExp->IsMemberExpression()) {
        return GetPropertyCompletionsFromMemberExpression(memberExp, triggerWord, resolver);
    }
    if (memberExp->IsTSQualifiedName()) {
        return GetPropertyCompletionsFromQualifiedName(memberExp, precedingToken, triggerWord, resolver);
    }
    return {};
}

bool IsInETSImportStatement(size_t pos, ir::AstNode *node)
{
    auto parent = node->Parent();
    ir::ETSImportDeclaration *importDecl = nullptr;
    if (node->IsETSImportDeclaration()) {
        importDecl = node->AsETSImportDeclaration();
    } else if (parent == nullptr) {
        return false;
    } else if (node->IsStringLiteral() && parent->IsETSImportDeclaration()) {
        importDecl = parent->AsETSImportDeclaration();
    } else if (node->IsIdentifier()) {
        if (parent->IsETSImportDeclaration()) {
            importDecl = parent->AsETSImportDeclaration();
        } else if (parent->IsImportSpecifier() || parent->IsImportDefaultSpecifier() ||
                   parent->IsImportNamespaceSpecifier()) {
            importDecl = parent->Parent()->AsETSImportDeclaration();
        }
    }
    if (importDecl == nullptr) {
        return false;
    }
    size_t end = importDecl->Range().end.index;
    return (pos <= end);
}

std::vector<CompletionEntry> GetCompletionsAtPositionImpl(es2panda_Context *context, size_t pos)
{
    if (context == nullptr) {
        return {};
    }
    auto ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return {};
    }
    std::string sourceCode(ctx->parserProgram->SourceCode());
    if (IsAnnotationBeginning(sourceCode, pos) && !IsInsideImportStringLiteral(sourceCode, pos)) {
        return GetAnnotationCompletions(context, pos);  // need to filter annotation
    }
    // Current GetPrecedingPosition cannot get token of "obj." with position.
    auto precedingToken = FindPrecedingToken(pos, ctx->parserProgram->Ast());
    if (precedingToken == nullptr) {
        return {};
    }
    if (IsInETSImportStatement(pos, precedingToken)) {
        return GetImportStatementCompletions(context, precedingToken, pos);
    }
    // Boundary fallback: when cursor is right after an import token (e.g. `import)`),
    // the preceding token may be resolved outside the import statement.
    if (pos > 0) {
        auto *precedingAtLeft = FindPrecedingToken(pos - 1, ctx->parserProgram->Ast());
        if (precedingAtLeft != nullptr && IsInETSImportStatement(pos, precedingAtLeft)) {
            return GetImportStatementCompletions(context, precedingAtLeft, pos);
        }
    }
    if (IsAnnotationBeginning(sourceCode, precedingToken->Start().index)) {
        return GetAnnotationCompletions(context, pos, precedingToken);  // need to filter annotation
    }
    auto triggerValue = GetCurrentTokenValueImpl(context, pos, precedingToken);
    auto *resolver = GetNavigationExportClosureResolver(context);
    if (IsEndWithValidPoint(triggerValue)) {
        return GetPropertyCompletionsWithValidPoint(precedingToken, "", resolver);
    }
    auto memberExpr = GetMemberExprOfIdentifier(precedingToken);
    if (IsEndWithToken(precedingToken, triggerValue) && IsTokenAfterPoint(memberExpr)) {
        return GetPropertyCompletionsWithValidPoint(precedingToken, triggerValue, resolver);
    }
    if (IsNameForDelaration(precedingToken)) {
        return {};
    }
    return GetGlobalCompletions(context, pos);
}

std::optional<CompletionEntryData> GetAutoImportCompletionEntry(ark::es2panda::lsp::CompletionEntryData *data,
                                                                const ArkTsConfig *config, const std::string &name)
{
    if (data->GetFileName().empty()) {
        return std::nullopt;
    }
    if (config == nullptr) {
        return std::nullopt;
    }
    return CompletionEntryDataToOriginInfo(data, config, name);
}

std::optional<CompletionEntryData> CompletionEntryDataToOriginInfo(ark::es2panda::lsp::CompletionEntryData *data,
                                                                   const ArkTsConfig *config, const std::string &name)
{
    if (IsCompletionEntryDataResolved(data, config) == true) {
        return CompletionEntryData(data->GetFileName(), data->GetNamedExport(), data->GetImportDeclaration(), name,
                                   ResolutionStatus::RESOLVED);
    }
    if (IsCompletionEntryDataResolved(data, config) == false) {
        return CompletionEntryData(data->GetFileName(), data->GetNamedExport(), data->GetImportDeclaration(), name,
                                   ResolutionStatus::UNRESOLVED);
    }
    return std::nullopt;
}

bool StartsWith(const std::string &str, const std::string &prefix)
{
    return str.size() >= prefix.size() && str.compare(0, prefix.size(), prefix) == 0;
}

std::optional<bool> IsCompletionEntryDataResolved(ark::es2panda::lsp::CompletionEntryData *data,
                                                  const ArkTsConfig *config)
{
    auto importDecl = data->GetImportDeclaration();
    if (importDecl.length() == 0) {
        return std::nullopt;
    }
    if (StartsWith(importDecl, "./") || StartsWith(importDecl, "../")) {
        return true;
    }

    const char slash = static_cast<char>(lexer::LEX_CHAR_SLASH);
    const auto &pos = importDecl.find(slash);
    const std::string importSub = importDecl.substr(0, pos);
    const auto &configPaths = config->Paths();
    if (configPaths.count(importSub) != 0) {
        return false;
    }

    return std::nullopt;
}

}  // namespace ark::es2panda::lsp
