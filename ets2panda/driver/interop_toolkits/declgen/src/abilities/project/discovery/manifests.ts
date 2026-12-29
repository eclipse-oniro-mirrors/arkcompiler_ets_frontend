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
 * Manifest loading for the project model: the JSON5 manifests of a DevEco
 * Studio project — AppScope/app.json5, the project-level and module-level
 * build-profile.json5, module.json5 and oh-package.json5 — plus their parsed
 * shapes. The loaders are the M1 loader set, ported unchanged from the former
 * src/project/config/ layout (project.discovery.prompt.md, architecture).
 *
 * Reading is async; loading failures are plain internal errors: every loader
 * rejects with its own simple error (an Error subclass carrying the file path)
 * and the call site converts the error into an engine diagnostic.
 *
 * The raw shapes are modeled by what the project model consumes; deferred
 * fields are kept opaque and noted in the docs. Every field is optional
 * because manifests are read from disk; required-by-spec fields say so.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import { parse as parseJson5 } from 'json5';

import { errorMessage } from './errors';

// ---------------------------------------------------------------------------
// Shared JSON5 reading mechanics
// ---------------------------------------------------------------------------

/** How readJson5File reports failures. */
export interface ReadJson5FileOptions {
  /** Constructed with (message, filePath) for every failure. */
  readonly error: new (message: string, filePath: string) => Error;
  /** Appended to the message when the file does not exist. */
  readonly missingHint?: string;
}

/**
 * Reads a JSON5 configuration file and resolves to its parsed value; the value
 * is a plain object (not an array or a primitive), anything else is an error.
 */
