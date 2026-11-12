/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ProjectMetadata, ModuleMetadata } from './model/projectMetadata';
import type { SdkLayout } from './sdk/types';
import type { BuildProfile, BuildProfileModule } from './discovery/manifests';
import { ConfigRuleError } from './errors';

export interface ProjectSdk {
  readonly product: string;
  readonly layout: SdkLayout;
}

export function resolveModuleName(name: string, model: ProjectMetadata): ModuleMetadata {
  const byName = model.modules.all.filter((module) => module.origin === 'project' && module.name === name);
  if (byName.length === 1) {
    return byName[0];
  }
  if (byName.length > 1) {
    throw new ConfigRuleError(`module name '${name}' matches multiple project modules`);
  }
  const byPackageName = model.modules.byPackageName.get(name);
  if (byPackageName !== undefined) {
    return byPackageName;
  }
  const names = model.modules.all.filter((module) => module.origin === 'project').map((module) => module.name);
  let hint = `known modules: ${names.join(', ')}`;
  const packages = model.modules.all.map((module) => module.packageName);
  if (packages.length > 0) {
    hint += `; packages: ${packages.join(', ')}`;
  }
  throw new ConfigRuleError(`unknown module '${name}'`, hint);
}

export function resolveTargetNames(target: string | undefined, model: ProjectMetadata): string[] {
  return target === undefined ? collectTargetNames(model) : [target];
}

function collectTargetNames(model: ProjectMetadata): string[] {
  return [
    ...new Set(
      model.modules.all
        .filter((module) => module.origin === 'project')
        .flatMap((module) => module.targets.filter((row) => !row.isTest).map((row) => row.name)),
    ),
  ];
}

export async function selectProjectSdk(model: ProjectMetadata, product?: string): Promise<ProjectSdk> {
  const [{ resolveEffectiveProduct }, { selectSdk }] = await Promise.all([
    import('./sdk/product'),
    import('./sdk/select'),
  ]);
  const targets = model.modules.all.filter((module) => module.origin === 'project').flatMap((module) => module.targets);
  const effective = resolveEffectiveProduct(model.buildProfile.app, product, targets);
  const layout = await selectSdk(model.projectRoot, effective.runtimeOS, effective.compileSdkVersion);
  return { product: effective.product, layout };
}

/** Validates project-local product and target selections shared by add and gen. */
export function validateProjectSelection(
  options: { readonly product?: string; readonly target?: string },
  model: ProjectMetadata,
): void {
  validateTargetOption(options.target, model);
  validateProductOption(options.product, model);
  validateTargetProductBinding(options.product, options.target, model.buildProfile);
}

function validateTargetOption(target: string | undefined, model: ProjectMetadata): void {
  if (target === undefined) {
    return;
  }
  const names = new Set<string>();
  for (const module of model.modules.all) {
    if (module.origin === 'project') {
      for (const row of module.targets) {
        names.add(row.name);
      }
    }
  }
  if (!names.has(target)) {
    const hint =
      names.size === 0
        ? 'the project declares no modules, so it has no targets'
        : `available targets: ${[...names].join(', ')}`;
    throw new ConfigRuleError(`unknown target '${target}'`, hint);
  }
}

function validateProductOption(product: string | undefined, model: ProjectMetadata): void {
  if (product === undefined) {
    return;
  }
  const products = model.buildProfile.app?.products;
  if (products === undefined) {
    if (product !== 'default') {
      throw new ConfigRuleError(
        `unknown product '${product}'`,
        "the project declares no products; the only product is 'default'",
      );
    }
    return;
  }
  const names = products.map((entry) => entry.name);
  if (!names.includes(product)) {
    throw new ConfigRuleError(`unknown product '${product}'`, `available products: ${names.join(', ')}`);
  }
}

/** Explicit target/product combinations must respect the project-level bindings. */
function validateTargetProductBinding(
  product: string | undefined,
  target: string | undefined,
  profile: BuildProfile,
): void {
  if (target === undefined || product === undefined) {
    return;
  }
  const bindings = profile.modules?.filter((module) => targetBelongsToProduct(module, target, product)) ?? [];
  if (bindings.length > 0) {
    return;
  }
  throw new ConfigRuleError(
    `target '${target}' does not belong to product '${product}'`,
    'check modules[].targets[].applyToProducts in the project build-profile.json5',
  );
}

function targetBelongsToProduct(module: BuildProfileModule, target: string, product: string): boolean {
  const binding = module.targets?.find((candidate) => candidate.name === target);
  if (binding !== undefined) {
    return binding.applyToProducts === undefined || binding.applyToProducts.includes(product);
  }
  // A module without a binding for a custom target does not participate in it.
  // The built-in default target is the HAR-compatible implicit binding.
  return target === 'default' && !module.targets?.some((candidate) => candidate.name === 'default');
}
