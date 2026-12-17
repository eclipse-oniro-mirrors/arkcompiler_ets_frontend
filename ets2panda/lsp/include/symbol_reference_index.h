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

#ifndef ES2PANDA_LSP_INCLUDE_SYMBOL_REFERENCE_INDEX_H
#define ES2PANDA_LSP_INCLUDE_SYMBOL_REFERENCE_INDEX_H

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>
#include "ir/astNodeMapping.h"
#include "api.h"
#include "public/es2panda_lib.h"

namespace ark::es2panda::lsp {
class ArkTsConfigLookupCache;

using SymbolId = uint64_t;

void InitSymbolReferenceIndex();
void ClearSymbolReferenceIndex();
// Preserve original SDK declaration spans before the bound Kit context is released.
void SnapshotSdkDeclarations(es2panda_Context *context);
bool BuildSymbolReferenceIndexForContext(es2panda_Context *context);
bool BuildSymbolReferenceIndexForContextWithExternal(es2panda_Context *context);
bool RemoveSymbolReferenceIndexForFile(const std::string &fileName);
References GetReferencesAtPositionFromIndex(es2panda_Context *context, size_t position);
// Resolves the index symbol id of the node covering 'position' in the program for 'fileName'
// within 'context': the id is computed with the same key construction as the index
// registration (declaration file/range/name/type), so it matches the indexed entry
// regardless of the path form the caller carries. Returns 0 when no symbol resolves.
SymbolId ResolveSymbolIdForNode(es2panda_Context *context, ir::AstNode *node);
// Definition lookup by symbol id: returns the indexed definition with byte offsets.
DefinitionInfo GetDefinitionDataBySymbolId(uint64_t symbolId);
DefinitionInfo GetIndexedNodeDefinition(const std::string &fileName, const std::string &source,
                                        const std::vector<NodeInfo *> &chain);
DefinitionInfo GetBoundNodeDefinition(es2panda_Context *context, const std::string &fileName, const std::string &source,
                                      const std::vector<NodeInfo *> &chain);
References GetFileReferencesFromIndex(es2panda_Context *context, const std::string &searchFileName,
                                      bool isPackageModule);
std::string GetIndexedFileSource(const std::string &fileName);
double JaccardSimilarity(const std::string &a, const std::string &b);
int LevenshteinDistance(const std::string &s1, const std::string &s2, int maxDistance);
std::string GetSpellingSuggestion(const std::string &name, const std::vector<std::string> &candidates);
std::vector<std::string> FindSimilarSymbolNames(const std::string &query, const std::string &fileName);

struct SymbolDefSearchResult {
    std::string fileName;
    std::string symbolName;
    bool isDefaultExport = false;
    ir::AstNodeType declType = static_cast<ir::AstNodeType>(0);
    std::string returnType = "";
};

std::vector<SymbolDefSearchResult> FindSymbolDefinitionsByName(const std::string &name, const std::string &excludeFile);
std::vector<SymbolDefSearchResult> FindExportSymbolDefinitionsByPrefix(const std::string &prefix,
                                                                       const std::string &excludeFile);
// Whether the module entry that owns 'file' exports 'symbolName', either directly or through
// an 'export { ... }' statement. Used to keep the bare module-alias import candidate valid.
// The config version resolves through a one-shot lookup cache; request flows that resolve
// many symbols hold an ArkTsConfigLookupCache and use the cache overload below.
bool IsSymbolExportedByModuleEntry(const std::string &file, const std::string &symbolName, const ArkTsConfig *config);
bool IsSymbolExportedByModuleEntry(const std::string &file, const std::string &symbolName,
                                   const ArkTsConfigLookupCache &lookupCache);
std::vector<SymbolDefSearchResult> FindCompletionExportSymbolsByPrefix(const std::string &prefix,
                                                                       const std::string &excludeFile);

}  // namespace ark::es2panda::lsp

#endif