export async function readJson5File(filePath: string, options: ReadJson5FileOptions): Promise<unknown> {
  const fail = (message: string): Error => new options.error(message, filePath);

  let content: string;
  try {
    content = await fs.readFile(filePath, 'utf-8');
  } catch (err) {
    if (isNotFound(err)) {
      const hint = options.missingHint === undefined ? '' : `: ${options.missingHint}`;
      throw fail(`Cannot find '${filePath}'${hint}`);
    }
    throw fail(`Cannot read '${filePath}': ${errorMessage(err)}`);
  }

  // JSON5 does not allow a leading BOM, but Windows editors write one; the
  // TypeScript config reader strips it the same way.
  const text = content.charCodeAt(0) === BOM ? content.slice(1) : content;

  let parsed: unknown;
  try {
    parsed = parseJson5(text);
  } catch (err) {
    throw fail(`Cannot parse '${filePath}' as JSON5: ${errorMessage(err)}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw fail(`'${filePath}' must contain a JSON object at the top level, found ${describeValue(parsed)}.`);
  }

  return parsed;
}

const BOM = 0xfeff;

/**
 * ENOENT: the file does not exist; ENOTDIR: the directory argument itself
 * points at a file. Duck-typed on purpose: errors raised by node core modules
 * come from another realm under jest's sandbox and fail `instanceof Error`.
 */
function isNotFound(err: unknown): boolean {
  const code = (err as { readonly code?: unknown } | null | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function describeValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'an array';
  }
  switch (typeof value) {
    case 'string':
      return 'a string';
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    default:
      return typeof value;
  }
}

// ---------------------------------------------------------------------------
// AppScope/app.json5 — the app-wide configuration
// ---------------------------------------------------------------------------

/*
 * The structure of AppScope/app.json5. Modeled by what the project model
 * consumes (the bundle identity); unknown extra fields are ignored.
 */

/** The `app` section of AppScope/app.json5. */
export interface AppJsonApp {
  /** Bundle identifier, e.g. `"com.example.app"`. Required by the spec. */
  readonly bundleName?: string;
  readonly vendor?: string;
  readonly versionCode?: number;
  readonly versionName?: string;
  /** Resource references, e.g. `"$media:app_icon"`. */
  readonly icon?: string;
  readonly label?: string;
}

/** AppScope/app.json5. */
export interface AppJson {
  readonly app?: AppJsonApp;
}

/** Fixed directory of the app-wide configuration in the project root. */
export const APP_SCOPE_DIR = 'AppScope';

/** Fixed file name of the app-wide configuration. */
export const APP_JSON_FILE = 'app.json5';

/** An AppScope/app.json5 could not be loaded; the message says what is wrong. */
export class AppJsonLoadError extends Error {
  constructor(
    message: string,
    /** Path of the file that failed to load; feeds the diagnostic range at the call site. */
    readonly filePath: string,
  ) {
    super(message);
    this.name = 'AppJsonLoadError';
  }
}

/** Reads `<projectRoot>/AppScope/app.json5` asynchronously and resolves to the app configuration. */
export async function loadAppJson(projectRoot: string): Promise<AppJson> {
  return (await readJson5File(path.join(projectRoot, APP_SCOPE_DIR, APP_JSON_FILE), {
    error: AppJsonLoadError,
    missingHint: `expected the ${APP_SCOPE_DIR}/${APP_JSON_FILE} of a DevEco Studio project in the project root.`,
  })) as AppJson;
}

// ---------------------------------------------------------------------------
// build-profile.json5 — the project-level and module-level build profiles
// ---------------------------------------------------------------------------

/*
 * The structure of the two build-profile.json5 files: the project-level file
 * in the project root (module inventory and app-wide build configuration) and
 * the module-level file in every module directory (module build options and
 * target definitions).
 *
 * Fields are modeled by what the project model consumes; deferred fields are
 * kept opaque and noted in the docs. Every field is optional because files are
 * read from disk; required-by-spec fields say so in their docs. Product/target
 * semantics live in the downstream view selection (a later round); this file
 * models the raw structure only.
 *
 * The levels are tied together by name references checked by consumers, not by
 * the loaders: modules[].name must match the module.json5 name, the
 * project-level modules[].targets[].name must be defined by the module-level
 * targets[], and buildModeBinder[].buildModeName must be defined by
 * app.buildModeSet[].
 *
 * buildOption exists at both levels (project level: inside products[] and
 * buildModeSet[]; module level: directly, inside buildOptionSet[] and inside
 * targets[].config) and is merged at build time: same-key fields from the
 * higher-priority level win, missing fields are inherited from the lower one.
 * The priority chain is module-level target > module-level buildOptionSet >
 * module-level buildOption > project-level product > project-level
 * buildModeSet.
 */

/** One entry of `app.products[]`: a product is a variant of the app. */
export interface ProductConfig {
  /**
   * Required by the spec, and a product named `"default"` must exist whenever
   * products[] is declared (project-level build-profile doc).
   */
  readonly name: string;
  /** SDK version used for compilation; the product may omit it. */
  readonly compileSdkVersion?: string | number;
  /**
   * Minimum SDK version the app runs on; required by the spec. E.g. `"26.0.0"`
   * or `"5.0.2(14)"` (a plain API version number in older projects).
   */
  readonly compatibleSdkVersion?: string | number;
  readonly targetSdkVersion?: string | number;
  /** Runtime OS selected for the product. */
  readonly runtimeOS?: string;
  /** `"1.2"` marks the static-ArkTS feature for this product (the only value the tool accepts). */
  readonly arkTSVersion?: string;
  /** Opaque; not consumed yet (includes strictMode.useNormalizedOHMUrl). Merged with the module-level buildOption, see the file doc. */
  readonly buildOption?: Readonly<Record<string, unknown>>;
}

/** One entry of `app.buildModeSet[]`: a debug/release build mode. */
export interface BuildModeEntry {
  readonly name: string;
  /** Opaque; not consumed yet. Merged with the module-level buildOption, see the file doc. */
  readonly buildOption?: Readonly<Record<string, unknown>>;
}

/** The `app` section of the project-level build-profile.json5. */
export interface BuildProfileApp {
  /**
   * Legacy position of the SDK version fields: pre-API-12 projects configure
   * them here instead of inside products[].
   */
  readonly compileSdkVersion?: string | number;
  readonly compatibleSdkVersion?: string | number;
  /** Pre-API-12 projects may declare the static-ArkTS feature at the app section (the products[] position wins when both exist). */
  readonly arkTSVersion?: string;
  /** Absent means the implicit default product; its SDK versions then come from the legacy app-section fields above (pre-API-12 position). */
  readonly products?: readonly ProductConfig[];
  /** Not consumed yet; the build-mode selection for `gen` is undecided. */
  readonly buildModeSet?: readonly BuildModeEntry[];
}

/** One entry of `modules[].targets[]`: a reference to a module-level target. */
export interface ModuleTargetRef {
  /** Target name defined by the module-level build-profile.json5. */
  readonly name: string;
  /**
   * Products the target participates in; absent means all products. The
   * downstream view selection narrows a `--product` view through this binding.
   */
  readonly applyToProducts?: readonly string[];
}

/** One entry of the project-level `modules[]`: the project's module inventory. */
export interface BuildProfileModule {
  /** Module name; must match `module.name` in the module's module.json5. */
  readonly name: string;
  /** Module root, relative to the project root; may point outside the project. */
  readonly srcPath: string;
  /** Binding between module targets and app products; HAR modules do not configure it (spec). */
  readonly targets?: readonly ModuleTargetRef[];
}

/** The project-level build-profile.json5 in the project root. */
export interface BuildProfile {
  readonly app?: BuildProfileApp;
  /** Required by the spec to be a non-empty array; validated by consumers. */
  readonly modules?: readonly BuildProfileModule[];
}

/** The `source` section of a module-level `targets[]` entry. */
export interface ModuleTargetSource {
  /**
   * Variant source directories of the target, e.g. `["src/vip"]`; the entry
   * form and restrictions are decided by the multi-target guide: relative
   * paths, unique, existing directories one level below `src` (siblings of
   * `src/main`), order = lookup priority. `src/main` is the implicit
   * fallback of every target and is not configured here.
   */
  readonly sourceRoots?: readonly string[];
}

/** One entry of the module-level `targets[]`: a variant of the module. */
export interface ModuleBuildProfileTarget {
  /**
   * E.g. `"default"` or `"ohosTest"`. Deferred variant-customization fields:
   * config (distributionFilter, deviceType, buildOption, atomicService),
   * resource.directories, output.artifactName. The source sets are modeled
   * above; pages/resource-only targets keep `src/main` as their source root.
   */
  readonly name: string;
  /** `"HarmonyOS"` or `"OpenHarmony"`; the SDK-selection runtimeOS fallback reads it (API 26+). */
  readonly runtimeOS?: string;
  readonly source?: ModuleTargetSource;
}

/** One entry of the module-level `buildOptionSet[]`. */
export interface BuildOptionSetEntry {
  /** E.g. `"release"`; referenced by buildModeBinder[].mappings[].buildOptionName. */
  readonly name: string;
  /** Opaque; not consumed yet (includes obfuscation rules). */
  readonly arkOptions?: Readonly<Record<string, unknown>>;
}

/** One entry of the module-level `buildModeBinder[].mappings[]`. */
export interface BuildModeBinderMapping {
  /** Name of a `buildOptionSet[]` entry of this module. */
  readonly buildOptionName: string;
  /** Name of a `targets[]` entry of this module. */
  readonly targetName: string;
}

/** One entry of the module-level `buildModeBinder[]`. */
export interface BuildModeBinderEntry {
  /** Build mode name; must be defined by the project-level app.buildModeSet[]. */
  readonly buildModeName: string;
  /** Build-option-set/target combinations bound to the build mode. */
  readonly mappings?: readonly BuildModeBinderMapping[];
}

/** The module-level build-profile.json5 in every module directory. */
export interface ModuleBuildProfile {
  /** `"stageMode"` (recommended) or `"faMode"`. */
  readonly apiType?: string;
  /** Opaque; not consumed yet. Merged with the project-level buildOption, see the file doc. */
  readonly buildOption?: Readonly<Record<string, unknown>>;
  /** Not consumed yet. */
  readonly buildOptionSet?: readonly BuildOptionSetEntry[];
  /** Not consumed yet; binds build modes to buildOptionSet/target combinations. */
  readonly buildModeBinder?: readonly BuildModeBinderEntry[];
  /** Target names; their semantics (source sets, testing) are the target table's. */
  readonly targets?: readonly ModuleBuildProfileTarget[];
  /** Whether the module shows in the service center; not consumed yet. */
  readonly showInServiceCenter?: boolean;
  /** Entry modules of a Feature module; FA-model projects only. */
  readonly entryModules?: readonly string[];
}

/** Fixed file name shared by the project root and every module directory. */
export const BUILD_PROFILE_FILE = 'build-profile.json5';

/** A build-profile.json5 could not be loaded; the message says what is wrong. */
export class BuildProfileLoadError extends Error {
  constructor(
    message: string,
    /** Path of the file that failed to load; feeds the diagnostic range at the call site. */
    readonly filePath: string,
  ) {
    super(message);
    this.name = 'BuildProfileLoadError';
  }
}

/**
 * Reads `<projectRoot>/build-profile.json5` asynchronously and resolves to the
 * project-level build profile.
 *
 * Not validated beyond the top-level shape: a missing or empty `modules[]`
 * list is a structural finding for the resolver, not a load failure.
 */
export async function loadProjectBuildProfile(projectRoot: string): Promise<BuildProfile> {
  return (await readJson5File(path.join(projectRoot, BUILD_PROFILE_FILE), {
    error: BuildProfileLoadError,
    missingHint: `expected the ${BUILD_PROFILE_FILE} of a DevEco Studio project in the project root.`,
  })) as BuildProfile;
}

/**
 * Reads `<moduleDirectory>/build-profile.json5` asynchronously and resolves to
 * the module-level build profile.
 *
 * Strict by design: external modules referenced from other projects may lack
 * the file, and whether that is acceptable is the resolver's call, not the
 * loader's.
 */
export async function loadModuleBuildProfile(moduleDirectory: string): Promise<ModuleBuildProfile> {
  return (await readJson5File(path.join(moduleDirectory, BUILD_PROFILE_FILE), {
    error: BuildProfileLoadError,
    missingHint: `every module directory of a DevEco Studio project has a ${BUILD_PROFILE_FILE}.`,
  })) as ModuleBuildProfile;
}

// ---------------------------------------------------------------------------
// module.json5 — the Stage-model module descriptor
// ---------------------------------------------------------------------------

/*
 * The structure of module.json5, the module descriptor in
 * `<module>/src/main/module.json5` (Stage model; the legacy FA model uses
 * config.json instead).
 *
 * Modeled by what the project model consumes: the module's identity (name and
 * type). The abilities, extensionAbilities and permissions sections are not
 * modeled. Every field is optional because the file is read from disk.
 */

/** The `module` section of module.json5. */
export interface ModuleJsonModule {
  /** Module name; matches the name in the project-level build-profile modules[]. */
  readonly name?: string;
  /**
   * `"entry"` or `"feature"` (HAP), `"har"` (HAR), `"shared"` (HSP) or
   * `"skill"` (AI skill package; API 26+, allowed only when the app bundleType
   * is skill).
   */
  readonly type?: string;
  /** Resource reference, e.g. `"$string:module_desc"`. */
  readonly description?: string;
  /** Devices the module runs on, e.g. `"default"`, `"tablet"`, `"2in1"`. */
  readonly deviceTypes?: readonly string[];
}

/** The module descriptor `<module>/src/main/module.json5` (Stage model). */
export interface ModuleJson {
  readonly module?: ModuleJsonModule;
}

/** Fixed file name of the module descriptor. */
export const MODULE_JSON_FILE = 'module.json5';

/** A module.json5 could not be loaded; the message says what is wrong. */
export class ModuleJsonLoadError extends Error {
  constructor(
    message: string,
    /** Path of the file that failed to load; feeds the diagnostic range at the call site. */
    readonly filePath: string,
  ) {
    super(message);
    this.name = 'ModuleJsonLoadError';
  }
}

/**
 * Reads `<moduleDirectory>/src/main/module.json5` asynchronously and resolves
 * to the module descriptor. Stage model only; the FA model's config.json is
 * out of scope.
 */
export async function loadModuleJson(moduleDirectory: string): Promise<ModuleJson> {
  return (await readJson5File(path.join(moduleDirectory, 'src', 'main', MODULE_JSON_FILE), {
    error: ModuleJsonLoadError,
    missingHint: `every Stage-model module directory has a ${MODULE_JSON_FILE} in src/main.`,
  })) as ModuleJson;
}

/**
 * The exists-variant of loadModuleJson, for installed external packages: their
 * module descriptor carries the package's module type and may be absent (the
 * model then records no type — a mechanical fact, not a failure). Resolves to
 * undefined when the file does not exist; other failures still reject.
 */
export async function loadModuleJsonIfExists(moduleDirectory: string): Promise<ModuleJson | undefined> {
  return (await fileExists(moduleJsonPath(moduleDirectory))) ? loadModuleJson(moduleDirectory) : undefined;
}

function moduleJsonPath(moduleDirectory: string): string {
  return path.join(moduleDirectory, 'src', 'main', MODULE_JSON_FILE);
}

/**
 * ENOENT/ENOTDIR mean missing; duck-typed on purpose: errors raised by node
 * core modules come from another realm under jest's sandbox and fail
 * `instanceof Error`.
 */
async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.stat(filePath);
    return true;
  } catch (err) {
    const code = (err as { readonly code?: unknown } | null | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return false;
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// oh-package.json5 — the OHPM package manifest
// ---------------------------------------------------------------------------

/*
 * The structure of an `oh-package.json5` file, the OHPM package manifest.
 *
 * One format serves two roles: the project-level manifest in the project root
 * (dependency management: `modelVersion`, `overrides`, ...) and the module-level
 * manifest in each module directory (package identity and entry files: `name`,
 * `version`, `main`, ...). Every field is optional because manifests are read
 * from disk; the field docs note where the OHPM spec requires a field and in
 * which of the two roles it applies. Unknown extra fields are ignored.
 */

/** `author` in object form; the string form is `"name <email> (url)"`. */
export interface OhPackageAuthor {
  readonly name: string;
  readonly email?: string;
  readonly url?: string;
}

/** One entry of the auto-filled `nativeComponents` list. */
export interface OhPackageNativeComponent {
  readonly name: string;
  readonly compatibleSdkVersion?: string;
  readonly compatibleSdkType?: string;
}

/** Lifecycle hook scripts; only hooks of the current project are executed. */
export interface OhPackageHooks {
  readonly preInstall?: string;
  readonly postInstall?: string;
  readonly preUninstall?: string;
  readonly postUninstall?: string;
  readonly preVersion?: string;
  readonly postVersion?: string;
  readonly prePublish?: string;
  readonly postPublish?: string;
}

/**
 * A dependency map: package name to version spec. Values are a semver range
 * (`"1.0.0"`, `"^1.0.0"`), a local artifact or source directory (`"file:../har"`),
 * a module reference (`"@module:module_name"`) or a parameterized value
 * (`"@param:dependencies.foo"`).
 */
export type OhPackageDependencyMap = Record<string, string>;

export interface OhPackage {
  // Package identity (module-level manifest).

  /** Dependency name of this package, `@group/packagename` or `packagename`. Required at module level. */
  readonly name?: string;
  /** Version of the package artifact, semver `X.Y.Z`. Required at module level. */
  readonly version?: string;
  /** Short description of the package. */
  readonly description?: string;
  /** Search keywords. */
  readonly keywords?: readonly string[];
  /** Package author: the string form `"name <email> (url)"` or the object form. */
  readonly author?: string | OhPackageAuthor;
  /** Project home page. */
  readonly homepage?: string;
  /** Source repository URL. */
  readonly repository?: string;
  /** SPDX license identifier. */
  readonly license?: string;

  // Dependencies.

  /** Production dependencies: packages imported by the module sources. */
  readonly dependencies?: OhPackageDependencyMap;
  /** Development-only dependencies; not shipped with the package. */
  readonly devDependencies?: OhPackageDependencyMap;
  /** HSP modules loaded dynamically at runtime. */
  readonly dynamicDependencies?: OhPackageDependencyMap;
  /**
   * Project-level only: forces a package in the dependency tree to a specific
   * version, local artifact, module or parameterized value. Ignored at module level.
   */
  readonly overrides?: Record<string, string>;
  /**
   * Project-level only: package name to the path of an `oh-package.json5` file
   * whose dependencies replace the package's own. Ignored at module level.
   */
  readonly overrideDependencyMap?: Record<string, string>;
  /**
   * Project-level only: `"[@group/]libname[@spec]"` to the sub-dependency names
   * removed from that package's dependency subtree. Ignored at module level.
   */
  readonly exclusions?: Record<string, readonly string[]>;

  // Entry files and export visibility (module-level manifest).

  /** Entry file loaded when the package is imported. Required at module level. */
  readonly main?: string;
  /** Declaration entry (`.d.ts` / `.d.ets`) exposed to consumers. */
  readonly types?: string;
  /** Exported directories and files; only `.ets`/`.ts`/`.js` files inside them stay importable. */
  readonly 'oh-exports'?: readonly string[];

  // Compatibility fields, auto-filled by hvigor.

  /** SDK version the package was built with. */
  readonly compatibleSdkVersion?: string;
  /** SDK type, for example `"OpenHarmony"` or `"HarmonyOS"`. */
  readonly compatibleSdkType?: string;
  /** Whether the published package is obfuscated. */
  readonly obfuscated?: boolean;
  /** Native `.so` dependencies of the package. */
  readonly nativeComponents?: readonly OhPackageNativeComponent[];

  // Artifact and packaging.

  /** Published artifact form: `"original"` (source) or `"obfuscation"`. */
  readonly artifactType?: string;
  /** `"InterfaceHar"` marks an HSP package; a plain HAR omits the field. */
  readonly packageType?: string;
  /** Whether the HAR bundles its dependencies: `"bundled"` or `"loose"`. Auto-generated. */
  readonly dependencyMode?: string;

  // Project-level manifest and tooling.

  /** Development model version, tied to the DevEco Studio version. Required at project level. */
  readonly modelVersion?: string;
  /** Project-level only: path of the parameterization configuration file. */
  readonly parameterFile?: string;
  /** Project-level only: multi-environment dependency management parameters. */
  readonly properties?: Record<string, unknown>;
  /** Custom scripts, runnable through `ohpm run <alias>`. */
  readonly scripts?: Record<string, string>;
  /** Install, uninstall, version and publish lifecycle hooks. */
  readonly hooks?: OhPackageHooks;
  /** Private-registry rule-check whitelist, generated by the registry UI. */
  readonly category?: string;
}

/** Fixed manifest file name shared by the project root and every module directory. */
export const OH_PACKAGE_FILE = 'oh-package.json5';

/** An `oh-package.json5` could not be loaded; the message says what is wrong. */
export class OhPackageLoadError extends Error {
  constructor(
    message: string,
    /** Path of the manifest that failed to load; feeds the diagnostic range at the call site. */
    readonly filePath: string,
  ) {
    super(message);
    this.name = 'OhPackageLoadError';
  }
}

/**
 * Reads `<directory>/oh-package.json5` asynchronously and resolves to the
 * parsed manifest.
 *
 * The manifest is not validated beyond the top-level shape: field-level rules
 * (for example, which fields only apply to the project-level manifest) belong
 * to the consumers that know the manifest's role.
 */
export async function loadOhPackage(directory: string): Promise<OhPackage> {
  return (await readJson5File(path.join(directory, OH_PACKAGE_FILE), {
    error: OhPackageLoadError,
    missingHint: `every project root and module directory of a DevEco Studio project has an ${OH_PACKAGE_FILE} manifest.`,
  })) as OhPackage;
}

// ---------------------------------------------------------------------------
// Loader bundle — the injection surface
// ---------------------------------------------------------------------------

/**
 * The manifest loaders bundled for injection: callers that already hold
 * manifests inject their own bundle instead of re-reading files from disk.
 */
export interface ManifestLoaders {
  readonly loadAppJson: typeof loadAppJson;
  readonly loadProjectBuildProfile: typeof loadProjectBuildProfile;
  readonly loadModuleBuildProfile: typeof loadModuleBuildProfile;
  readonly loadModuleJson: typeof loadModuleJson;
  readonly loadModuleJsonIfExists: typeof loadModuleJsonIfExists;
  readonly loadOhPackage: typeof loadOhPackage;
}

/** The file-backed default loader bundle. */
export const defaultManifestLoaders: ManifestLoaders = {
  loadAppJson,
  loadProjectBuildProfile,
  loadModuleBuildProfile,
  loadModuleJson,
  loadModuleJsonIfExists,
  loadOhPackage,
};
