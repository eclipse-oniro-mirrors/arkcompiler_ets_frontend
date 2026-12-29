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

import { resolveEffectiveProduct } from '../../../../../src/abilities/project/sdk/product';
import { ModelFindingsError } from '../../../../../src/abilities/project/discovery/errors';
import { RuntimeOS } from '../../../../../src/abilities/project/sdk/types';
import type { BuildProfileApp } from '../../../../../src/abilities/project/discovery/manifests';

describe('effective-product resolution', () => {
  test('a declared product narrows to its runtimeOS and compileSdkVersion', () => {
    const app: BuildProfileApp = {
      products: [{ name: 'default', runtimeOS: 'HarmonyOS', compileSdkVersion: '26.0.0', arkTSVersion: '1.2' }],
    };
    const effective = resolveEffectiveProduct(app, undefined);
    expect(effective.product).toBe('default');
    expect(effective.runtimeOS).toBe(RuntimeOS.HARMONYOS);
    expect(effective.compileSdkVersion?.fullVersion).toBe('26.0.0');
    expect(effective.compileSdkVersion?.api).toBe('26.0.0');
  });

  test('--product picks the named product', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [
        { name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2' },
        { name: 'release', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.1.0' },
      ],
    };
    const effective = resolveEffectiveProduct(app, 'release');
    expect(effective.product).toBe('release');
    expect(effective.compileSdkVersion?.fullVersion).toBe('5.1.0');
  });

  test('compileSdkVersion falls back to compatibleSdkVersion', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2' }],
    };
    expect(resolveEffectiveProduct(app, undefined).compileSdkVersion?.fullVersion).toBe('5.0.2');
  });

  test('the implicit default reads the legacy app-section version', () => {
    const app: BuildProfileApp = { compatibleSdkVersion: '5.0.2', arkTSVersion: '1.2' };
    const effective = resolveEffectiveProduct(app, undefined);
    expect(effective.product).toBe('default');
    expect(effective.runtimeOS).toBe(RuntimeOS.OPENHARMONY);
    expect(effective.compileSdkVersion?.fullVersion).toBe('5.0.2');
  });

  test('the parenthesized version infers HarmonyOS', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', compatibleSdkVersion: '5.0.2(14)' }],
    };
    const effective = resolveEffectiveProduct(app, undefined);
    expect(effective.runtimeOS).toBe(RuntimeOS.HARMONYOS);
    // The old spelling keeps the release as `api` and the API level as the
    // full version — the spelling apiVersion.ts defines.
    expect(effective.compileSdkVersion?.api).toBe('5.0.2');
    expect(effective.compileSdkVersion?.fullVersion).toBe('14');
  });

  test('a plain number version infers OpenHarmony', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', compatibleSdkVersion: 12 }],
    };
    const effective = resolveEffectiveProduct(app, undefined);
    expect(effective.runtimeOS).toBe(RuntimeOS.OPENHARMONY);
    expect(effective.compileSdkVersion?.api).toBe('12');
    expect(effective.compileSdkVersion?.version).toBe(12);
  });

  test('a declared runtimeOS is validated', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'UnknownOS', compatibleSdkVersion: '5.0.2' }],
    };
    const failure = resolveFailure(app, undefined);
    expect(failure.findings).toHaveLength(1);
    expect(failure.findings[0]?.message).toContain("runtimeOS 'UnknownOS'");
    expect(failure.findings[0]?.message).toContain("'HarmonyOS' or 'OpenHarmony'");
  });

  test('a declared runtimeOS outranks the version-format inference', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2(14)' }],
    };
    // OpenHarmony rejects the parenthesized spelling — the declared OS and
    // the version must agree, not be silently reconciled.
    const failure = resolveFailure(app, undefined);
    expect(failure.findings[0]?.message).toContain('invalid SDK version');
  });

  test('an unparseable version is wrapped as a finding', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: 'next' }],
    };
    const failure = resolveFailure(app, undefined);
    expect(failure.findings[0]?.message).toContain("Product 'default' declares an invalid SDK version");
  });

  test('an undeclared version resolves to undefined (the SDK selection falls back on disk)', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'OpenHarmony' }],
    };
    const effective = resolveEffectiveProduct(app, undefined);
    expect(effective.compileSdkVersion).toBeUndefined();
  });

  test('a declared runtimeOS keeps an undeclared version undefined', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', runtimeOS: 'HarmonyOS', compatibleSdkVersion: undefined }],
    };
    expect(resolveEffectiveProduct(app, undefined).compileSdkVersion).toBeUndefined();
  });

  test('an unknown product is a finding for direct callers', () => {
    const app: BuildProfileApp = {
      arkTSVersion: '1.2',
      products: [{ name: 'default', compatibleSdkVersion: '5.0.2' }],
    };
    const failure = resolveFailure(app, 'beta');
    expect(failure.findings[0]?.message).toContain("Unknown product 'beta'");
  });

  describe('arkTSVersion check', () => {
    test('a product without arkTSVersion "1.2" is a finding', () => {
      const app: BuildProfileApp = {
        products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2' }],
      };
      const failure = resolveFailure(app, undefined);
      expect(failure.findings[0]?.message).toContain('does not declare arkTSVersion "1.2"');
    });

    test('a wrong arkTSVersion value is a finding', () => {
      const app: BuildProfileApp = {
        products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2', arkTSVersion: '1.1' }],
      };
      const failure = resolveFailure(app, undefined);
      expect(failure.findings[0]?.message).toContain('does not declare arkTSVersion "1.2"');
    });

    test('the app-section arkTSVersion feeds the implicit default product', () => {
      const app: BuildProfileApp = { arkTSVersion: '1.2', compatibleSdkVersion: '5.0.2' };
      expect(resolveEffectiveProduct(app, undefined).product).toBe('default');
    });
  });

  describe('API 26+ target-level runtimeOS fallback', () => {
    test('a single agreed target runtimeOS wins when the product declares none', () => {
      const app: BuildProfileApp = {
        arkTSVersion: '1.2',
        products: [{ name: 'default', compileSdkVersion: '26.0.1' }],
      };
      const effective = resolveEffectiveProduct(app, undefined, [{ runtimeOS: 'OpenHarmony' }, {}]);
      expect(effective.runtimeOS).toBe(RuntimeOS.OPENHARMONY);
      expect(effective.compileSdkVersion?.fullVersion).toBe('26.0.1');
    });

    test('a conflicting target runtimeOS is a finding', () => {
      const app: BuildProfileApp = {
        arkTSVersion: '1.2',
        products: [{ name: 'default', compileSdkVersion: '26.0.1' }],
      };
      const failure = resolveFailureTargets(app, undefined, [{ runtimeOS: 'OpenHarmony' }, { runtimeOS: 'HarmonyOS' }]);
      expect(failure.findings[0]?.message).toContain('no runtimeOS and its module targets declare none or conflicting');
    });

    test('no target runtimeOS at API 26+ is a finding', () => {
      const app: BuildProfileApp = {
        arkTSVersion: '1.2',
        products: [{ name: 'default', compileSdkVersion: '26.0.1' }],
      };
      const failure = resolveFailureTargets(app, undefined, [{}, {}]);
      expect(failure.findings[0]?.message).toContain('no runtimeOS and its module targets declare none or conflicting');
    });

    test('below API 26 the version-format inference still decides', () => {
      const app: BuildProfileApp = {
        arkTSVersion: '1.2',
        products: [{ name: 'default', compileSdkVersion: '5.0.2' }],
      };
      const effective = resolveEffectiveProduct(app, undefined, [{ runtimeOS: 'OpenHarmony' }]);
      expect(effective.runtimeOS).toBe(RuntimeOS.OPENHARMONY);
    });

    test('an invalid target runtimeOS value is a finding', () => {
      const app: BuildProfileApp = {
        arkTSVersion: '1.2',
        products: [{ name: 'default', compileSdkVersion: '26.0.1' }],
      };
      const failure = resolveFailureTargets(app, undefined, [{ runtimeOS: 'UnknownOS' }]);
      expect(failure.findings[0]?.message).toContain("runtimeOS 'UnknownOS'");
    });
  });
});

/** The ModelFindingsError the resolution throws for the failing input. */
function resolveFailure(app: BuildProfileApp | undefined, product: string | undefined): ModelFindingsError {
  try {
    resolveEffectiveProduct(app, product);
  } catch (err) {
    if (err instanceof ModelFindingsError) {
      return err;
    }
    throw new Error(`expected a ModelFindingsError, got: ${String(err)}`);
  }
  throw new Error(`expected product '${product ?? 'default'}' to fail resolution`);
}

/** Like resolveFailure, passing the target table too. */
function resolveFailureTargets(
  app: BuildProfileApp | undefined,
  product: string | undefined,
  targets: readonly { readonly runtimeOS?: string }[],
): ModelFindingsError {
  try {
    resolveEffectiveProduct(app, product, targets);
  } catch (err) {
    if (err instanceof ModelFindingsError) {
      return err;
    }
    throw new Error(`expected a ModelFindingsError, got: ${String(err)}`);
  }
  throw new Error(`expected product '${product ?? 'default'}' to fail resolution`);
}
