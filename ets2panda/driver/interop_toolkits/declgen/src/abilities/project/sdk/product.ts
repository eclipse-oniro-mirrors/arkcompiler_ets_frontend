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
 * Effective-product resolution: the one product the run compiles for, narrowed
 * to the inputs the SDK selection needs — the runtimeOS and the compile SDK
 * version. The model keeps every product's facts raw (the spec assigns the
 * narrowing to the downstream of the model); this file is that narrowing for
 * the SDK: `--product` (the caller has already validated it against the
 * model) or the implicit `default`, the declared version fields with their
 * documented fallbacks, and the runtimeOS with its format inference.
 *
 * Every problem is one ModelFinding aggregated into a ModelFindingsError:
 * like the model load (or its SDK), the failure renders under the
 * invalid-project-model identity and stops the run.
 */

import type { BuildProfileApp, ProductConfig } from '../discovery/manifests';
import { ModelFindingsError, errorMessage } from '../discovery/errors';
import { logger } from '../../../logger';
import { oldVersionRegex } from './versionRegex';
import { parseApiVersion } from './apiVersion';
import { RuntimeOS } from './types';
import type { ApiMeta } from './types';

const log = logger('cli');

/**
 * The implicit product of a build-profile without `products[]` (the display
 * copy the CLI plan keeps is its own: this one is the resolution constant).
 */
export const DEFAULT_PRODUCT = 'default';

/** The effective product, narrowed to the SDK selection's inputs. */
export interface EffectiveProduct {
  /** The product name the run compiles for (the implicit `default` resolved). */
  readonly product: string;
  /** The OS the SDK must provide for: declared, or inferred from the version. */
  readonly runtimeOS: RuntimeOS;
  /** Parsed compile SDK version; undefined when the product declares none. */
  readonly compileSdkVersion: ApiMeta | undefined;
}

/**
 * Resolves the effective product of the run. `product` is the raw `--product`
 * value (`undefined` = the implicit default); `app` is the model's project
 * build-profile `app` section. Throws ModelFindingsError when the product
 * cannot be narrowed.
 */
export function resolveEffectiveProduct(
  app: BuildProfileApp | undefined,
  product: string | undefined,
  targets?: readonly { readonly runtimeOS?: string }[],
): EffectiveProduct {
  const name = product ?? DEFAULT_PRODUCT;
  const products = app?.products;
  const entry = products?.find((candidate) => candidate.name === name);
  if (products !== undefined && entry === undefined) {
    // Defensive: the CLI validates --product against the model before this
    // runs; a direct caller deserves the same failure shape, not a crash.
    throw finding(`Unknown product '${name}': it is not declared in build-profile.json5.`);
  }

  checkArkTSVersion(entry, app, name);

  // The legacy app-section fields feed the implicit default product of a
  // pre-API-12 build-profile; a declared product carries its own fields.
  const versionSource: BuildProfileApp | ProductConfig = entry ?? app ?? {};
  const rawVersion = versionSource.compileSdkVersion ?? versionSource.compatibleSdkVersion;

  // An undeclared version is not an error here: it stays undefined and the
  // SDK selection resolves it on disk (the per-OS fallback in select.ts).
  // The runtimeOS still needs a declared version to infer from — a product
  // with neither is a finding.
  const runtimeOS =
    declaredRuntimeOS(entry, name) ??
    targetLevelRuntimeOS(targets, name, rawVersion) ??
    inferRuntimeOS(rawVersion, name);
  const compileSdkVersion = rawVersion === undefined ? undefined : parseVersion(rawVersion, name, runtimeOS);

  log.debug(
    `Effective product '${name}': runtimeOS ${runtimeOS}, compileSdkVersion ` +
      `${compileSdkVersion?.fullVersion ?? '(newest installed)'}`,
  );
  return { product: name, runtimeOS, compileSdkVersion };
}

