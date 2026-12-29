/*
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
 * Edge assembly (project.discovery.prompt.md, dependencies stage): turns the
 * resolved declarations into the module-level dependency graph — edges keyed
 * by package name with the declaring vocabularies merged onto one edge, SDK
 * namespace leaves grouped per module. devDependencies never reach this stage
 * and self-references were dropped during resolution.
 */

import type { ResolvedDeclaration } from './externalModules';
import type { DependencyGraph, DependencyVocabulary } from '../model/projectMetadata';

/** Builds the dependency graph from the resolved declarations of every module. */
export function buildDependencyGraph(declarations: readonly ResolvedDeclaration[]): DependencyGraph {
  const edges = new Map<string, { from: string; to: string; vocabularies: Set<DependencyVocabulary> }>();
  const sdkNamespaces = new Map<string, Set<string>>();
  for (const declaration of declarations) {
    if (declaration.target.kind === 'sdk') {
      let names = sdkNamespaces.get(declaration.from);
      if (names === undefined) {
        names = new Set<string>();
        sdkNamespaces.set(declaration.from, names);
      }
      names.add(declaration.name);
      continue;
    }
    const key = `${declaration.from}\u0000${declaration.target.packageName}`;
    let edge = edges.get(key);
    if (edge === undefined) {
      edge = { from: declaration.from, to: declaration.target.packageName, vocabularies: new Set() };
      edges.set(key, edge);
    }
    edge.vocabularies.add(declaration.vocabulary);
  }
  return {
    edges: [...edges.values()].map((edge) => ({
      from: edge.from,
      to: edge.to,
      vocabularies: [...edge.vocabularies],
    })),
    sdkNamespaces,
  };
}
