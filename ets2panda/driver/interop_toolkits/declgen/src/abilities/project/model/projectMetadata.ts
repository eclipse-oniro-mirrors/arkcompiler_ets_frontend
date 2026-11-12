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
 * The project model of the interop-decl CLI: ProjectMetadata, the full-fact
 * model of an ArkTS project, assembled by loadProjectMetadata()
 * (loadProjectMetadata.ts — this file is the types-only contract layer and
 * imports nothing from the pipeline files).
 *
 * Facts only, no selection: all products and targets, all in-project modules
 * and all external (oh_modules) packages are collected; narrowing the model to
 * a --product/--target view is downstream (view selection, a later round).
 * Rules and rationale live in project.discovery.prompt.md; the field docs
 * below summarize what each fact is and where it comes from.
 *
 * Package names are the model's identity keys: dependency edges, source lists
 * and the module index all use the oh-package `name`.
 */

import type * as common from '@interop-toolkits/common';

import type { AppJson, BuildProfile } from '../discovery/manifests';

/** Where a module comes from: declared by the project, or installed in oh_modules. */
export type ModuleOrigin = 'project' | 'external';

/** An oh-package.json5 dependency vocabulary that builds graph edges; devDependencies builds none. */
export type DependencyVocabulary = 'dependencies' | 'dynamicDependencies';

/** One target (variant) of a module: its source-root table. */
export interface TargetInfo {
  /** Target name: "default", the built-in "ohosTest", or a custom variant. */
  readonly name: string;
  /**
   * Source roots, relative to the module root, in lookup-priority order:
   * declared variant roots first with the src/main fallback after them.
   * default is ["src/main"]; the built-in ohosTest target is fixed to
   * ["src/ohosTest"] (not sourceRoots-configurable). External packages have no
   * targets: a single implicit default row of ["."], the whole package.
   */
  readonly sourceRoots: readonly string[];
  /** Whether this is the built-in test target (ohosTest). */
  readonly isTest: boolean;
  /** The raw targets[].runtimeOS of the module-level build-profile; undefined when undeclared. */
  readonly runtimeOS?: string;
}

/** Metadata of one module: in-project, or external (an installed oh_modules package). */
export interface ModuleMetadata {
  /**
   * In-project: the name in the project-level build-profile modules[] (it must
   * match module.json5's name). External: the package name — installed packages
   * carry no module name of their own.
   */
  readonly name: string;
  /** The `name` of the module's oh-package.json5. */
  readonly packageName: string;
  /** Declared in-project, or installed in oh_modules. */
  readonly origin: ModuleOrigin;
  /** The `type` of module.json5 ("entry"/"feature"/"har"/"shared"/...); undefined when absent. */
  readonly type: string | undefined;
  /**
   * Aggregated from the module's source files by suffix: all-static → static,
   * all-dynamic → dynamic, mixed → hybrid, no sources → dynamic (the model
   * default). Carries the toolchain Language values ("1.2"/"1.1"/"hybrid").
   */
  readonly language: common.fileUtils.Language;
  /** Absolute module root: the module directory; for external modules the resolved installation path, symlinks followed. */
  readonly rootDir: string;
  /**
   * The oh-package `main` resolved against the module root; undefined when main
   * is empty/absent (HAP) or points to a missing file (no error — a mechanical
   * fact).
   */
  readonly entryFile: string | undefined;
  /** The `version` of the module's oh-package.json5 — in-project: its own manifest;
   *  external: the installed one; undefined when the module has no oh-package or no version.
   **/
  readonly version: string | undefined;
  /** The target table. In-project: declared targets + the built-in ohosTest row; external: the implicit default row only. */
  readonly targets: readonly TargetInfo[];
}

/** All modules of the project plus the package-name index. */
export interface Modules {
  /** Every module, in-project first, then external in discovery order. */
  readonly all: readonly ModuleMetadata[];
  /**
   * Package name → module; package names are the model's identity keys.
   * In-project packages shadow same-named installed packages (resolution rule
   * ①), so a shadowed package is never collected. Module-level oh_modules
   * entries symlink to the root installation, so they realpath to the same
   * instance and collect once; a package name that still reaches two distinct
   * instances after realpath dedup (duplicate in-project packages, genuine
   * multi-version coexistence) is an aggregated error finding.
   */
  readonly byPackageName: ReadonlyMap<string, ModuleMetadata>;
}

/** A module-to-module dependency edge (importer → imported). */
export interface DependencyEdge {
  /** The depending module (package name). */
  readonly from: string;
  /** The depended-on module (package name), in-project or external. */
  readonly to: string;
  /** Every vocabulary the dependency is declared in (usually one); a dependency declared in both merges into one edge. */
  readonly vocabularies: readonly DependencyVocabulary[];
}

/** The dependency graph: module edges plus SDK namespace leaves. */
export interface DependencyGraph {
  /**
   * Module-level edges of every module (in-project and external), declared in
   * dependencies and/or dynamicDependencies; devDependencies builds no edge;
   * self-references are silently ignored. Unresolvable (uninstalled) declared
   * dependencies never reach the model — they fail loading with an aggregated
   * error.
   */
  readonly edges: readonly DependencyEdge[];
  /**
   * SDK namespace leaves, package name → names: dot-form names such as
   * `@ohos.worker`, `@kit.x`, `@hms.x` are not resolved through oh_modules,
   * build no edge and are recorded by name only. Slash-form names (e.g.
   * `@ohos/hypium`) are regular packages and do resolve through oh_modules.
   */
  readonly sdkNamespaces: ReadonlyMap<string, ReadonlySet<string>>;
}

/** One collected source file. */
export interface SourceFile {
  /** Absolute file path. */
  readonly path: string;
  /**
   * By suffix: .ats (and .d.ats) → STATIC; .ets/.ts (and .d.*) → DYNAMIC.
   * .js is not collected. Always STATIC or DYNAMIC — HYBRID only arises from
   * module-level aggregation.
   */
  readonly language: common.fileUtils.Language;
  /**
   * The targets the file belongs to, by name. In-project: a file under a
   * source root belongs to every target whose table lists that root; the four
   * module-root named files (BuildProfile.ets/.ats, Index.ets/.ats) belong to
   * all non-test targets; src/ohosTest files belong to ohosTest. External: always
   * ["default"] (whole-package scan).
   */
  readonly targets: readonly string[];
  /** True when the module's oh-package `main` resolves to this file. */
  readonly isEntry: boolean;
}

/** The full-fact project model produced by loadProjectMetadata(). */
export interface ProjectMetadata {
  /** Absolute project root. */
  readonly projectRoot: string;
  /** The raw AppScope/app.json5 content. */
  readonly app: AppJson;
  /** The raw project-level build-profile.json5 content (products, modules, buildModeSet). */
  readonly buildProfile: BuildProfile;
  /** All modules with the package-name index. */
  readonly modules: Modules;
  /** The dependency graph. */
  readonly dependencies: DependencyGraph;
  /** Per-module source lists (package name → collected files, sorted by path). */
  readonly sources: ReadonlyMap<string, readonly SourceFile[]>;
}