/** Validates the optional declared runtimeOS. */
function declaredRuntimeOS(entry: ProductConfig | undefined, product: string): RuntimeOS | undefined {
  const declared = entry?.runtimeOS;
  if (declared === undefined) {
    return undefined;
  }
  if (declared === RuntimeOS.HARMONYOS) {
    return RuntimeOS.HARMONYOS;
  }
  if (declared === RuntimeOS.OPENHARMONY) {
    return RuntimeOS.OPENHARMONY;
  }
  throw finding(
    `Product '${product}' declares runtimeOS '${declared}': expected 'HarmonyOS' or 'OpenHarmony' in build-profile.json5.`,
  );
}

/** Throws when the product has no arkTSVersion "1.2" (the static-ArkTS feature gate). */
function checkArkTSVersion(entry: ProductConfig | undefined, app: BuildProfileApp | undefined, product: string): void {
  const declared = entry?.arkTSVersion ?? app?.arkTSVersion;
  if (declared !== '1.2') {
    throw finding(
      `Product '${product}' does not declare arkTSVersion "1.2": the static-ArkTS feature is not configured for this product.`,
    );
  }
}

/**
 * API 26+ target-level runtimeOS fallback: when the product declares no
 * runtimeOS, every in-project module target that declares one must agree;
 * a single agreed value wins, anything else (none declared, or a conflict)
 * is a finding. Below API 26 the version-format inference decides instead.
 */
function targetLevelRuntimeOS(
  targets: readonly { readonly runtimeOS?: string }[] | undefined,
  product: string,
  rawVersion: string | number | undefined,
): RuntimeOS | undefined {
  if (targets === undefined || !isApi26OrLater(rawVersion)) {
    return undefined;
  }
  const declared = new Set<string>();
  for (const target of targets) {
    if (target.runtimeOS !== undefined) {
      declared.add(target.runtimeOS);
    }
  }
  if (declared.size === 1) {
    const only = [...declared][0] as string;
    if (only === RuntimeOS.HARMONYOS || only === RuntimeOS.OPENHARMONY) {
      return only;
    }
    throw finding(
      `Product '${product}' has no runtimeOS and its targets declare runtimeOS '${only}': expected 'HarmonyOS' or 'OpenHarmony' in build-profile.json5.`,
    );
  }
  throw finding(
    `Product '${product}' declares no runtimeOS and its module targets declare none or conflicting values (API 26+): ` +
      `set products[].runtimeOS in build-profile.json5.`,
  );
}

/** Whether the raw version resolves to API 26 or later (a bare number ≥ 26, or a dotted M.S.F whose major ≥ 26). */
function isApi26OrLater(rawVersion: string | number | undefined): boolean {
  if (rawVersion === undefined) {
    return false;
  }
  if (typeof rawVersion === 'number') {
    return rawVersion >= 26;
  }
  const major = Number(rawVersion.split('.')[0]);
  return !Number.isNaN(major) && major >= 26;
}

/** Infers the runtime OS from the product's SDK version spelling. */
function inferRuntimeOS(rawVersion: string | number | undefined, product: string): RuntimeOS {
  if (rawVersion === undefined) {
    throw finding(
      `Product '${product}' declares neither a runtimeOS nor an SDK version: set them in build-profile.json5 ` +
        '(products[].runtimeOS, compatibleSdkVersion or compileSdkVersion).',
    );
  }
  return typeof rawVersion === 'string' && oldVersionRegex.test(rawVersion)
    ? RuntimeOS.HARMONYOS
    : RuntimeOS.OPENHARMONY;
}

/** Parses the effective compile SDK version; an omitted version is not guessed. */
function parseVersion(rawVersion: string | number | undefined, product: string, runtimeOS: RuntimeOS): ApiMeta {
  if (rawVersion === undefined) {
    throw finding(
      `Product '${product}' declares no SDK version: set compileSdkVersion or compatibleSdkVersion in build-profile.json5.`,
    );
  }
  try {
    return parseApiVersion(rawVersion, runtimeOS === RuntimeOS.HARMONYOS);
  } catch (err) {
    throw finding(`Product '${product}' declares an invalid SDK version: ${errorMessage(err)}`);
  }
}

function finding(message: string): ModelFindingsError {
  return new ModelFindingsError([{ message }]);
}
