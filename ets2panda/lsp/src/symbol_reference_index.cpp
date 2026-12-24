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

#include "lsp/include/symbol_reference_index.h"
#include "checker/ETSchecker.h"
#include "compiler/lowering/util.h"
#include "ir/astNode.h"
#include "ir/ets/etsImportDeclaration.h"
#include "ir/ets/etsReExportDeclaration.h"
#include "ir/module/exportSpecifier.h"
#include "ir/module/importDefaultSpecifier.h"
#include "ir/module/importNamespaceSpecifier.h"
#include "ir/module/importSpecifier.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/lsp_utils.h"
#include "node_matchers.h"
#include "parser/program/program.h"
#include "public/public.h"
#include "checker/types/ets/etsObjectType.h"
#include "varbinder/ETSBinder.h"
#include "varbinder/scope.h"
#include "varbinder/variable.h"

#include <algorithm>
#include <cmath>
#include <cctype>
#include <functional>
#include <string_view>
#include <unordered_map>
#include <unordered_set>

namespace ark::es2panda::lsp {
namespace {

enum ExportFlag : uint8_t {
    EXPORT_NONE = 0U,
    EXPORT_NAMED = 1U << 0U,
    EXPORT_DEFAULT = 1U << 1U,
};

struct SymbolOccurrence {
    size_t start = 0;
    size_t end = 0;
    SymbolId symbolId = 0;
};

struct ExportSymbolInfo {
    uint8_t flags = EXPORT_NONE;
    std::string symbolName;
    std::string fileName;
    ir::AstNodeType declType = static_cast<ir::AstNodeType>(0);
    std::string returnType;
    std::string sourceFile;
};

// A temporary program owns its binder. Retain only declaration values keyed by lexical scope.
struct IndexedDeclaration {
    ir::AstNodeType kind;
    std::optional<size_t> arity;
    size_t parent;
    size_t symbol;
    size_t start;
    size_t end;
};

struct FileIndexData {
    std::string source;
    bool referencesBuilt = false;
    std::unordered_map<std::string, std::vector<IndexedDeclaration>> declarations;
    std::vector<SymbolOccurrence> symbolOccurrences;
    std::vector<std::pair<SymbolId, ReferenceInfo>> references;
    std::vector<ExportSymbolInfo> completionExportSymbols;
};

std::unordered_map<std::string, FileIndexData> g_fileIndices {};
std::unordered_map<SymbolId, std::vector<ReferenceInfo>> g_symbolReferences {};
std::unordered_map<SymbolId, ReferenceInfo> g_symbolDefinitions {};
// The symbols whose reference lists changed during the program registration in flight;
// the post-registration deduplication only visits them, keeping the cost proportional
// to the registered program instead of the whole index.
std::unordered_set<SymbolId> g_registrationTouchedSymbols {};
std::unordered_map<SymbolId, ExportSymbolInfo> g_symbolExportInfos {};

bool HasExportFlag(SymbolId symbolId, ExportFlag flag)
{
    auto it = g_symbolExportInfos.find(symbolId);
    return it != g_symbolExportInfos.end() && (it->second.flags & static_cast<uint8_t>(flag)) != 0U;
}

std::string NormalizePathForExportFilter(std::string fileName)
{
    fileName = NormalizeLspFilePath(std::move(fileName));
    std::transform(fileName.begin(), fileName.end(), fileName.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return fileName;
}

bool ShouldCollectExportInfo(const std::string &fileName)
{
    static constexpr std::string_view OH_SDK_ETS_DIR = "/sdk/default/openharmony/ets/";
    return NormalizePathForExportFilter(fileName).find(OH_SDK_ETS_DIR) == std::string::npos;
}

ir::AstNodeType ResolveClassLikeDeclType(const ir::AstNode *node)
{
    const ir::ClassDefinition *def = nullptr;
    if (node->IsClassDeclaration()) {
        def = node->AsClassDeclaration()->Definition();
    } else if (node->IsClassDefinition()) {
        def = node->AsClassDefinition();
    }
    if (def != nullptr) {
        if (def->IsNamespaceTransformed()) {
            return ir::AstNodeType::TS_MODULE_DECLARATION;
        }
        if (def->IsEnumTransformed()) {
            return ir::AstNodeType::TS_ENUM_DECLARATION;
        }
    }
    return ir::AstNodeType::CLASS_DECLARATION;
}

ir::AstNodeType GetDeclTypeForCompletion(const ir::AstNode *owner)
{
    if (owner == nullptr) {
        return static_cast<ir::AstNodeType>(0);
    }

    const ir::AstNode *node = owner;
    while (node != nullptr) {
        if (node->IsScriptFunction() || node->IsMethodDefinition()) {
            return ir::AstNodeType::FUNCTION_DECLARATION;
        }
        if (node->IsClassDeclaration() || node->IsClassDefinition()) {
            return ResolveClassLikeDeclType(node);
        }
        auto type = node->Type();
        switch (type) {
            case ir::AstNodeType::FUNCTION_DECLARATION:
            case ir::AstNodeType::TS_INTERFACE_DECLARATION:
            case ir::AstNodeType::TS_ENUM_DECLARATION:
            case ir::AstNodeType::TS_TYPE_ALIAS_DECLARATION:
            case ir::AstNodeType::TS_MODULE_DECLARATION:
            case ir::AstNodeType::VARIABLE_DECLARATION:
                return type;
            default:
                break;
        }
        node = node->Parent();
    }
    return owner->Type();
}

ir::AstNodeType ResolveDeclTypeForCompletion(const ir::Identifier *identifier, const ir::AstNode *owner)
{
    if (identifier != nullptr) {
        auto *decl = compiler::DeclarationFromIdentifier(identifier);
        if (decl != nullptr) {
            return GetDeclTypeForCompletion(decl);
        }
    }
    return GetDeclTypeForCompletion(owner);
}

std::string NormalizeTypeText(std::string typeText)
{
    std::string normalized;
    normalized.reserve(typeText.size());
    bool pendingSpace = false;
    for (unsigned char c : typeText) {
        if (std::isspace(c) != 0) {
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

std::string GetFunctionReturnTypeForIndex(const ir::ScriptFunction *func)
{
    if (func == nullptr) {
        return "void";
    }
    auto *retAnno = func->ReturnTypeAnnotation();
    if (retAnno != nullptr) {
        auto ret = NormalizeTypeText(retAnno->DumpEtsSrc());
        if (!ret.empty()) {
            return ret;
        }
    }
    if (retAnno != nullptr && retAnno->TsType() != nullptr) {
        auto ret = NormalizeTypeText(retAnno->TsType()->ToString());
        if (!ret.empty()) {
            return ret;
        }
    }
    auto *signature = func->Signature();
    if (signature != nullptr && signature->ReturnType() != nullptr) {
        auto ret = NormalizeTypeText(signature->ReturnType()->ToString());
        if (!ret.empty()) {
            return retAnno == nullptr && ret == "undefined" ? "void" : ret;
        }
    }
    return "void";
}

const ir::ScriptFunction *FindScriptFunctionOwner(const ir::AstNode *owner)
{
    for (auto *node = owner; node != nullptr; node = node->Parent()) {
        if (node->IsScriptFunction()) {
            return node->AsScriptFunction();
        }
        if (node->IsFunctionDeclaration()) {
            return node->AsFunctionDeclaration()->Function();
        }
        if (node->IsMethodDefinition()) {
            return node->AsMethodDefinition()->Function();
        }
    }
    return nullptr;
}

std::string BuildDisplayNameForExport(ir::AstNodeType declType, const ir::AstNode *owner)
{
    if (declType != ir::AstNodeType::FUNCTION_DECLARATION) {
        return "";
    }
    auto *func = FindScriptFunctionOwner(owner);
    if (func == nullptr) {
        return "";
    }
    return GetFunctionReturnTypeForIndex(func);
}

std::string GetNodeFileName(const ir::AstNode *node, const public_lib::Context *ctx)
{
    if (node == nullptr) {
        return ctx != nullptr ? ctx->sourceFileName : "";
    }
    if (node->Range().start.Program() != nullptr) {
        return std::string(node->Range().start.Program()->SourceFilePath());
    }
    if (ctx != nullptr) {
        return ctx->sourceFileName;
    }
    return "";
}

bool IsImportOwnerIdentifier(const ir::Identifier *declIdentifier)
{
    if (declIdentifier == nullptr) {
        return false;
    }

    auto *parent = declIdentifier->Parent();
    if (parent == nullptr || parent->Parent() == nullptr) {
        return false;
    }
    if (!parent->Parent()->IsETSImportDeclaration()) {
        return false;
    }

    return parent->IsImportSpecifier() || parent->IsImportDefaultSpecifier() || parent->IsImportNamespaceSpecifier();
}

std::string GetImportSourcePath(const ir::Identifier *declIdentifier, const ArkTsConfig *config)
{
    if (!IsImportOwnerIdentifier(declIdentifier)) {
        return "";
    }

    auto *importDecl = declIdentifier->Parent()->Parent()->AsETSImportDeclaration();
    std::string sourcePath = std::string(importDecl->ResolvedSource());
    if (sourcePath.empty() && importDecl->ImportInfo().HasSpecifiedDeclPath()) {
        sourcePath = std::string(importDecl->DeclPath());
    }
    if (sourcePath.empty() && importDecl->Source() != nullptr) {
        sourcePath = std::string(importDecl->Source()->Str());
    }
    if (sourcePath.empty()) {
        return "";
    }
    sourcePath = NormalizeLspFilePath(std::move(sourcePath));
    // A resolved dependency key canonicalizes to its file-level form, matching the
    // declaration side of the module symbol key regardless of the key form written.
    if (config != nullptr) {
        return CanonicalizeDynamicImportSource(sourcePath, *config);
    }
    return sourcePath;
}

// Dynamic SDK declaration files are imported through the dynamic module name
// (`dynamic@ohos.xxx`), which is also the import source recorded for dynamic imports, so the
// declaration file name is normalized to the same module name to make both sides of the
// module symbol key match. The arktsconfig 'dependencies' entry for the file is
// authoritative and covers every SDK layout; the path fallback covers legacy configs whose
// generated dependencies predate the dynamic SDK root layout.
std::string NormalizeDynamicDeclModuleKey(std::string fileName, const ArkTsConfig *config)
{
    if (config != nullptr) {
        if (auto dynamicKey = FindDynamicDeclModuleKey(fileName, *config)) {
            return std::move(*dynamicKey);
        }
    }
    constexpr std::string_view INTEROP_DECL_SEGMENT = "build-tools/interop/declaration/";
    // Both the current '.ats' static naming and the legacy interop '.d.ets' one normalize
    // to the same dynamic module key.
    constexpr std::string_view DECL_SUFFIXES[] = {".d.ats", ".d.ets"};
    fileName = NormalizeLspFilePath(std::move(fileName));
    auto segmentPos = fileName.find(INTEROP_DECL_SEGMENT);
    if (segmentPos == std::string::npos) {
        return fileName;
    }
    auto moduleName = fileName.substr(segmentPos + INTEROP_DECL_SEGMENT.size());
    // Strip the SDK category directory (api/, arkts/, kits/): it is not part of the
    // dynamic module name.
    const auto slashPos = moduleName.find('/');
    if (slashPos != std::string::npos) {
        moduleName = moduleName.substr(slashPos + 1);
    }
    for (const auto suffix : DECL_SUFFIXES) {
        if (moduleName.size() > suffix.size() &&
            moduleName.compare(moduleName.size() - suffix.size(), suffix.size(), suffix) == 0) {
            moduleName = moduleName.substr(0, moduleName.size() - suffix.size());
            break;
        }
    }
    // Declaration file names carry an '@' prefix for API modules; the dynamic module
    // name referenced by imports (`dynamic@ohos.xxx`) does not.
    if (!moduleName.empty() && moduleName.front() == '@') {
        moduleName = moduleName.substr(1);
    }
    return "dynamic@" + moduleName;
}

// Export statements (`export default <decl>`, `export type X = ...`) flag the enclosing
// statement, not the declaration identifier. Accept an identifier whose direct parent
// chain (identifier -> declaration -> statement) reaches a statement carrying export
// flags and whose name matches the statement's declaration name: the merged
// default-export wrapper carries the exported declaration, and only the declaration's
// own name identifies the exported symbol; sibling members stay excluded.
bool IsGlobalClassMember(const ir::AstNode *node)
{
    auto *parent = node != nullptr ? node->Parent() : nullptr;
    if (parent == nullptr || !parent->IsClassDefinition()) {
        return false;
    }
    auto *classDef = parent->AsClassDefinition();
    return classDef->IsGlobal() && !classDef->IsNamespaceTransformed();
}

std::string GetExportOwnerName(const ir::AstNode *node)
{
    if (node->IsClassDefinition()) {
        auto *ident = node->AsClassDefinition()->Ident();
        return ident != nullptr ? std::string(ident->Name()) : "";
    }
    if (node->IsMethodDefinition() && IsGlobalClassMember(node)) {
        auto *key = node->AsMethodDefinition()->Key();
        return key != nullptr && key->IsIdentifier() ? std::string(key->AsIdentifier()->Name()) : "";
    }
    if (node->IsClassProperty() && IsGlobalClassMember(node)) {
        auto *key = node->AsClassProperty()->Key();
        return key != nullptr && key->IsIdentifier() ? std::string(key->AsIdentifier()->Name()) : "";
    }
    // The remaining declaration kinds share the node_matchers helper: the mapping must
    // stay in sync with the node info extractors.
    auto *ident = GetDeclarationIdent(node);
    return ident != nullptr ? std::string(ident->Name()) : "";
}

bool IsExportedViaParentStatement(const ir::Identifier *declIdentifier)
{
    constexpr std::size_t MAX_PARENT_DEPTH = 2U;  // CC-OFF(G.NAM.03-CPP) project code style
    auto *current = declIdentifier->Parent();
    for (std::size_t depth = 0; current != nullptr && depth < MAX_PARENT_DEPTH; ++depth) {
        if (current->IsDefaultExported() || current->IsExported() || current->IsExportedType()) {
            return GetExportOwnerName(current) == std::string(declIdentifier->Name());
        }
        current = current->Parent();
    }
    return false;
}

bool IsInsideDefaultExportStatement(const ir::Identifier *declIdentifier)
{
    if (declIdentifier->IsDefaultExported()) {
        return true;
    }
    constexpr std::size_t MAX_PARENT_DEPTH = 2U;
    auto *current = declIdentifier->Parent();
    for (std::size_t depth = 0; current != nullptr && depth < MAX_PARENT_DEPTH; ++depth) {
        if (current->IsDefaultExported()) {
            return GetExportOwnerName(current) == std::string(declIdentifier->Name());
        }
        current = current->Parent();
    }
    return false;
}

// The module key of an import binding ('module:<resolved source>:<imported name>'): the
// specifier kind decides the exported-name form (named, 'default' or '*').
std::string BuildImportBindingModuleKey(const ir::Identifier *declIdentifier, const ArkTsConfig *config)
{
    const auto sourcePath = GetImportSourcePath(declIdentifier, config);
    if (sourcePath.empty()) {
        return "";
    }

    auto *parent = declIdentifier->Parent();
    std::string exportedName;
    if (parent->IsImportSpecifier()) {
        auto *specifier = parent->AsImportSpecifier();
        if (specifier->Imported() != nullptr) {
            exportedName = std::string(specifier->Imported()->Name());
        }
    } else if (parent->IsImportDefaultSpecifier()) {
        exportedName = "default";
    } else if (parent->IsImportNamespaceSpecifier()) {
        exportedName = "*";
    }

    if (exportedName.empty()) {
        return "";
    }
    return "module:" + sourcePath + ":" + exportedName;
}

// The module key of an exported declaration ('module:<declaring file>:<exported name>').
std::string BuildExportedDeclModuleKey(const ir::Identifier *declIdentifier, const public_lib::Context *ctx)
{
    auto *parent = declIdentifier->Parent();
    // Single evaluation: both the export gate and the exported-name branch need it, and
    // each call walks the parent chain and builds the owner name string.
    const bool insideDefaultExport = IsInsideDefaultExportStatement(declIdentifier);
    if (!declIdentifier->IsExported() && !declIdentifier->IsDefaultExported() && !declIdentifier->HasExportAlias() &&
        !declIdentifier->IsExportedType() && !insideDefaultExport && !IsExportedViaParentStatement(declIdentifier)) {
        return "";
    }

    auto moduleFileName = NormalizeLspFilePath(GetNodeFileName(declIdentifier, ctx));
    if (moduleFileName.empty()) {
        return "";
    }
    moduleFileName = NormalizeDynamicDeclModuleKey(moduleFileName, GetArkTsConfigOrNull(ctx));
    std::string exportedName;
    if (declIdentifier->IsDefaultExported() || insideDefaultExport) {
        exportedName = "default";
    } else if (parent->IsExportSpecifier() && parent->AsExportSpecifier()->Exported() != nullptr) {
        exportedName = std::string(parent->AsExportSpecifier()->Exported()->Name());
    } else {
        exportedName = std::string(declIdentifier->Name());
    }

    if (exportedName.empty()) {
        return "";
    }
    return "module:" + moduleFileName + ":" + exportedName;
}

std::string BuildModuleSymbolKey(const ir::Identifier *declIdentifier, const public_lib::Context *ctx)
{
    if (declIdentifier == nullptr || declIdentifier->Parent() == nullptr) {
        return "";
    }
    if (IsImportOwnerIdentifier(declIdentifier)) {
        return BuildImportBindingModuleKey(declIdentifier, GetArkTsConfigOrNull(ctx));
    }
    return BuildExportedDeclModuleKey(declIdentifier, ctx);
}

// The key of a named import alias binding ('import { value as valueA }'): the alias
// spellings keep their own symbol, so the references of an alias stay inside the importing
// file and neither the exporting module nor same-named exports of other modules leak in.
// The default-export alias form ('import { default as stack }') keeps aggregating with its
// declaration and yields nullopt here.
std::optional<std::string> FindNamedImportAliasKey(const ir::Identifier *identifier, const public_lib::Context *ctx)
{
    const auto *program = identifier->Range().start.Program();
    if (program == nullptr || program->Ast() == nullptr) {
        return std::nullopt;
    }
    for (const auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }
        for (const auto *spec : statement->AsETSImportDeclaration()->Specifiers()) {
            if (spec == nullptr || !spec->IsImportSpecifier()) {
                continue;
            }
            const auto *specifier = spec->AsImportSpecifier();
            const auto *local = specifier->Local();
            const auto *imported = specifier->Imported();
            if (local == nullptr || local->Name() != identifier->Name() || imported == nullptr ||
                imported->Name() == local->Name() || imported->Name().Is("default")) {
                continue;
            }
            return "import-alias:" + NormalizeLspFilePath(GetNodeFileName(identifier, ctx)) + ":" +
                   std::string(local->Name());
        }
    }
    return std::nullopt;
}

// The symbol id of a named import alias occurrence: the alias spellings bind to the
// exporting declaration, but are keyed to the alias binding instead (see
// FindNamedImportAliasKey), so the exporting side keeps its own identity.
std::optional<SymbolId> FindNamedImportAliasSymbolId(const ir::AstNode *declNode, const ir::Identifier *identifier,
                                                     const public_lib::Context *ctx)
{
    if (!declNode->IsIdentifier() || identifier->Name() == declNode->AsIdentifier()->Name()) {
        return std::nullopt;
    }
    auto aliasKey = FindNamedImportAliasKey(identifier, ctx);
    if (!aliasKey.has_value()) {
        return std::nullopt;
    }
    return static_cast<SymbolId>(std::hash<std::string> {}(*aliasKey));
}

SymbolId BuildSymbolId(const ir::AstNode *declNode, const ir::Identifier *identifier, const public_lib::Context *ctx)
{
    if (declNode == nullptr || identifier == nullptr) {
        return 0;
    }

    if (auto aliasSymbol = FindNamedImportAliasSymbolId(declNode, identifier, ctx); aliasSymbol.has_value()) {
        return *aliasSymbol;
    }
    std::string key;
    if (declNode->IsIdentifier()) {
        key = BuildModuleSymbolKey(declNode->AsIdentifier(), ctx);
    }
    if (key.empty()) {
        const auto declFileName = NormalizeLspFilePath(GetNodeFileName(declNode, ctx));
        auto start = declNode->Start().index;
        auto end = declNode->End().index;
        // For "ETSGLOBAL" and the "main" function within it, there is no need to add them to the symbol table.
        if (start == 0 && end == 0 && !declFileName.empty()) {
            return 0;
        }
        // The key uses the declaration name, not the reference name: an aliased import
        // (`import { default as stack }`) and the declaration itself must produce the
        // same key so their references are aggregated into one symbol.
        const auto &symbolName =
            declNode->IsIdentifier() ? std::string(declNode->AsIdentifier()->Name()) : std::string(identifier->Name());
        key = declFileName + ":" + std::to_string(start) + ":" + std::to_string(end) + ":" + symbolName + ":" +
              std::to_string(static_cast<int>(declNode->Type()));
    }
    return static_cast<SymbolId>(std::hash<std::string> {}(key));
}

SymbolId BuildFileReferenceSymbolId(const std::string &targetPath)
{
    return static_cast<SymbolId>(std::hash<std::string> {}("file_ref:" + NormalizeLspFilePath(targetPath)));
}

const checker::Type *GetTypeReferenceType(const ir::AstNode *targetNode)
{
    return targetNode != nullptr && targetNode->IsTyped() ? targetNode->AsTyped()->TsType() : nullptr;
}

bool HasBuiltinTypeVariable(const checker::Type *type)
{
    auto *const variable = type != nullptr ? type->Variable() : nullptr;
    return variable != nullptr && variable->HasFlag(varbinder::VariableFlags::BUILTIN_TYPE);
}

bool IsIntrinsicTypeReference(const public_lib::Context *ctx, const ir::AstNode *targetNode)
{
    auto *const type = GetTypeReferenceType(targetNode);
    if (type == nullptr) {
        return false;
    }
    if (type->IsETSAnyType() || HasBuiltinTypeVariable(type)) {
        return true;
    }
    if (ctx != nullptr && ctx->GetChecker() != nullptr &&
        type == ctx->GetChecker()->AsETSChecker()->GlobalETSObjectType()) {
        return true;
    }
    return type->IsETSObjectType() && type->AsETSObjectType()->BuiltInKind() != checker::ETSObjectFlags::NO_OPTS;
}

SymbolId BuildIntrinsicTypeReferenceSymbolId(util::StringView name)
{
    constexpr SymbolId INTRINSIC_TYPE_REFERENCE_SYMBOL_SALT = 0x9E3779B97F4A7C15ULL;
    return static_cast<SymbolId>(std::hash<std::string_view> {}(name.Utf8())) ^ INTRINSIC_TYPE_REFERENCE_SYMBOL_SALT;
}

bool IsDefinitionNode(const ir::AstNode *node, const ir::AstNode *owner)
{
    if (node == nullptr || owner == nullptr) {
        return false;
    }
    const auto *nodeProg = node->Range().start.Program();
    const auto *ownerProg = owner->Range().start.Program();
    if (nodeProg != nullptr && ownerProg != nullptr && nodeProg != ownerProg) {
        return false;
    }
    return node->Start().index == owner->Start().index && node->End().index == owner->End().index;
}

void RemoveFileContributions(const std::string &fileName)
{
    const std::string normalizedFileName = NormalizeLspFilePath(fileName);
    for (auto &[_, fileData] : g_fileIndices) {
        fileData.completionExportSymbols.erase(
            std::remove_if(fileData.completionExportSymbols.begin(), fileData.completionExportSymbols.end(),
                           [&normalizedFileName](const ExportSymbolInfo &info) {
                               return !info.sourceFile.empty() &&
                                      NormalizeLspFilePath(info.sourceFile) == normalizedFileName;
                           }),
            fileData.completionExportSymbols.end());
    }

    auto it = g_fileIndices.find(normalizedFileName);
    if (it == g_fileIndices.end()) {
        return;
    }

    std::unordered_set<SymbolId> visitedSymbols;
    for (const auto &entry : it->second.references) {
        const auto symbolId = entry.first;
        if (!visitedSymbols.insert(symbolId).second) {
            continue;
        }

        auto defIt = g_symbolDefinitions.find(symbolId);
        if (defIt != g_symbolDefinitions.end() && NormalizeLspFilePath(defIt->second.fileName) == normalizedFileName) {
            g_symbolDefinitions.erase(defIt);
            g_symbolExportInfos.erase(symbolId);
        }
    }

    for (const auto &entry : it->second.references) {
        const auto symbolId = entry.first;
        const auto refInfo = entry.second;
        g_registrationTouchedSymbols.insert(symbolId);
        auto refsIt = g_symbolReferences.find(symbolId);
        if (refsIt == g_symbolReferences.end()) {
            continue;
        }
        auto &refs = refsIt->second;
        refs.erase(std::remove_if(refs.begin(), refs.end(),
                                  // CC-OFFNXT(G.FMT.06-CPP) project code style
                                  [refInfo](const ReferenceInfo &current) {
                                      return current.fileName == refInfo.fileName && current.start == refInfo.start &&
                                             current.length == refInfo.length;
                                  }),  // CC-OFF(G.FMT.02-CPP) project code style
                   refs.end());
        if (refs.empty()) {
            g_symbolReferences.erase(refsIt);
        }
    }

    g_fileIndices.erase(it);
}

void DeduplicateAndSortReferences(std::vector<ReferenceInfo> &refs)
{
    std::sort(refs.begin(), refs.end(), [](const ReferenceInfo &lhs, const ReferenceInfo &rhs) {
        if (lhs.fileName != rhs.fileName) {
            return lhs.fileName < rhs.fileName;
        }
        if (lhs.start != rhs.start) {
            return lhs.start < rhs.start;
        }
        return lhs.length < rhs.length;
    });
    refs.erase(std::unique(refs.begin(), refs.end(),
                           // CC-OFFNXT(G.FMT.06-CPP) project code style
                           [](const ReferenceInfo &lhs, const ReferenceInfo &rhs) {
                               return lhs.fileName == rhs.fileName && lhs.start == rhs.start &&
                                      lhs.length == rhs.length;
                           }),  // CC-OFF(G.FMT.02-CPP) project code style
               refs.end());
}

// A member of an exported class/interface/namespace/enum/struct is not itself a module
// export: it is reachable only through its container and cannot be imported on its own.
bool IsNestedExportMember(const ir::AstNode *owner)
{
    for (auto *parent = owner != nullptr ? owner->Parent() : nullptr; parent != nullptr; parent = parent->Parent()) {
        if (parent->IsETSModule()) {
            return false;
        }
        if (parent->IsClassDefinition()) {
            auto *def = parent->AsClassDefinition();
            // The class's own name is not a member; top-level declarations are also lowered
            // into a global class. Only a non-global class definition contains nested members.
            if (def->Ident() != owner && !def->IsGlobal() && !def->IsNamespaceTransformed()) {
                return true;
            }
        } else if (parent->IsTSInterfaceBody() || parent->IsTSModuleBlock() || parent->IsETSStructDeclaration() ||
                   parent->IsTSEnumDeclaration()) {
            return true;
        }
    }
    return false;
}

std::string StripModuleFileExtension(std::string path)
{
    path = NormalizeLspFilePath(std::move(path));
    static constexpr std::string_view SUFFIXES[] = {".d.ets", ".d.ats", ".ets", ".ats", ".ts"};
    for (const auto suffix : SUFFIXES) {
        if (path.size() >= suffix.size() && path.compare(path.size() - suffix.size(), suffix.size(), suffix) == 0) {
            path.resize(path.size() - suffix.size());
            break;
        }
    }
    return path;
}

bool IsExportedDefinition(const ir::Identifier *identifier, const ir::AstNode *owner)
{
    if (identifier == nullptr || owner == nullptr || IsNestedExportMember(owner)) {
        return false;
    }
    if (identifier->IsExported() || identifier->IsDefaultExported() || identifier->HasExportAlias() ||
        owner->IsExported() || owner->IsDefaultExported()) {
        return true;
    }
    auto *parent = owner->Parent();
    return parent != nullptr &&
           (parent->IsExported() || parent->IsExportNamedDeclaration() || parent->IsExportDefaultDeclaration());
}

bool IsDefaultExportDefinition(const ir::Identifier *identifier, const ir::AstNode *owner)
{
    if (identifier == nullptr || owner == nullptr || IsNestedExportMember(owner)) {
        return false;
    }
    if (identifier->IsDefaultExported() || owner->IsDefaultExported()) {
        return true;
    }
    for (auto *parent = owner->Parent(); parent != nullptr; parent = parent->Parent()) {
        if (parent->IsDefaultExported() || parent->IsExportDefaultDeclaration()) {
            return true;
        }
    }
    return false;
}

SymbolId ResolveSymbolId(const public_lib::Context *ctx, const ir::AstNode *targetNode,
                         const ir::Identifier *identifier, ir::AstNode *owner)
{
    if (identifier == nullptr) {
        return 0;
    }
    if (targetNode != nullptr && targetNode->IsETSTypeReference() && IsIntrinsicTypeReference(ctx, targetNode)) {
        return BuildIntrinsicTypeReferenceSymbolId(identifier->Name());
    }
    if (owner == nullptr) {
        return 0;
    }
    return BuildSymbolId(owner, identifier, ctx);
}

std::optional<std::pair<ReferenceInfo, size_t>> BuildReferenceInfo(const public_lib::Context *ctx,
                                                                   const ir::AstNode *targetNode,
                                                                   const ir::Identifier *identifier)
{
    if (targetNode == nullptr || identifier == nullptr) {
        return std::nullopt;
    }

    const size_t start = targetNode->IsETSTypeReference() ? identifier->Start().index : targetNode->Start().index;
    const std::string identifierName = std::string(identifier->Name());
    const size_t refLength = identifierName.length();
    if (refLength == 0) {
        return std::nullopt;
    }
    const size_t end = start + refLength;

    std::string sourceStorage {};
    std::string_view source {};
    if (auto *program = targetNode->Range().start.Program(); program != nullptr) {
        sourceStorage = std::string(program->SourceCode());
        source = sourceStorage;
    }
    if (!source.empty() && (end > source.length() || source.substr(start, refLength) != identifierName)) {
        return std::nullopt;
    }

    const std::string refFileName = GetNodeFileName(targetNode, ctx);
    return std::make_pair(ReferenceInfo(refFileName, start, refLength), end);
}

bool RegisterReference(SymbolId symbolId, const ReferenceInfo &ref, size_t end,
                       std::unordered_set<std::string> &localDedup, FileIndexData &fileIndex)
{
    const std::string dedupKey = std::to_string(symbolId) + ":" + ref.fileName + ":" + std::to_string(ref.start) + ":" +
                                 std::to_string(ref.length);
    if (!localDedup.insert(dedupKey).second) {
        return false;
    }

    fileIndex.symbolOccurrences.push_back(SymbolOccurrence {ref.start, end, symbolId});
    fileIndex.references.emplace_back(symbolId, ref);
    g_symbolReferences[symbolId].push_back(ref);
    g_registrationTouchedSymbols.insert(symbolId);
    return true;
}

bool IsDynamicStaticInteropImport(const ir::Identifier *ownerIdent, const ir::AstNode *resolvedOwner)
{
    if (resolvedOwner != nullptr && resolvedOwner->Range().start.Program() != nullptr &&
        resolvedOwner->Range().start.Program()->IsDeclForDynamicStaticInterop()) {
        return true;
    }
    if (ownerIdent != nullptr && ownerIdent->Parent() != nullptr && ownerIdent->Parent()->Parent() != nullptr &&
        ownerIdent->Parent()->Parent()->IsETSImportDeclaration()) {
        auto *importDecl = ownerIdent->Parent()->Parent()->AsETSImportDeclaration();
        return importDecl->ImportInfo().Lang() != Language::Id::ATS;
    }
    return false;
}

ir::AstNode *ResolveImportBindingOwner(const public_lib::Context *ctx, ir::AstNode *owner)
{
    if (ctx == nullptr || ctx->GetChecker() == nullptr || owner == nullptr || !owner->IsIdentifier() ||
        !IsImportOwnerIdentifier(owner->AsIdentifier())) {
        return owner;
    }

    varbinder::Variable *importVar = nullptr;
    auto *parent = owner->Parent();
    if (parent->IsImportSpecifier()) {
        auto *local = parent->AsImportSpecifier()->Local();
        importVar = local != nullptr ? local->Variable() : nullptr;
    } else {
        importVar = owner->AsIdentifier()->Variable();
    }
    if (importVar == nullptr || !importVar->IsLocalVariable() ||
        !importVar->HasFlag(varbinder::VariableFlags::IMPORT_BINDING)) {
        return owner;
    }

    auto *resolver = ctx->GetChecker()->AsETSChecker()->GetNavigationExportClosureResolver();
    if (resolver == nullptr) {
        return owner;
    }
    auto *resolvedVar =
        resolver->ResolveEffectiveImportVariable(importVar, checker::ImportBindingResolveOptions {false, false});
    if (resolvedVar == nullptr || resolvedVar->Declaration() == nullptr) {
        return owner;
    }
    auto *resolvedOwner = ark::es2panda::lsp::GetIdentifier(resolvedVar->Declaration()->Node());
    if (resolvedOwner == nullptr || !resolvedOwner->IsIdentifier() ||
        !IsDynamicStaticInteropImport(owner->AsIdentifier(), resolvedOwner)) {
        return owner;
    }
    return resolvedOwner;
}

void GetReferenceIdentifierAndOwner(const public_lib::Context *ctx, const ir::AstNode *targetNode,
                                    const ir::Identifier **identifier, ir::AstNode **owner)
{
    if (targetNode->IsETSTypeReference()) {
        auto *typeReference = targetNode->AsETSTypeReference();
        *identifier = typeReference->BaseName();
        if (*identifier != nullptr) {
            *owner = ark::es2panda::lsp::GetOwner(const_cast<ir::Identifier *>(*identifier));
        }
    } else if (targetNode->IsIdentifier()) {
        *identifier = targetNode->AsIdentifier();
        *owner = ark::es2panda::lsp::GetOwner(const_cast<ir::AstNode *>(targetNode));
    }
    *owner = ResolveImportBindingOwner(ctx, *owner);
}

void AddDefinitionAndExportInfo(SymbolId symbolId, const ReferenceInfo &ref, const ir::Identifier *identifier,
                                const ir::AstNode *owner)
{
    g_symbolDefinitions[symbolId] = ReferenceInfo(ref.fileName, ref.start, ref.length);
    g_symbolExportInfos.erase(symbolId);
    if (!ShouldCollectExportInfo(ref.fileName)) {
        return;
    }
    uint8_t exportFlags = EXPORT_NONE;
    const bool isExported = IsExportedDefinition(identifier, owner);
    if (isExported) {
        exportFlags |= static_cast<uint8_t>(EXPORT_NAMED);
    }
    if (IsDefaultExportDefinition(identifier, owner)) {
        exportFlags |= static_cast<uint8_t>(EXPORT_DEFAULT);
    }
    if (exportFlags == EXPORT_NONE) {
        return;
    }

    auto &exportInfo = g_symbolExportInfos[symbolId];
    exportInfo.flags |= exportFlags;
    exportInfo.symbolName = std::string(identifier->Name());
    exportInfo.fileName = ref.fileName;
    exportInfo.declType = ResolveDeclTypeForCompletion(identifier, owner);
    exportInfo.returnType = BuildDisplayNameForExport(exportInfo.declType, owner);
    exportInfo.sourceFile = ref.fileName;
}

void AddReferenceFromNode(const public_lib::Context *ctx, const ir::AstNode *targetNode,
                          std::unordered_set<std::string> &localDedup, FileIndexData &fileIndex)
{
    if (targetNode == nullptr) {
        return;
    }

    const ir::Identifier *identifier = nullptr;
    ir::AstNode *owner = nullptr;
    GetReferenceIdentifierAndOwner(ctx, targetNode, &identifier, &owner);

    const SymbolId symbolId = ResolveSymbolId(ctx, targetNode, identifier, owner);
    if (symbolId == 0) {
        return;
    }
    auto refInfo = BuildReferenceInfo(ctx, targetNode, identifier);
    if (!refInfo.has_value()) {
        return;
    }
    auto &[ref, end] = refInfo.value();
    if (!RegisterReference(symbolId, ref, end, localDedup, fileIndex)) {
        return;
    }
    if (owner == nullptr) {
        return;
    }
    const bool ownerIsImportAlias = owner->IsIdentifier() && IsImportOwnerIdentifier(owner->AsIdentifier());
    if (IsDefinitionNode(targetNode, owner) && !ownerIsImportAlias) {
        AddDefinitionAndExportInfo(symbolId, ref, identifier, owner);
    }
}

void CollectCompletionExportSymbols(const public_lib::Context *ctx, parser::Program *program, FileIndexData &fileIndex)
{
    if (ctx == nullptr || program == nullptr || ctx->GetChecker() == nullptr) {
        return;
    }
    const std::string fileName = std::string(program->SourceFilePath());
    if (fileName.empty() || !ShouldCollectExportInfo(fileName)) {
        return;
    }

    auto *checker = ctx->GetChecker()->AsETSChecker();
    auto *resolver = checker == nullptr ? nullptr : checker->GetNavigationExportClosureResolver();
    if (resolver == nullptr) {
        return;
    }

    for (const auto &exportEntry : resolver->GetVisibleNamespaceExports(resolver->GetSurface(program))) {
        const ir::AstNode *node = nullptr;
        const ir::Identifier *identifier = nullptr;
        if (exportEntry.entry.variable != nullptr && exportEntry.entry.variable->Declaration() != nullptr) {
            node = exportEntry.entry.variable->Declaration()->Node();
            if (node != nullptr && node->IsIdentifier()) {
                identifier = node->AsIdentifier();
            }
        }

        auto declType = exportEntry.entry.surface.program == nullptr ? ResolveDeclTypeForCompletion(identifier, node)
                                                                     : ir::AstNodeType::TS_MODULE_DECLARATION;
        std::string sourceFile = fileName;
        if (exportEntry.entry.originProgram != nullptr && !exportEntry.entry.originProgram->SourceFilePath().Empty()) {
            sourceFile = std::string(exportEntry.entry.originProgram->SourceFilePath());
        } else if (exportEntry.entry.surface.program != nullptr &&
                   !exportEntry.entry.surface.program->SourceFilePath().Empty()) {
            sourceFile = std::string(exportEntry.entry.surface.program->SourceFilePath());
        }
        fileIndex.completionExportSymbols.push_back(
            ExportSymbolInfo {static_cast<uint8_t>(EXPORT_NAMED), exportEntry.exportedName, fileName, declType,
                              BuildDisplayNameForExport(declType, node), std::move(sourceFile)});
    }
}

bool IsSyntheticInterfaceSetterParam(const ir::AstNode *node)
{
    if (node == nullptr || !node->IsIdentifier()) {
        return false;
    }
    const auto *paramExpr = node->Parent();
    if (paramExpr == nullptr || !paramExpr->IsETSParameterExpression()) {
        return false;
    }
    const auto *func = paramExpr->Parent();
    if (func == nullptr || !func->IsScriptFunction() || !func->AsScriptFunction()->IsSetter()) {
        return false;
    }
    const auto *funcExpr = func->Parent();
    if (funcExpr == nullptr || !funcExpr->IsFunctionExpression()) {
        return false;
    }
    const auto *setter = funcExpr->Parent();
    if (setter == nullptr || !setter->IsMethodDefinition()) {
        return false;
    }
    const auto *setterMethod = setter->AsMethodDefinition();
    const auto *setterParent = setterMethod->Parent();
    // Prefer the explicit lowering link from the synthesized setter back to its class property.
    if (setterParent != nullptr && setterParent->IsMethodDefinition() && setterParent->OriginalNode() != nullptr &&
        setterParent->OriginalNode()->IsClassProperty()) {
        return true;
    }
    // Fallback for lowered interface property setters lacking OriginalNode(): the synthesized
    // parameter reuses the property identifier's source range, whereas a user-written
    // `set x(x: T)` has the parameter after `(` so its start index never matches setterKey's.
    const auto *setterKey = setterMethod->Key();
    return setterKey != nullptr && setterKey->IsIdentifier() && setterKey->Start().index == node->Start().index &&
           setterKey->AsIdentifier()->Name() == node->AsIdentifier()->Name();
}

void ProcessNodeForSymbolIndex(const public_lib::Context *ctx, ir::AstNode *node,
                               const std::unordered_set<const ir::AstNode *> &handledReExportIdentifiers,
                               std::unordered_set<std::string> &localDedup, FileIndexData &fileIndex)
{
    auto *targetNode = node->OriginalNode() != nullptr ? node->OriginalNode() : node;
    if (handledReExportIdentifiers.find(node) != handledReExportIdentifiers.end() ||
        handledReExportIdentifiers.find(targetNode) != handledReExportIdentifiers.end()) {
        return;
    }
    if (targetNode == nullptr) {
        return;
    }

    if (targetNode->IsETSTypeReference()) {
        AddReferenceFromNode(ctx, targetNode, localDedup, fileIndex);
        return;
    }

    if (!targetNode->IsIdentifier() || IsSyntheticInterfaceSetterParam(targetNode)) {
        return;
    }
    AddReferenceFromNode(ctx, targetNode, localDedup, fileIndex);
}

void AddFileReferenceFromImportDecl(const public_lib::Context *ctx, const ir::ETSImportDeclaration *importDecl,
                                    std::unordered_set<std::string> &localDedup, FileIndexData &fileIndex)
{
    if (importDecl == nullptr || importDecl->Source() == nullptr || !importDecl->Source()->IsStringLiteral()) {
        return;
    }

    std::string sourcePath = std::string(importDecl->ResolvedSource());
    if (sourcePath.empty() && importDecl->ImportInfo().HasSpecifiedDeclPath()) {
        sourcePath = std::string(importDecl->DeclPath());
    }
    if (sourcePath.empty() && importDecl->Source() != nullptr) {
        sourcePath = std::string(importDecl->Source()->Str());
    }
    if (sourcePath.empty()) {
        return;
    }

    const auto *sourceLiteral = importDecl->Source();
    const size_t start = sourceLiteral->Start().index;
    const size_t end = sourceLiteral->End().index;
    if (end <= start) {
        return;
    }

    const std::string refFileName = GetNodeFileName(importDecl, ctx);
    ReferenceInfo refInfo(refFileName, start, end - start);
    const auto symbolId = BuildFileReferenceSymbolId(sourcePath);
    const std::string dedupKey = "file-ref:" + std::to_string(symbolId) + ":" + refFileName + ":" +
                                 std::to_string(refInfo.start) + ":" + std::to_string(refInfo.length);
    if (!localDedup.insert(dedupKey).second) {
        return;
    }

    fileIndex.references.emplace_back(symbolId, refInfo);
    g_symbolReferences[symbolId].push_back(refInfo);
    g_registrationTouchedSymbols.insert(symbolId);
}

void BuildImportFileReferencesForProgram(const public_lib::Context *ctx, parser::Program *program,
                                         std::unordered_set<std::string> &localDedup, FileIndexData &fileIndex)
{
    if (program == nullptr || program->Ast() == nullptr || !program->Ast()->IsETSModule()) {
        return;
    }
    for (auto *statement : program->Ast()->AsETSModule()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }
        AddFileReferenceFromImportDecl(ctx, statement->AsETSImportDeclaration(), localDedup, fileIndex);
    }
}

parser::Program *FindExternalProgram(parser::Program *program, const std::string &sourcePath)
{
    auto *externalPrograms = program->GetExternalPrograms();
    if (externalPrograms == nullptr) {
        return nullptr;
    }
    parser::Program *result = nullptr;
    auto findMatchingProgram = [&result, &sourcePath](parser::Program *candidate) {
        if (result == nullptr && candidate != nullptr &&
            (candidate->SourceFilePath().Is(sourcePath) || candidate->AbsoluteName().Is(sourcePath))) {
            result = candidate;
        }
    };
    for (const auto &[_, candidate] : externalPrograms->Direct()) {
        findMatchingProgram(candidate);
    }
    externalPrograms->template Visit<false>(
        [&findMatchingProgram](auto *candidate) { findMatchingProgram(candidate); });
    return result;
}

std::unordered_map<std::string, ir::AstNode *> CollectExportedSymbolOwners(parser::Program *program)
{
    std::unordered_map<std::string, ir::AstNode *> result {};
    if (program == nullptr || program->Ast() == nullptr) {
        return result;
    }
    program->Ast()->IterateRecursively([&result](ir::AstNode *node) {
        auto *targetNode = node->OriginalNode() != nullptr ? node->OriginalNode() : node;
        if (targetNode == nullptr || !targetNode->IsIdentifier()) {
            return;
        }
        auto *identifier = targetNode->AsIdentifier();
        auto *owner = ark::es2panda::lsp::GetOwner(targetNode);
        const bool isDefaultExport = IsDefaultExportDefinition(identifier, owner);
        if (!IsDefinitionNode(targetNode, owner) || (!IsExportedDefinition(identifier, owner) && !isDefaultExport)) {
            return;
        }
        const std::string exportedName = isDefaultExport ? "default" : std::string(identifier->Name());
        result.emplace(exportedName, owner);
    });
    return result;
}

struct ReExportIndexState {
    const public_lib::Context *ctx;
    parser::Program *program;
    std::unordered_set<const ir::AstNode *> &handledIdentifiers;
    std::unordered_set<std::string> &localDedup;
    FileIndexData &fileIndex;
};

void AddReExportReference(const ReExportIndexState &state, const ir::Identifier *identifier, SymbolId symbolId)
{
    if (identifier == nullptr || symbolId == 0) {
        return;
    }
    auto refInfo = BuildReferenceInfo(state.ctx, identifier, identifier);
    if (!refInfo.has_value()) {
        return;
    }
    auto &[ref, end] = refInfo.value();
    RegisterReference(symbolId, ref, end, state.localDedup, state.fileIndex);
}

ir::AstNode *ResolveReExportOwnerFromBinding(const public_lib::Context *ctx, const ir::ImportSpecifier *specifier)
{
    if (ctx == nullptr || specifier == nullptr || specifier->Local() == nullptr ||
        specifier->Local()->Variable() == nullptr || ctx->GetChecker() == nullptr) {
        return nullptr;
    }
    auto *resolver = ctx->GetChecker()->AsETSChecker()->GetNavigationExportClosureResolver();
    if (resolver == nullptr) {
        return nullptr;
    }
    auto *variable = resolver->ResolveEffectiveImportVariable(specifier->Local()->Variable(),
                                                              checker::ImportBindingResolveOptions {false, false});
    if (variable == nullptr || variable->Declaration() == nullptr) {
        return nullptr;
    }
    auto *identifier = ark::es2panda::lsp::GetIdentifier(variable->Declaration()->Node());
    return identifier != nullptr && identifier->IsIdentifier() ? identifier : nullptr;
}

ir::AstNode *ResolveReExportOwnerFromSource(parser::Program *program, const ir::ETSImportDeclaration *importDecl,
                                            util::StringView importedName)
{
    std::string sourcePath = std::string(importDecl->ResolvedSource());
    if (sourcePath.empty() && importDecl->ImportInfo().HasSpecifiedDeclPath()) {
        sourcePath = std::string(importDecl->DeclPath());
    }
    const auto exportedSymbols = CollectExportedSymbolOwners(FindExternalProgram(program, sourcePath));
    const auto symbolIt = exportedSymbols.find(std::string(importedName));
    return symbolIt == exportedSymbols.end() ? nullptr : symbolIt->second;
}

void BuildReExportReferenceForSpecifier(const ReExportIndexState &state, const ir::ETSImportDeclaration *importDecl,
                                        ir::AstNode *specifier)
{
    if (specifier == nullptr || !specifier->IsImportSpecifier()) {
        return;
    }
    auto *importSpecifier = specifier->AsImportSpecifier();
    const auto *imported = importSpecifier->Imported();
    if (imported == nullptr) {
        return;
    }
    const auto importedName = varbinder::NormalizeReExportName(imported->Name());
    auto *symbolOwner = ResolveReExportOwnerFromBinding(state.ctx, importSpecifier);
    if (symbolOwner == nullptr) {
        symbolOwner = ResolveReExportOwnerFromSource(state.program, importDecl, importedName);
    }
    if (symbolOwner == nullptr) {
        return;
    }
    const auto *local = importSpecifier->Local();
    const auto symbolId = BuildSymbolId(symbolOwner, local == nullptr ? imported : local, state.ctx);
    state.handledIdentifiers.insert(imported);
    if (local != nullptr) {
        state.handledIdentifiers.insert(local);
    }
    if (imported->Name() == importedName) {
        AddReExportReference(state, imported, symbolId);
    }
    AddReExportReference(state, local, symbolId);
}

void BuildReExportReferencesForProgram(const ReExportIndexState &state)
{
    if (state.program == nullptr || state.program->Ast() == nullptr || !state.program->Ast()->IsETSModule()) {
        return;
    }
    for (auto *statement : state.program->Ast()->AsETSModule()->Statements()) {
        if (statement == nullptr || !statement->IsETSReExportDeclaration()) {
            continue;
        }
        auto *importDecl = statement->AsETSReExportDeclaration()->GetETSImportDeclarations();
        if (importDecl == nullptr) {
            continue;
        }
        for (auto *specifier : importDecl->Specifiers()) {
            BuildReExportReferenceForSpecifier(state, importDecl, specifier);
        }
    }
}

// Dynamic SDK declaration files are immutable: once indexed, re-indexing them (for
// example from another context's externals) is skipped so that the contributions of the
// explicit declaration indexing - in particular the dynamic module symbol keys - are
// preserved. User files keep the remove-and-rebuild behaviour for content updates.
// The '/api/' + '@'-file heuristic is shared with isSdkInternalModule in completions.cpp
// (module specifier suggestions) - update both together.
// SDK declaration files (both the interop declarations and the static api declarations)
// are immutable: once indexed, re-indexing them (for example from another context's
// externals on every reference query) is skipped, so repeated queries neither redo the
// work nor drop the contributions of the explicit declaration indexing - in particular
// the dynamic module symbol keys. User files keep the remove-and-rebuild behaviour for
// content updates.
// The path segments match the SDK layouts the arktsconfig generator walks: 'ets/static/api'
// and the interop declaration directories of either SDK root - the dynamic root
// ('<sdk>/../dynamic/build-tools/interop/<category>/@x.d.ets') and the legacy static root
// ('<sdk>/../static/build-tools/interop/declaration/<category>/@x.d.ets').
bool IsImmutableSdkDeclFile(const std::string &fileName)
{
    static constexpr std::string_view INTEROP_DECL_SEGMENT = "build-tools/interop/";
    // Both the current '.ats' static naming and the legacy interop '.d.ets' one are
    // immutable SDK declarations; a mixed SDK tree must snapshot either.
    static constexpr std::string_view DECL_SUFFIXES[] = {".d.ats", ".d.ets"};
    const std::string normalized = NormalizeLspFilePath(fileName);
    // Only the declaration files are immutable; the sibling bridge/*.ts sources under the
    // same interop directories are not part of the indexed content.
    bool isDeclaration = false;
    for (const auto suffix : DECL_SUFFIXES) {
        if (normalized.size() >= suffix.size() &&
            normalized.compare(normalized.size() - suffix.size(), suffix.size(), suffix) == 0) {
            isDeclaration = true;
            break;
        }
    }
    if (!isDeclaration) {
        return false;
    }
    if (normalized.find(INTEROP_DECL_SEGMENT) != std::string::npos ||
        normalized.find("/static/kits/@kit.") != std::string::npos) {
        return true;
    }
    static constexpr std::string_view STATIC_API_SEGMENT = "/api/";
    // Every SDK declaration under the api directory is immutable, including the legacy
    // category subdirectories (api/arkui/..., api/application/...) whose files do not
    // carry the '@' prefix: the whole SDK api tree is read-only content. A project may
    // legitimately own an 'api' directory as well, so the check anchors on the SDK
    // install path segment (the same layout anchor ShouldCollectExportInfo uses)
    // instead of the '@' file-name prefix.
    if (normalized.find(STATIC_API_SEGMENT) == std::string::npos) {
        return false;
    }
    static constexpr std::string_view SDK_INSTALL_ANCHOR = "/sdk/default/openharmony/ets/";
    return normalized.find(SDK_INSTALL_ANCHOR) != std::string::npos;
}

static bool IsIndexedDeclaration(ir::AstNodeType kind)
{
    using Kind = ir::AstNodeType;
    return kind == Kind::CLASS_DECLARATION || kind == Kind::METHOD_DEFINITION || kind == Kind::CLASS_PROPERTY ||
           kind == Kind::TS_INTERFACE_DECLARATION || kind == Kind::TS_TYPE_ALIAS_DECLARATION;
}

static ir::AstNode *BoundDeclaration(varbinder::Variable *variable)
{
    if (variable == nullptr || variable->Declaration() == nullptr) {
        return nullptr;
    }
    auto *node = variable->Declaration()->Node();
    if (node != nullptr && (node->IsClassDefinition() || node->IsScriptFunction())) {
        node = node->Parent();
    }
    return node;
}

static varbinder::Scope *MemberScope(ir::AstNode *node)
{
    if (node->IsClassDeclaration()) {
        return node->AsClassDeclaration()->Definition()->Scope();
    }
    return node->IsTSInterfaceDeclaration() ? node->AsTSInterfaceDeclaration()->Scope() : nullptr;
}

// An import binding may resolve to a declaration in another program. Keep the local
// specifier's span instead, including for `import type X from ...`.
static void SnapshotDefaultImports(parser::Program *program, FileIndexData &file)
{
    for (auto *statement : program->Ast()->Statements()) {
        if (statement == nullptr || !statement->IsETSImportDeclaration()) {
            continue;
        }
        for (auto *spec : statement->AsETSImportDeclaration()->Specifiers()) {
            if (spec == nullptr || !spec->IsImportDefaultSpecifier()) {
                continue;
            }
            const auto *id = spec->AsImportDefaultSpecifier()->Local();
            if (id != nullptr && id->Start().Program() == program) {
                file.declarations[std::string(id->Name())].push_back(
                    {spec->Type(), std::nullopt, 0, 0, id->Start().index, id->End().index});
            }
        }
    }
}

// The shared traversal state of the value-only binding snapshot: the owning program, the
// visited-declaration dedup set and the destination snapshot.
struct BoundDeclarationRecorder {
    parser::Program *program;
    std::unordered_set<ir::AstNode *> &seen;
    FileIndexData &file;
};

static void CollectScopeBindings(const BoundDeclarationRecorder &recorder, varbinder::Scope *scope, size_t parent);

// Records one bound declaration (plus its default-export marker) in the value-only snapshot
// and descends into its member scope.
static void RecordBoundDeclaration(const BoundDeclarationRecorder &recorder, ir::AstNode *node, size_t parent)
{
    if (node == nullptr || !IsIndexedDeclaration(node->Type()) || !recorder.seen.insert(node).second) {
        return;
    }
    std::vector<NodeInfo> infos;
    GetNodeInfoHandlers().at(node->Type())(node, infos);
    if (infos.empty()) {
        return;
    }
    const auto &info = infos.front();
    auto *id = ExtractIdentifierFromNode(node, &info);
    if (id == nullptr || id->Start().Program() != recorder.program) {
        return;
    }
    const size_t symbol = recorder.seen.size();
    recorder.file.declarations[info.name].push_back(
        {info.kind, info.paramNumber, parent, symbol, id->Start().index, id->End().index});
    // MatchExportDefaultDeclaration reports the flagged declaration, not the export line.
    if (parent == 0 && info.name != "default" && node->IsDefaultExported() && GetDeclarationIdent(node) == id) {
        recorder.file.declarations[info.name].push_back(
            {ir::AstNodeType::EXPORT_DEFAULT_DECLARATION, std::nullopt, 0, symbol, id->Start().index, id->End().index});
    }
    CollectScopeBindings(recorder, MemberScope(node), symbol);
}

// A method binding also contributes its overloads as declarations of the same parent scope.
static void RecordBoundDeclarationWithOverloads(const BoundDeclarationRecorder &recorder, ir::AstNode *node,
                                                size_t parent)
{
    RecordBoundDeclaration(recorder, node, parent);
    if (node == nullptr || !node->IsMethodDefinition()) {
        return;
    }
    for (auto *overload : node->AsMethodDefinition()->Overloads()) {
        RecordBoundDeclaration(recorder, overload, parent);
    }
}

// A class scope aggregates the declarations and members of its static and instance parts.
static void CollectClassScopeParts(const BoundDeclarationRecorder &recorder, varbinder::ClassScope *cls, size_t parent)
{
    const auto parts = {
        cls->StaticDeclScope(),    cls->StaticFieldScope(),    cls->StaticMethodScope(), cls->InstanceDeclScope(),
        cls->InstanceFieldScope(), cls->InstanceMethodScope(), cls->TypeAliasScope(),
    };
    for (auto *part : parts) {
        CollectScopeBindings(recorder, part, parent);
    }
}

static void CollectScopeBindings(const BoundDeclarationRecorder &recorder, varbinder::Scope *scope, size_t parent)
{
    if (scope == nullptr) {
        return;
    }
    if (scope->IsClassScope()) {
        CollectClassScopeParts(recorder, scope->AsClassScope(), parent);
    }
    for (const auto &binding : scope->Bindings()) {
        RecordBoundDeclarationWithOverloads(recorder, BoundDeclaration(binding.second), parent);
    }
}

static void SnapshotBindings(parser::Program *program, FileIndexData &file)
{
    SnapshotDefaultImports(program, file);
    std::unordered_set<ir::AstNode *> seen;
    BoundDeclarationRecorder recorder {program, seen, file};
    if (program->GlobalClass() != nullptr) {
        CollectScopeBindings(recorder, program->GlobalClass()->Scope(), 0);
    }
    CollectScopeBindings(recorder, program->Ast()->Scope(), 0);
}

static void CacheBoundDeclarations(parser::Program *program, const std::string &path)
{
    auto &file = g_fileIndices[path];
    if (file.declarations.empty()) {
        file.source = program->SourceCode();
        SnapshotBindings(program, file);
    }
}

bool BuildSymbolReferenceIndexForProgram(const public_lib::Context *ctx, parser::Program *program)
{
    const std::string fileName = NormalizeLspFilePath(std::string(program->SourceFilePath()));
    const bool sdk = IsImmutableSdkDeclFile(fileName);
    const auto previous = g_fileIndices.find(fileName);
    if (sdk && previous != g_fileIndices.end() && previous->second.referencesBuilt &&
        previous->second.source == program->SourceCode()) {
        return true;
    }
    g_registrationTouchedSymbols.clear();
    RemoveFileContributions(fileName);

    FileIndexData fileIndex {};
    fileIndex.referencesBuilt = true;
    fileIndex.source = std::string(program->SourceCode());

    std::unordered_set<std::string> localDedup {};
    std::unordered_set<const ir::AstNode *> handledReExportIdentifiers {};
    BuildImportFileReferencesForProgram(ctx, program, localDedup, fileIndex);
    ReExportIndexState reExportState {ctx, program, handledReExportIdentifiers, localDedup, fileIndex};
    BuildReExportReferencesForProgram(reExportState);
    auto *astRoot = reinterpret_cast<ir::AstNode *>(program->Ast());
    astRoot->IterateRecursively([ctx, &handledReExportIdentifiers, &localDedup, &fileIndex](ir::AstNode *node) {
        ProcessNodeForSymbolIndex(ctx, node, handledReExportIdentifiers, localDedup, fileIndex);
    });
    if (sdk && fileName.find("build-tools/interop/") == std::string::npos) {
        SnapshotBindings(program, fileIndex);
    }

    CollectCompletionExportSymbols(ctx, program, fileIndex);

    std::sort(fileIndex.symbolOccurrences.begin(), fileIndex.symbolOccurrences.end(),
              // CC-OFFNXT(G.FMT.06-CPP) project code style
              [](const SymbolOccurrence &lhs, const SymbolOccurrence &rhs) {
                  if (lhs.start != rhs.start) {
                      return lhs.start < rhs.start;
                  }
                  return lhs.end < rhs.end;  // CC-OFF(G.FMT.02-CPP) project code style
              });

    for (const auto symbolId : g_registrationTouchedSymbols) {
        auto refsIt = g_symbolReferences.find(symbolId);
        if (refsIt != g_symbolReferences.end()) {
            DeduplicateAndSortReferences(refsIt->second);
        }
    }
    g_registrationTouchedSymbols.clear();

    g_fileIndices[fileName] = std::move(fileIndex);
    return true;
}

}  // namespace

// Resolve each name only in the preceding symbol's scope, never in an unrelated descendant.
static const IndexedDeclaration *FindIndexedDeclaration(const FileIndexData &file, const NodeInfo &info,
                                                        const IndexedDeclaration *scope)
{
    auto it = file.declarations.find(info.name);
    if (it == file.declarations.end()) {
        return nullptr;
    }
    const IndexedDeclaration *first = nullptr;
    for (const auto &entry : it->second) {
        if (entry.kind != info.kind || entry.parent != (scope == nullptr ? 0 : scope->symbol)) {
            continue;
        }
        if (!info.paramNumber.has_value() || entry.arity == info.paramNumber) {
            return &entry;
        }
        if (first == nullptr) {
            first = &entry;
        }
    }
    return first;
}

// External programs retain disk CRLFs. The binding layer supplies LF text and expects
// positions in that text. Keep the compiler's byte offsets intact in the shared index.
static DefinitionInfo NodeDefinitionSpan(const std::string &fileName, const std::string &source,
                                         std::string_view original, size_t begin, size_t end)
{
    if (begin >= end || end > original.size() || original.size() < source.size()) {
        return {"", 0, 0};
    }
    size_t removed = 0;
    size_t beforeBegin = 0;
    size_t beforeEnd = 0;
    size_t cursor = 0;
    const std::string_view text(source);
    while (removed < original.size() - text.size()) {
        const auto cr = original.find("\r\n", cursor);
        if (cr == std::string_view::npos ||
            original.substr(cursor, cr - cursor) != text.substr(cursor - removed, cr - cursor)) {
            return {"", 0, 0};
        }
        beforeBegin += cr < begin ? 1U : 0U;
        beforeEnd += cr < end ? 1U : 0U;
        ++removed;
        cursor = cr + 1;
    }
    if (original.substr(cursor) != text.substr(cursor - removed)) {
        return {"", 0, 0};
    }
    const auto start = ByteOffsetToCodePointOffset(source, begin - beforeBegin);
    return {fileName, start, ByteOffsetToCodePointOffset(source, end - beforeEnd) - start};
}

static bool IsModuleAnchor(const std::vector<NodeInfo *> &chain)
{
    if (chain.size() != 1 || chain.front() == nullptr || chain.front()->name.empty()) {
        return false;
    }
    using Kind = ir::AstNodeType;
    const auto kind = chain.front()->kind;
    return kind == Kind::IMPORT_DEFAULT_SPECIFIER || kind == Kind::EXPORT_DEFAULT_DECLARATION ||
           kind == Kind::EXPORT_SPECIFIER;
}

DefinitionInfo GetIndexedNodeDefinition(const std::string &fileName, const std::string &source,
                                        const std::vector<NodeInfo *> &chain)
{
    const bool anchor = IsModuleAnchor(chain);
    // Lowering drops `export { x }`. Use the same live-code matcher as the AST fallback
    // on the caller's normalized text, even if this Kit was not compiled.
    if (anchor && chain.front()->kind == ir::AstNodeType::EXPORT_SPECIFIER) {
        const auto &name = chain.front()->name;
        const auto pos = FindNameInPlainExportStatement(source, name);
        if (pos == std::string::npos) {
            return {"", 0, 0};
        }
        return NodeDefinitionSpan(fileName, source, source, pos, pos + name.size());
    }
    const auto file = g_fileIndices.find(NormalizeLspFilePath(fileName));
    if (file == g_fileIndices.end()) {
        return {"", 0, 0};
    }
    const IndexedDeclaration *scope = nullptr;
    for (const auto *info : chain) {
        if (!anchor && (info == nullptr || !IsIndexedDeclaration(info->kind))) {
            return {"", 0, 0};
        }
        scope = FindIndexedDeclaration(file->second, *info, scope);
        if (scope == nullptr) {
            return {"", 0, 0};
        }
    }
    if (scope == nullptr) {
        return {"", 0, 0};
    }
    return NodeDefinitionSpan(fileName, source, file->second.source, scope->start, scope->end);
}

// The binding may name an overload set: the queried arity selects the matching overload node.
static ir::AstNode *FindMatchingOverload(ir::MethodDefinition *method, size_t paramNumber)
{
    for (auto *overload : method->Overloads()) {
        if (overload->Function()->Params().size() == paramNumber) {
            return overload;
        }
    }
    return nullptr;
}

static ir::AstNode *LookupBinding(varbinder::Scope *scope, const NodeInfo &info)
{
    if (scope == nullptr) {
        return nullptr;
    }
    const auto name = util::StringView(std::string_view(info.name));
    auto *node = BoundDeclaration(scope->FindLocal(name, varbinder::ResolveBindingOptions::ALL));
    if (node == nullptr || node->Type() != info.kind) {
        return nullptr;
    }
    if (node->IsMethodDefinition() && info.paramNumber.has_value() &&
        node->AsMethodDefinition()->Function()->Params().size() != *info.paramNumber) {
        auto *overload = FindMatchingOverload(node->AsMethodDefinition(), *info.paramNumber);
        if (overload != nullptr) {
            return overload;
        }
    }
    return node;
}

// The original program when it already carries 'path', otherwise the matching external program.
// A module alias or an interop declaration is not the original source file.
static parser::Program *ResolveDefinitionProgram(parser::Program *program, const std::string &path)
{
    if (NormalizeLspFilePath(std::string(program->SourceFilePath())) == path) {
        return program;
    }
    program = FindExternalProgram(program, path);
    if (program == nullptr || NormalizeLspFilePath(std::string(program->SourceFilePath())) != path) {
        return nullptr;
    }
    return program;
}

// Module anchors resolve through the indexed declarations of the bound program's snapshot.
static DefinitionInfo GetModuleAnchorDefinition(parser::Program *program, const std::string &path,
                                                const std::string &fileName, const std::string &source,
                                                const std::vector<NodeInfo *> &chain)
{
    const auto existing = g_fileIndices.find(path);
    if (existing != g_fileIndices.end() && existing->second.source != program->SourceCode()) {
        return {"", 0, 0};
    }
    CacheBoundDeclarations(program, path);
    return GetIndexedNodeDefinition(fileName, source, chain);
}

// Walks the node-info chain through the live program's scopes, resolving each name in the
// preceding symbol's scope.
static ir::AstNode *ResolveBoundChainNode(parser::Program *program, const std::vector<NodeInfo *> &chain)
{
    auto *global = program->GlobalClass();
    ir::AstNode *node = nullptr;
    for (const auto *info : chain) {
        if (info == nullptr || !IsIndexedDeclaration(info->kind)) {
            return nullptr;
        }
        if (node == nullptr) {
            node = global != nullptr ? LookupBinding(global->Scope(), *info) : nullptr;
            if (node == nullptr) {
                node = LookupBinding(program->Ast()->Scope(), *info);
            }
        } else {
            node = LookupBinding(MemberScope(node), *info);
        }
        if (node == nullptr) {
            return nullptr;
        }
    }
    return node;
}

DefinitionInfo GetBoundNodeDefinition(es2panda_Context *context, const std::string &fileName, const std::string &source,
                                      const std::vector<NodeInfo *> &chain)
{
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *program = ctx == nullptr ? nullptr : ctx->parserProgram;
    const auto path = NormalizeLspFilePath(fileName);
    if (program == nullptr || chain.empty()) {
        return {"", 0, 0};
    }
    program = ResolveDefinitionProgram(program, path);
    if (program == nullptr || program->Ast() == nullptr) {
        return {"", 0, 0};
    }
    if (IsModuleAnchor(chain)) {
        return GetModuleAnchorDefinition(program, path, fileName, source, chain);
    }
    auto *node = ResolveBoundChainNode(program, chain);
    if (node == nullptr) {
        return {"", 0, 0};
    }
    auto *id = ExtractIdentifierFromNode(node, chain.back());
    if (id == nullptr || id->Start().Program() != program) {
        return {"", 0, 0};
    }
    const auto original = program->SourceCode();
    auto result = NodeDefinitionSpan(fileName, source, original, id->Start().index, id->End().index);
    if (result.length == 0) {
        return result;
    }
    // The caller may release this program immediately. Do not build references or retain binder pointers.
    auto it = g_fileIndices.find(path);
    if (it != g_fileIndices.end() && it->second.source != original) {
        RemoveFileContributions(path);
    }
    CacheBoundDeclarations(program, path);
    return result;
}

void SnapshotSdkDeclarations(es2panda_Context *context)
{
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *root = ctx == nullptr ? nullptr : ctx->parserProgram;
    auto *external = root == nullptr ? nullptr : root->GetExternalPrograms();
    if (external == nullptr) {
        return;
    }
    // Direct inputs and transitive imports may overlap. Never replace an active project's
    // reference index with Kit bindings, or mark a declaration-only entry as referencesBuilt.
    auto snapshot = [](parser::Program *program) {
        if (program == nullptr || program->Ast() == nullptr) {
            return;
        }
        const auto path = NormalizeLspFilePath(std::string(program->SourceFilePath()));
        if (path.find("build-tools/interop/") != std::string::npos || !IsImmutableSdkDeclFile(path)) {
            return;
        }
        auto it = g_fileIndices.find(path);
        if (it != g_fileIndices.end()) {
            if (it->second.referencesBuilt || it->second.source == program->SourceCode()) {
                return;
            }
            g_fileIndices.erase(it);
        }
        CacheBoundDeclarations(program, path);
    };
    for (const auto &[_, program] : external->Direct()) {
        snapshot(program);
    }
    external->template Visit<false>([&snapshot](auto *program) { snapshot(program); });
    snapshot(root);
}

void InitSymbolReferenceIndex()
{
    g_fileIndices.clear();
    g_symbolReferences.clear();
    g_symbolDefinitions.clear();
    g_symbolExportInfos.clear();
    g_registrationTouchedSymbols.clear();
}

void ClearSymbolReferenceIndex()
{
    InitSymbolReferenceIndex();
}

bool BuildSymbolReferenceIndexForContext(es2panda_Context *context)
{
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    if (ctx->parserProgram == nullptr || ctx->parserProgram->Ast() == nullptr) {
        return false;
    }

    return BuildSymbolReferenceIndexForProgram(ctx, ctx->parserProgram);
}

bool BuildSymbolReferenceIndexForContextWithExternal(es2panda_Context *context)
{
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    bool buildSuccess = true;
    std::unordered_set<std::string> indexedFiles {};

    auto buildIfNeeded = [ctx, &buildSuccess, &indexedFiles](parser::Program *program) {
        if (program == nullptr || program->Ast() == nullptr) {
            return;
        }
        const auto rawName = !program->AbsoluteName().Empty() ? program->AbsoluteName() : program->SourceFilePath();
        std::string fileName = NormalizeLspFilePath(std::string(rawName));
        if (!indexedFiles.emplace(fileName).second) {
            return;
        }
        buildSuccess = BuildSymbolReferenceIndexForProgram(ctx, program) && buildSuccess;
    };

    // An external MODULE-kind program whose file the arktsconfig records as a dynamic
    // dependency was resolved through a 'paths' mapping instead of its 'dependencies' entry
    // (e.g. the module-root mapping of a hybrid dependency catching a file whose declaration
    // key is missing) and has been parsed with static semantics. Its symbols are provided by
    // the indexed declaration programs, so the statically parsed copy is skipped. The main
    // program keeps its index so the queried file is still indexed as compiled, including
    // when a dynamic source is opened directly for editing.
    const auto *arkTsConfig = GetArkTsConfigOrNull(ctx);
    auto buildExternalIfNeeded = [&buildIfNeeded, arkTsConfig](parser::Program *program) {
        if (arkTsConfig != nullptr && program != nullptr &&
            program->GetModuleKind() == parser::Program::ModuleKind::MODULE &&
            IsDynamicDependencyFile(std::string(program->AbsoluteName()), *arkTsConfig)) {
            return;
        }
        buildIfNeeded(program);
    };

    auto *externalSources = ctx->parserProgram->GetExternalPrograms();
    if (externalSources != nullptr) {
        for (const auto &[_, program] : externalSources->Direct()) {
            buildExternalIfNeeded(program);
        }

        // Traverse transitive externals across all module kinds:
        // MODULE, SOURCE_DECL, PACKAGE, ETSCACHE_DECL.
        externalSources->template Visit<false>(
            [&buildExternalIfNeeded](auto *program) { buildExternalIfNeeded(program); });
    }

    buildIfNeeded(ctx->parserProgram);
    return buildSuccess;
}

bool RemoveSymbolReferenceIndexForFile(const std::string &fileName)
{
    const auto before = g_fileIndices.size();
    RemoveFileContributions(fileName);
    return g_fileIndices.size() < before;
}

References GetReferencesAtPositionFromIndex(es2panda_Context *context, size_t position)
{
    References result {};
    if (context == nullptr) {
        return result;
    }

    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    const std::string fileName = NormalizeLspFilePath(ctx->sourceFileName);
    auto fileIt = g_fileIndices.find(fileName);
    if (fileIt == g_fileIndices.end() && ctx->parserProgram != nullptr) {
        fileIt = g_fileIndices.find(NormalizeLspFilePath(std::string(ctx->parserProgram->SourceFilePath())));
    }
    if (fileIt == g_fileIndices.end()) {
        return result;
    }

    SymbolId hitSymbol = 0;
    size_t hitLength = static_cast<size_t>(-1);
    for (const auto &occurrence : fileIt->second.symbolOccurrences) {
        if (position < occurrence.start || position >= occurrence.end) {
            continue;
        }
        const size_t currentLength = occurrence.end - occurrence.start;
        if (currentLength <= hitLength) {
            hitLength = currentLength;
            hitSymbol = occurrence.symbolId;
        }
    }

    if (hitSymbol == 0) {
        return result;
    }

    auto refsIt = g_symbolReferences.find(hitSymbol);
    if (refsIt == g_symbolReferences.end()) {
        return result;
    }

    auto refs = refsIt->second;
    auto defIt = g_symbolDefinitions.find(hitSymbol);
    if (defIt != g_symbolDefinitions.end()) {
        const auto &defRef = defIt->second;
        result.definitionInfo = DefinitionInfo(defRef.fileName, defRef.start, defRef.length);
    }

    // The definition occurrence stays in the reference list: a symbol whose only
    // declaration-side occurrence is the definition (for example a single SDK
    // declaration) must still report that location as a reference. The rename
    // locations consumer merges the two fields through a location set and keeps
    // reporting the declaration exactly once.
    DeduplicateAndSortReferences(refs);
    result.referenceInfos = std::move(refs);
    return result;
}

SymbolId ResolveSymbolIdForNode(es2panda_Context *context, ir::AstNode *node)
{
    if (node == nullptr) {
        return 0;
    }
    auto *ctx = reinterpret_cast<public_lib::Context *>(context);
    auto *targetNode = node->OriginalNode() != nullptr ? node->OriginalNode() : node;
    if (targetNode == nullptr) {
        return 0;
    }
    const ir::Identifier *identifier = nullptr;
    ir::AstNode *owner = nullptr;
    GetReferenceIdentifierAndOwner(ctx, targetNode, &identifier, &owner);
    return ResolveSymbolId(ctx, targetNode, identifier, owner);
}

DefinitionInfo GetDefinitionDataBySymbolId(uint64_t symbolId)
{
    DefinitionInfo result {"", 0, 0};
    if (symbolId == 0) {
        return result;
    }
    auto defIt = g_symbolDefinitions.find(symbolId);
    if (defIt == g_symbolDefinitions.end()) {
        return result;
    }
    const auto &defRef = defIt->second;
    return DefinitionInfo(defRef.fileName, defRef.start, defRef.length);
}

References GetFileReferencesFromIndex(es2panda_Context *context, const std::string &searchFileName,
                                      bool isPackageModule)
{
    References result {};
    if (context == nullptr || searchFileName.empty()) {
        return result;
    }

    std::string searchTarget = searchFileName;
    if (isPackageModule) {
        const auto pos = searchFileName.find_last_of("/\\");
        if (pos == std::string::npos) {
            return result;
        }
        searchTarget = searchFileName.substr(0, pos);
    }

    const auto symbolId = BuildFileReferenceSymbolId(searchTarget);
    auto refsIt = g_symbolReferences.find(symbolId);
    if (refsIt == g_symbolReferences.end()) {
        return result;
    }

    auto refs = refsIt->second;
    DeduplicateAndSortReferences(refs);
    result.referenceInfos = std::move(refs);
    return result;
}

std::string GetIndexedFileSource(const std::string &fileName)
{
    auto it = g_fileIndices.find(NormalizeLspFilePath(fileName));
    if (it == g_fileIndices.end()) {
        return "";
    }
    return it->second.source;
}

std::vector<std::string> FindSimilarSymbolNames(const std::string &query, const std::string &fileName)
{
    std::vector<std::string> candidates;

    for (const auto &[symbolId, refInfos] : g_symbolReferences) {
        for (const auto &refInfo : refInfos) {
            if (refInfo.fileName != fileName) {
                continue;
            }
            // Extract symbol name from g_fileIndices source using the reference position
            auto fileIt = g_fileIndices.find(NormalizeLspFilePath(refInfo.fileName));
            if (fileIt == g_fileIndices.end()) {
                continue;
            }
            const auto &source = fileIt->second.source;
            if (refInfo.start >= source.size()) {
                continue;
            }

            // Extract the identifier text from source at reference position
            size_t nameStart = refInfo.start;
            size_t nameEnd = nameStart;
            while (nameEnd < source.size() && (isalnum(source[nameEnd]) != 0 || source[nameEnd] == '_')) {
                nameEnd++;
            }
            std::string symbolName = source.substr(nameStart, nameEnd - nameStart);
            if (symbolName.empty()) {
                continue;
            }

            candidates.push_back(symbolName);
        }
    }

    std::string best = GetSpellingSuggestion(query, candidates);
    std::vector<std::string> result;
    if (!best.empty()) {
        result.push_back(best);
    }
    return result;
}

// The declaration side of the module entry owning 'file': the package entry dependency's
// 'path'. Dynamic modules record the entry re-exports in this declaration while the entry
// source stays the navigation target, and it is the side the symbol index holds for a
// dynamic module. Empty for entry files themselves, files outside a dynamic module and
// entries without a declaration.
static std::string FindModuleEntryDeclFile(const std::string &file, const ArkTsConfigLookupCache &lookupCache)
{
    const auto dynamicKey = lookupCache.FindDynamicDeclModuleKey(file);
    if (!dynamicKey.has_value()) {
        return "";
    }
    const auto separatorPos = dynamicKey->find('/');
    if (separatorPos == std::string::npos) {
        return "";
    }
    const auto &dependencies = lookupCache.Config()->Dependencies();
    const auto entryIt = dependencies.find(dynamicKey->substr(0U, separatorPos));
    if (entryIt == dependencies.cend()) {
        return "";
    }
    const auto &declPath = entryIt->second.Path();
    if (declPath.empty()) {
        return "";
    }
    return StripModuleFileExtension(std::string(declPath));
}

bool IsSymbolExportedByModuleEntry(const std::string &file, const std::string &symbolName, const ArkTsConfig *config)
{
    if (config == nullptr) {
        return false;
    }
    return IsSymbolExportedByModuleEntry(file, symbolName, ArkTsConfigLookupCache(config));
}

// Whether the file's indexed references include an export of symbolName declared by the
// target entry file itself (not by an inner file that merely belongs to the same module).
static bool HasDirectExportFromFile(const std::string &targetFile, const std::string &symbolName,
                                    const FileIndexData &fileData)
{
    for (const auto &[symbolId, refInfo] : fileData.references) {
        static_cast<void>(refInfo);
        auto exportIt = g_symbolExportInfos.find(symbolId);
        if (exportIt == g_symbolExportInfos.end()) {
            continue;
        }
        const auto &info = exportIt->second;
        if ((info.flags & (EXPORT_NAMED | EXPORT_DEFAULT)) == 0U || info.symbolName != symbolName) {
            continue;
        }
        if (StripModuleFileExtension(info.fileName) == targetFile) {
            return true;
        }
    }
    return false;
}

bool IsSymbolExportedByModuleEntry(const std::string &file, const std::string &symbolName,
                                   const ArkTsConfigLookupCache &lookupCache)
{
    if (file.empty() || symbolName.empty()) {
        return false;
    }
    const auto entryFile = lookupCache.FindModuleEntryFile(file);
    if (entryFile.empty()) {
        return false;
    }
    const auto entryDeclFile = FindModuleEntryDeclFile(file, lookupCache);
    // The indexed file names keep the raw program separators (backslashes on Windows) while
    // the entry paths above come from the normalized arktsconfig, so an exact g_fileIndices
    // lookup with the entry key misses on Windows. The comparison therefore goes through
    // StripModuleFileExtension (which normalizes) over the index; the two targets and the
    // name filter keep the scan short.
    for (const auto &targetFile : {entryFile, entryDeclFile}) {
        if (targetFile.empty()) {
            continue;
        }
        const auto normalizedTargetFile = NormalizeLspFilePath(targetFile);
        for (const auto &[indexedFile, fileData] : g_fileIndices) {
            if (StripModuleFileExtension(indexedFile) != normalizedTargetFile) {
                continue;
            }
            if (HasDirectExportFromFile(normalizedTargetFile, symbolName, fileData) ||
                HasReExportOfName(fileData.source, symbolName)) {
                return true;
            }
        }
    }
    // A symbol with this name may be declared in a file that is itself a module entry
    // (its dependency key is a bare package name, no '/'): the bare module alias form
    // stays valid. The name filter eliminates most entries cheaply; the expensive
    // dynamic-key lookup runs only for the matching few.
    for (const auto &[symbolId, info] : g_symbolExportInfos) {
        static_cast<void>(symbolId);
        if ((info.flags & (EXPORT_NAMED | EXPORT_DEFAULT)) == 0U || info.symbolName != symbolName) {
            continue;
        }
        if (auto dynamicKey = lookupCache.FindDynamicDeclModuleKey(info.fileName);
            dynamicKey.has_value() && dynamicKey->find('/') == std::string::npos) {
            return true;
        }
    }
    return false;
}

std::vector<SymbolDefSearchResult> FindSymbolDefinitionsByName(const std::string &name, const std::string &excludeFile)
{
    std::vector<SymbolDefSearchResult> results;
    std::unordered_set<std::string> seen;
    const std::string normalizedExcludeFile = NormalizeLspFilePath(excludeFile);

    for (const auto &[symbolId, defRef] : g_symbolDefinitions) {
        if (NormalizeLspFilePath(defRef.fileName) == normalizedExcludeFile) {
            continue;
        }
        // Only module exports are importable: nested members (class/interface/namespace/
        // enum/struct members) are not recorded in the export info and must not be offered.
        auto exportIt = g_symbolExportInfos.find(symbolId);
        if (exportIt == g_symbolExportInfos.end() || (exportIt->second.flags & (EXPORT_NAMED | EXPORT_DEFAULT)) == 0U) {
            continue;
        }
        // The export info's symbolName replaces the source text extraction: it is
        // captured from the same identifier at the same definition position, and the
        // string comparison eliminates non-matching entries before the source is touched.
        if (exportIt->second.symbolName != name) {
            continue;
        }

        std::string dedupKey = defRef.fileName + ":" + name;
        if (!seen.insert(dedupKey).second) {
            continue;
        }

        bool isDefault = HasExportFlag(symbolId, EXPORT_DEFAULT);
        auto fileIt = g_fileIndices.find(NormalizeLspFilePath(defRef.fileName));
        if (!isDefault && fileIt != g_fileIndices.end() && HasDefaultExportReference(fileIt->second.source, name)) {
            isDefault = true;
        }

        results.push_back(SymbolDefSearchResult {defRef.fileName, name, isDefault});
    }

    return results;
}

std::vector<SymbolDefSearchResult> FindExportSymbolDefinitionsByPrefix(const std::string &prefix,
                                                                       const std::string &excludeFile)
{
    std::vector<SymbolDefSearchResult> results;
    std::unordered_set<std::string> seen;
    const std::string normalizedExcludeFile = NormalizeLspFilePath(excludeFile);
    auto lowerPrefix = prefix;
    std::transform(lowerPrefix.begin(), lowerPrefix.end(), lowerPrefix.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });

    for (const auto &[symbolId, info] : g_symbolExportInfos) {
        if ((info.flags & (EXPORT_NAMED | EXPORT_DEFAULT)) == 0U) {
            continue;
        }
        auto defIt = g_symbolDefinitions.find(symbolId);
        if (defIt == g_symbolDefinitions.end()) {
            continue;
        }
        const auto &defRef = defIt->second;
        if (NormalizeLspFilePath(defRef.fileName) == normalizedExcludeFile) {
            continue;
        }

        std::string symbolName = info.symbolName;
        if (symbolName.empty()) {
            continue;
        }

        auto lowerName = symbolName;
        std::transform(lowerName.begin(), lowerName.end(), lowerName.begin(),
                       [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (!lowerPrefix.empty() && lowerName.find(lowerPrefix) == std::string::npos) {
            continue;
        }

        const auto dedupKey = defRef.fileName + ":" + symbolName;
        if (!seen.insert(dedupKey).second) {
            continue;
        }

        bool isDefault = HasExportFlag(symbolId, EXPORT_DEFAULT);
        auto fileIt = g_fileIndices.find(NormalizeLspFilePath(defRef.fileName));
        if (!isDefault && fileIt != g_fileIndices.end() &&
            HasDefaultExportReference(fileIt->second.source, symbolName)) {
            isDefault = true;
        }
        results.push_back(
            SymbolDefSearchResult {defRef.fileName, symbolName, isDefault, info.declType, info.returnType});
    }
    return results;
}

std::vector<SymbolDefSearchResult> FindCompletionExportSymbolsByPrefix(const std::string &prefix,
                                                                       const std::string &excludeFile)
{
    auto results = FindExportSymbolDefinitionsByPrefix(prefix, excludeFile);
    std::unordered_set<std::string> seen;
    for (const auto &result : results) {
        seen.insert(result.fileName + ":" + result.symbolName);
    }

    const std::string normalizedExcludeFile = NormalizeLspFilePath(excludeFile);
    auto lowerPrefix = prefix;
    std::transform(lowerPrefix.begin(), lowerPrefix.end(), lowerPrefix.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    for (const auto &[fileName, fileData] : g_fileIndices) {
        if (fileName == normalizedExcludeFile) {
            continue;
        }
        for (const auto &info : fileData.completionExportSymbols) {
            auto lowerName = info.symbolName;
            std::transform(lowerName.begin(), lowerName.end(), lowerName.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            if (!lowerPrefix.empty() && lowerName.find(lowerPrefix) == std::string::npos) {
                continue;
            }
            if (!info.sourceFile.empty() &&
                NormalizeLspFilePath(info.sourceFile) != NormalizeLspFilePath(info.fileName) &&
                g_fileIndices.find(NormalizeLspFilePath(info.sourceFile)) == g_fileIndices.end()) {
                continue;
            }
            if (!seen.insert(info.fileName + ":" + info.symbolName).second) {
                continue;
            }
            results.push_back(
                SymbolDefSearchResult {info.fileName, info.symbolName, false, info.declType, info.returnType});
        }
    }
    std::sort(results.begin(), results.end(), [](const auto &lhs, const auto &rhs) {
        return std::tie(lhs.symbolName, lhs.fileName) < std::tie(rhs.symbolName, rhs.fileName);
    });
    return results;
}

}  // namespace ark::es2panda::lsp
