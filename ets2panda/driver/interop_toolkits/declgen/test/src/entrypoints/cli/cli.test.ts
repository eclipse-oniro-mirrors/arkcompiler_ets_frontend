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

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import JSON5 from 'json5';

import { run } from '../../../../src/entrypoints/cli';
import type { RunContext } from '../../../../src/entrypoints/cli';
import * as runLog from '../../../../src/entrypoints/cli/runlog';

describe('interop-decl CLI', () => {
  let projectRoot: string;
  let nonRootDir: string;
  let sdkDir: string;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  let stderrWriteSpy: jest.SpyInstance;

  beforeEach(() => {
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-cli-project-'));
    // No build-profile.json5: a cwd that is not a project root.
    nonRootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-cli-nonroot-'));

    // A minimal but complete ArkTS project the model can assemble: AppScope,
    // the project build profile (two products, one module) and the entry
    // module's manifest triplet with a declared "phone" target. The products
    // carry the SDK inputs the selection resolves: OpenHarmony products over
    // two API versions, so --product is observable in the selected SDK.
    fs.mkdirSync(path.join(projectRoot, 'AppScope'), { recursive: true });
    writeJson(path.join(projectRoot, 'AppScope', 'app.json5'), {});
    writeJson(path.join(projectRoot, 'build-profile.json5'), {
      app: {
        products: [
          { name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2', arkTSVersion: '1.2' },
          { name: 'release', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.1.1', arkTSVersion: '1.2' },
        ],
      },
      modules: [{ name: 'entry', srcPath: './entry' }],
    });
    const entry = path.join(projectRoot, 'entry');
    fs.mkdirSync(entry, { recursive: true });
    writeJson(path.join(entry, 'oh-package.json5'), { name: 'com.example.entry' });
    writeJson(path.join(entry, 'build-profile.json5'), {
      targets: [{ name: 'phone', source: { sourceRoots: ['src/phone'] } }],
    });
    fs.mkdirSync(path.join(entry, 'src', 'main', 'ets'), { recursive: true });
    writeJson(path.join(entry, 'src', 'main', 'module.json5'), { module: { name: 'entry', type: 'entry' } });
    fs.writeFileSync(path.join(entry, 'src', 'main', 'ets', 'Index.ets'), 'let a = 1;', 'utf-8');

    // A project-root-level file outside any module used to exercise removed
    // gen file forms; it is not an accepted add input.
    fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, 'src', 'a.ets'), 'let x = 1;', 'utf-8');

    // A fabricated SDK the selection can resolve: per API version, the
    // oh-uni-package.json the component parser accepts (path, displayName,
    // four-part version, apiVersion) plus the arkts-sta layout (ets/static,
    // ets/dynamic) selectSdk requires. local.properties points the project
    // at it, as a DevEco project would.
    sdkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-cli-sdk-'));
    writeSdkComponent(sdkDir, '5.0.2');
    writeSdkComponent(sdkDir, '5.1.1');
    fs.writeFileSync(path.join(projectRoot, 'local.properties'), `sdk.dir=${sdkDir}\n`, 'utf-8');

    // The SDK discovery falls back to environment variables; keep them out so
    // local.properties is the fixture's only source and the error-path tests
    // stay deterministic on machines that have a DevEco installation.
    delete process.env.OHOS_BASE_SDK_HOME;
    delete process.env.DEVECO_SDK_HOME;

    // Plan lines go to stdout via console.log; errors to stderr. Keep both
    // silent so assertions read the captured calls without polluting the run.
    stdoutSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    stderrSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    // Engine-rendered diagnostics (emitters/cli.ts) bypass console and write
    // to process.stderr directly; capture that lane too.
    stderrWriteSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    // Color handling in output.ts reads process.env, not from RunContext.
    process.env.NO_COLOR = '1';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.NO_COLOR;
    delete process.env.DEVECO_SDK_HOME;
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(nonRootDir, { recursive: true, force: true });
    fs.rmSync(sdkDir, { recursive: true, force: true });
  });

  function context(): RunContext {
    return { cwd: projectRoot };
  }

  function outside(): RunContext {
    return { cwd: nonRootDir };
  }

  function stdout(): string {
    return stdoutSpy.mock.calls.map((call) => call.join(' ')).join('\n');
  }

  function stderr(): string {
    return stderrSpy.mock.calls.map((call) => call.join(' ')).join('\n');
  }

  /** The engine lane: diagnostics rendered by emitters/cli.ts. */
  function engineStderr(): string {
    return stderrWriteSpy.mock.calls.map((call) => String(call[0])).join('');
  }

  /** Installs an external package the entry module depends on. */
  function installExternalPackage(): void {
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {
      name: 'com.example.entry',
      dependencies: { 'lib.ext': 'file:./libs/lib' },
    });
    fs.mkdirSync(path.join(projectRoot, 'oh_modules', 'lib.ext'), { recursive: true });
    writeJson(path.join(projectRoot, 'oh_modules', 'lib.ext', 'oh-package.json5'), { name: 'lib.ext' });
  }

  /** Adds an in-project HAR, optionally declared as a dependency of the entry. */
  function installProjectLibrary(withDependency = true): string {
    const profilePath = path.join(projectRoot, 'build-profile.json5');
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as {
      modules: { name: string; srcPath: string }[];
    };
    profile.modules.push({ name: 'library', srcPath: './library' });
    writeJson(profilePath, profile);
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {
      name: 'com.example.entry',
      ...(withDependency ? { dependencies: { 'com.example.library': 'file:./library' } } : {}),
    });

    const library = path.join(projectRoot, 'library');
    const sourceDir = path.join(library, 'src', 'main', 'ets');
    fs.mkdirSync(sourceDir, { recursive: true });
    writeJson(path.join(library, 'oh-package.json5'), { name: 'com.example.library' });
    writeJson(path.join(library, 'build-profile.json5'), {});
    writeJson(path.join(library, 'src', 'main', 'module.json5'), { module: { name: 'library', type: 'har' } });
    const input = path.join(sourceDir, 'Index.ats');
    fs.writeFileSync(input, '');
    return input;
  }

  // -- gen: products and targets ---------------------------------------------

  test('gen uses the default product when --product is omitted', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('product:   default');
    expect(stdout()).toContain('project:');
  });

  test('gen accepts --product with a declared name', async () => {
    expect(await run(['gen', 'entry', '--product', 'release', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('product:   release');
  });

  test('old gen file and gen module scopes are rejected', async () => {
    expect(await run(['gen', 'file', 'src/a.ets', '--dry-run'], context())).toBe(2);
    expect(await run(['gen', 'module', 'entry', '--dry-run'], context())).toBe(2);
  });

  test('an empty --product value is unspecified and displays the default product', async () => {
    expect(await run(['gen', 'entry', '--product', '', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('product:   default');
  });

  test('--product without a value is a usage error', async () => {
    expect(await run(['gen', 'entry', '--product'], context())).toBe(2);
  });

  test('gen generates for all targets when --target is omitted', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('targets:   all');
  });

  test('gen accepts --target with a declared target name', async () => {
    expect(await run(['gen', 'entry', '--target', 'phone', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('targets:   phone');
  });

  test('an empty --target value falls back to all targets', async () => {
    expect(await run(['gen', 'entry', '--target', '', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('targets:   all');
  });

  test('--target without a value is a usage error', async () => {
    expect(await run(['gen', 'entry', '--target'], context())).toBe(2);
  });

  test('removed options and scopes are rejected', async () => {
    expect(await run(['gen', 'entry', '--map', 'src/a.ets=interop/a.d.ets'], context())).toBe(2);
    expect(await run(['gen', 'entry', '--out-dir', 'build'], context())).toBe(2);
    expect(await run(['gen', 'entry', '--no-cache'], context())).toBe(2);
    expect(await run(['gen', 'file', 'src/a.ets', '--dry-run'], context())).toBe(2);
  });

  test('DECLGEN_NO_CACHE no longer affects the plan', async () => {
    process.env.DECLGEN_NO_CACHE = '1';
    try {
      expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
      expect(stdout()).toContain('cache use: incremental (read and write)');
    } finally {
      delete process.env.DECLGEN_NO_CACHE;
    }
  });

  // -- project model wiring ------------------------------------------------

  test('the plan prints configured source entries instead of the configuration root', async () => {
    installProjectLibrary();
    writeJson(path.join(projectRoot, 'entry', 'interop-config.json5'), {
      interopEntries: { dependency: { package: ['com.example.library'] } },
    });

    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('entry:     com.example.library');
    expect(stdout()).not.toContain('entry:     entry');
  });

  test('gen validates the selected module interop configuration', async () => {
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');
    fs.writeFileSync(configPath, '{ invalid', 'utf-8');

    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    expect(engineStderr()).toContain('Invalid interop configuration.');
    expect(stdout()).toBe('');
  });

  test('gen accepts module names and package names', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(await run(['gen', 'com.example.entry', '--dry-run'], context())).toBe(0);
  });

  test('an unknown module name fails with what the project contains', async () => {
    installExternalPackage();
    expect(await run(['gen', 'nope', '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain("unknown module 'nope'");
    expect(stderr()).toContain('known modules: entry');
    expect(stderr()).toContain('packages: com.example.entry, lib.ext');
  });

  test('an unknown --target fails with the available targets', async () => {
    expect(await run(['gen', 'entry', '--target', 'tablet', '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain("unknown target 'tablet'");
    expect(stderr()).toContain('available targets: phone, default, ohosTest');
  });

  test('a project without modules has no targets to select', async () => {
    writeJson(path.join(projectRoot, 'build-profile.json5'), {
      app: {
        products: [
          { name: 'default', arkTSVersion: '1.2' },
          { name: 'release', arkTSVersion: '1.2' },
        ],
      },
      modules: [],
    });
    expect(await run(['gen', 'entry', '--target', 'default', '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain("unknown target 'default'");
    expect(stderr()).toContain('the project declares no modules, so it has no targets');
  });

  test('an unknown --product fails with the declared products', async () => {
    expect(await run(['gen', 'entry', '--product', 'beta', '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain("unknown product 'beta'");
    expect(stderr()).toContain('available products: default, release');
  });

  test('without declared products only the default product is accepted', async () => {
    // The legacy app-section SDK version feeds the implicit default product
    // (the pre-API-12 position); the runtimeOS is inferred from the format.
    writeJson(path.join(projectRoot, 'build-profile.json5'), {
      app: { compatibleSdkVersion: '5.0.2', arkTSVersion: '1.2' },
      modules: [{ name: 'entry', srcPath: './entry' }],
    });
    expect(await run(['gen', 'entry', '--product', 'release', '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain("unknown product 'release'");
    expect(stderr()).toContain("the project declares no products; the only product is 'default'");
    expect(await run(['gen', 'entry', '--product', 'default', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('product:   default');
    expect(stdout()).toContain(`sdk:       ${path.join(sdkDir, '5.0.2', 'ets')}`);
  });

  test('the plan shows the SDK the effective product selects', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain(`sdk:       ${path.join(sdkDir, '5.0.2', 'ets')}`);
  });

  test("--product selects that product's SDK version", async () => {
    expect(await run(['gen', 'entry', '--product', 'release', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain(`sdk:       ${path.join(sdkDir, '5.1.1', 'ets')}`);
    expect(stdout()).not.toContain(`sdk:       ${path.join(sdkDir, '5.0.2', 'ets')}`);
  });

  test('a product without an SDK version falls back to the newest installed SDK', async () => {
    writeJson(path.join(projectRoot, 'build-profile.json5'), {
      app: { products: [{ name: 'default', runtimeOS: 'OpenHarmony', arkTSVersion: '1.2' }] },
      modules: [{ name: 'entry', srcPath: './entry' }],
    });
    // No compileSdkVersion declared: the fallback picks the newest versioned
    // directory the fixture installed (5.1.1 over 5.0.2).
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain(`sdk:       ${path.join(sdkDir, '5.1.1', 'ets')}`);
  });

  test('a missing SDK directory is a configuration error', async () => {
    fs.rmSync(path.join(projectRoot, 'local.properties'), { force: true });
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    const rendered = engineStderr();
    expect(rendered).toContain('error [12003002]');
    expect(rendered).toContain('sdk.dir in local.properties or OHOS_BASE_SDK_HOME in environment variables');
    expect(stdout()).toBe('');
  });

  test('an unparsable local.properties is a configuration error', async () => {
    // An invalid \uXXXX escape is what the properties parser rejects.
    fs.writeFileSync(path.join(projectRoot, 'local.properties'), 'sdk.dir=a\\uZZZZ\n', 'utf-8');
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    const rendered = engineStderr();
    expect(rendered).toContain('error [12003002]');
    expect(rendered).toContain('Failed to parse local.properties');
    expect(stdout()).toBe('');
  });

  test('an SDK without the arkts-sta layout is a configuration error', async () => {
    // The ets component resolves, but ets/dynamic does not exist.
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'dynamic'), { recursive: true, force: true });
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    const rendered = engineStderr();
    expect(rendered).toContain('error [12003002]');
    expect(rendered).toContain('Arkts-sta feature seems not available in the selected sdk');
    expect(stdout()).toBe('');
  });

  test('a model that cannot be assembled fails with its findings before the gate', async () => {
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {});
    expect(await run(['gen', 'entry'], context())).toBe(3);
    const rendered = engineStderr();
    const manifest = path.join(projectRoot, 'entry', 'oh-package.json5');
    expect(rendered).toContain('error [12003002]:');
    expect(rendered).toContain(`. At ${manifest}`);
    expect(rendered).toContain("Module 'entry' declares no package name");
    expect(rendered).toContain('hint: Fix the reported project file, then re-run.');
    // The registry name is not part of the rendered form (2026-11-04 ruling).
    expect(rendered).not.toContain('(name:');
    // The old call-site render lane is gone; the plan never prints.
    expect(stderr()).toBe('');
    expect(stdout()).toBe('');
    expect(rendered).not.toContain('the project model could not be loaded');
    expect(rendered).not.toContain('declaration generation is not implemented');
  });

  test('a missing AppScope/app.json5 fails the run as one bridged diagnostic', async () => {
    fs.rmSync(path.join(projectRoot, 'AppScope'), { recursive: true, force: true });
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    const rendered = engineStderr();
    const appJson = path.join(projectRoot, 'AppScope', 'app.json5');
    expect(rendered).toContain('error [12003002]');
    expect(rendered).toContain(`Cannot find '${appJson}'`);
    expect(rendered).toContain('expected the AppScope/app.json5');
    // The "Cannot find" message already quotes the path; the location clause
    // must not repeat it on the same line.
    expect(rendered).not.toContain(`At ${appJson}`);
    expect(rendered).not.toContain('(name:');
    expect(stderr()).toBe('');
    expect(stdout()).toBe('');
  });

  // -- --diagnostic -----------------------------------------------------------

  test('severity rules echo in the plan', async () => {
    expect(
      await run(
        ['gen', 'entry', '--diagnostic', 'error=interop-tags', '--diagnostic', 'info=tsc', '--dry-run'],
        context(),
      ),
    ).toBe(0);
    expect(stdout()).toContain('severity:  error=interop-tags, info=tsc');
  });

  test('--warnings-as-errors echoes as the warnings sugar rule', async () => {
    expect(await run(['gen', 'entry', '--warnings-as-errors', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('severity:  error=warnings');
  });

  test('an unknown diagnostic spec is a usage error listing the known names', async () => {
    expect(await run(['gen', 'entry', '--diagnostic', 'error=nope', '--dry-run'], context())).toBe(2);
    expect(stderr()).toContain("unknown diagnostic spec 'nope'");
    expect(stderr()).toContain('known names:');
    expect(stdout()).toBe('');
  });

  test('an invalid diagnostic level is a usage error', async () => {
    expect(await run(['gen', 'entry', '--diagnostic', 'fatal=interop-tags', '--dry-run'], context())).toBe(2);
    expect(stderr()).toContain("invalid diagnostic level 'fatal' in 'fatal=interop-tags'");
  });

  test('demoted model findings render as info but keep the failure exit code', async () => {
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {});
    expect(await run(['gen', 'entry', '--diagnostic', 'info=invalid-project-model', '--dry-run'], context())).toBe(3);
    const rendered = engineStderr();
    expect(rendered).toContain('info [12003002]');
    expect(rendered).toContain('(was error)');
    expect(rendered).not.toContain('error [12003002]');
  });

  test('suppressed model findings render nothing but still stop the run', async () => {
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {});
    expect(await run(['gen', 'entry', '--diagnostic', 'suppress=project-model', '--dry-run'], context())).toBe(3);
    expect(engineStderr()).toBe('');
    expect(stderr()).toBe('');
    expect(stdout()).toBe('');
  });

  test('clean cache does not load the project model', async () => {
    fs.rmSync(path.join(projectRoot, 'AppScope'), { recursive: true, force: true });
    expect(await run(['clean', 'cache', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('clean cache (dry-run)');
    expect(stderr()).toBe('');
  });

  // -- --project-dir --------------------------------------------------------

  test('gen accepts --project-dir pointing at a project root', async () => {
    expect(await run(['gen', 'entry', '--project-dir', projectRoot, '--dry-run'], outside())).toBe(0);
    expect(stdout()).toContain(`cache:     ${path.join(projectRoot, 'build', '.declgen')}`);
  });

  test('--project-dir must name a project root', async () => {
    expect(await run(['gen', 'entry', '--project-dir', nonRootDir], context())).toBe(3);
    expect(stderr()).toContain('is not an ArkTS project root');
  });

  test('an empty --project-dir falls back to the cwd', async () => {
    expect(await run(['gen', 'entry', '--project-dir', '', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain(`cache:     ${path.join(projectRoot, 'build', '.declgen')}`);
  });

  test('--project-dir without a value is a usage error', async () => {
    expect(await run(['gen', 'entry', '--project-dir'], context())).toBe(2);
  });

  test('gen without --project-dir needs the cwd to be a project root', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], outside())).toBe(3);
    expect(stderr()).toContain('is not an ArkTS project root');
  });

  // -- generation execution --------------------------------------------------

  test('gen saves the product plan and executes the runner', async () => {
    const ets = path.join(sdkDir, '5.0.2', 'ets');
    const tsconfigPath = path.join(ets, 'dynamic', 'build-tools', 'ets-loader', 'tsconfig.json');
    fs.mkdirSync(path.dirname(tsconfigPath), { recursive: true });
    fs.writeFileSync(tsconfigPath, '{}', 'utf8');
    writeSdkApiLayout(ets);

    expect(await run(['gen', 'entry', '--target', 'default'], context())).toBe(0);

    const productCache = path.join(projectRoot, 'build', '.declgen', 'default');
    const savedPlan = JSON.parse(fs.readFileSync(path.join(productCache, 'generation-plan.json'), 'utf8'));
    expect(savedPlan.product).toBe('default');
    expect(savedPlan.targets).toEqual(['default']);
    expect(savedPlan.projectMetadata.modules.byPackageName['com.example.entry'].name).toBe('entry');
    expect(savedPlan.projectMetadata.sources['com.example.entry']).toHaveLength(1);
    expect(savedPlan.sdk.layout.apis).toEqual({
      dynamic: ['api', 'kits', 'arkts'].map((prefix) => path.join(ets, 'dynamic', prefix)),
      static: ['api', 'kits', 'arkts'].map((prefix) => path.join(ets, 'static', prefix)),
    });
    expect(savedPlan.sdk.layout.interopApis).toEqual({
      dynamic: ['api', 'kits', 'arkts'].map((prefix) => path.join(ets, 'dynamic', 'build-tools', 'interop', prefix)),
      static: ['api', 'kits', 'arkts'].map((prefix) =>
        path.join(ets, 'static', 'build-tools', 'interop', 'declaration', prefix),
      ),
    });
    expect(fs.existsSync(path.join(productCache, 'default', 'arktsconfig.json'))).toBe(true);
    expect(fs.existsSync(path.join(productCache, 'default', 'tsconfig.json'))).toBe(true);
  });

  test('gen merges HMOS api and interop api paths into the saved HarmonyOS plan', async () => {
    writeJson(path.join(projectRoot, 'build-profile.json5'), {
      app: {
        products: [{ name: 'default', runtimeOS: 'HarmonyOS', compatibleSdkVersion: '6.0.2(22)', arkTSVersion: '1.2' }],
      },
      modules: [{ name: 'entry', srcPath: './entry' }],
    });
    const ohos = path.join(sdkDir, 'default', 'openharmony', 'ets');
    const hms = path.join(sdkDir, 'default', 'hms', 'ets');
    writeSdkApiLayout(ohos);
    writeHmsApiLayout(hms);
    writeJson(path.join(ohos, 'oh-uni-package.json'), { path: 'ets', version: '26.1.0.23' });
    writeJson(path.join(hms, 'uni-package.json'), { path: 'ets', version: '26.0.0.25' });
    const tsconfigPath = path.join(ohos, 'dynamic', 'build-tools', 'ets-loader', 'tsconfig.json');
    fs.mkdirSync(path.dirname(tsconfigPath), { recursive: true });
    fs.writeFileSync(tsconfigPath, '{}', 'utf8');
    process.env.DEVECO_SDK_HOME = sdkDir;

    expect(await run(['gen', 'entry', '--target', 'default'], context())).toBe(0);

    const planPath = path.join(projectRoot, 'build', '.declgen', 'default', 'generation-plan.json');
    const savedPlan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    expect(savedPlan.sdk.layout.roots).toEqual({
      static: { ohos: path.join(ohos, 'static'), hms: path.join(hms, 'static') },
      dynamic: { ohos: path.join(ohos, 'dynamic'), hms: path.join(hms, 'dynamic') },
    });
    expect(savedPlan.sdk.layout).not.toHaveProperty('ets');
    expect(savedPlan.sdk.layout.apis).toEqual({
      dynamic: [
        ...['api', 'kits', 'arkts'].map((prefix) => path.join(ohos, 'dynamic', prefix)),
        ...['api', 'kits'].map((prefix) => path.join(hms, 'dynamic', prefix)),
      ],
      static: [
        ...['api', 'kits', 'arkts'].map((prefix) => path.join(ohos, 'static', prefix)),
        ...['api', 'kits'].map((prefix) => path.join(hms, 'static', prefix)),
      ],
    });
    expect(savedPlan.sdk.layout.interopApis).toEqual({
      dynamic: [
        ...['api', 'kits', 'arkts'].map((prefix) => path.join(ohos, 'dynamic', 'build-tools', 'interop', prefix)),
        ...['api', 'kits'].map((prefix) => path.join(hms, 'dynamic', 'build-tools', 'interop', prefix)),
      ],
      static: ['api', 'kits', 'arkts'].map((prefix) =>
        path.join(ohos, 'static', 'build-tools', 'interop', 'declaration', prefix),
      ),
    });

    // HMOS SDKs that do ship static interop api/kits/arkts directories must
    // contribute them after the OpenHarmony paths.
    const hmsStaticInteropPaths = ['api', 'kits', 'arkts'].map((prefix) =>
      path.join(hms, 'static', 'build-tools', 'interop', 'declaration', prefix),
    );
    for (const interopPath of hmsStaticInteropPaths) {
      fs.mkdirSync(interopPath, { recursive: true });
    }
    expect(await run(['gen', 'entry', '--target', 'default'], context())).toBe(0);
    const planWithHmsStaticInterop = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    expect(planWithHmsStaticInterop.sdk.layout.interopApis.static).toEqual([
      ...['api', 'kits', 'arkts'].map((prefix) =>
        path.join(ohos, 'static', 'build-tools', 'interop', 'declaration', prefix),
      ),
      ...hmsStaticInteropPaths,
    ]);
  });

  test('dry-run does not save a generation plan', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(fs.existsSync(path.join(projectRoot, 'build', '.declgen', 'default', 'generation-plan.json'))).toBe(false);
  });

  test('a missing entry module and old scopes fail as usage errors', async () => {
    expect(await run(['gen'], context())).toBe(2);
    expect(await run(['gen', 'file', 'src/a.ets'], context())).toBe(2);
  });

  test('project validation runs before generation execution', async () => {
    expect(await run(['gen', 'entry'], outside())).toBe(3);
    expect(stderr()).toContain('is not an ArkTS project root');
  });

  // -- add ------------------------------------------------------------------

  test('add writes own files once and repeated files are idempotent', async () => {
    const first = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'First.ats');
    const second = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Second.ts');
    fs.writeFileSync(first, '');
    fs.writeFileSync(second, '');
    const args = ['add', '--file', first, '--file', second, '--file', first];

    expect(await run(args, context())).toBe(0);
    expect(await run(args, context())).toBe(0);

    const config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), 'utf8'));
    expect(config).toEqual({
      interopEntries: {
        static: ['src/main/ets/First.ats'],
        dynamic: ['src/main/ets/Second.ts'],
      },
    });
  });

  test('gen reads the static and dynamic ets files written by add for a dependency', async () => {
    const dir = path.dirname(installProjectLibrary());
    const sta = path.join(dir, 'Static.ets');
    const dyn = path.join(dir, 'Dynamic.ets');
    fs.writeFileSync(sta, "'use static'\n");
    fs.writeFileSync(dyn, '');
    const args = ['add', '--entry-module', 'entry', '--file', sta, '--file', dyn];
    expect(await run(args, context())).toBe(0);
    expect(await run(args, context())).toBe(0);
    const config = JSON5.parse(fs.readFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), 'utf8'));
    expect(config.interopEntries.dependency.source['com.example.library']).toEqual({
      static: ['src/main/ets/Static.ets'],
      dynamic: ['src/main/ets/Dynamic.ets'],
    });
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain(`entry:     ${sta}`);
    expect(stdout()).toContain(`entry:     ${dyn}`);
  });

  test('add does not duplicate a file under a conflicting language', async () => {
    const config = path.join(projectRoot, 'entry', 'interop-config.json5');
    const original = `{interopEntries: {static: ['src/main/ets/Index.ets']}}`;
    fs.writeFileSync(config, original);
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    expect(await run(['add', '--file', input], context())).toBe(3);
    expect(fs.readFileSync(config, 'utf8')).toBe(original);
  });

  test('add keeps same-named files from different subdirectories of one module distinct', async () => {
    const page = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'pages', 'Index.ets');
    const utility = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'common', 'utils', 'Index.ets');
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.mkdirSync(path.dirname(utility), { recursive: true });
    fs.writeFileSync(page, '');
    fs.writeFileSync(utility, '');

    expect(await run(['add', '--file', page, '--file', utility], context())).toBe(0);

    const config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), 'utf8'));
    expect(config).toEqual({
      interopEntries: {
        dynamic: ['src/main/ets/pages/Index.ets', 'src/main/ets/common/utils/Index.ets'],
      },
    });
  });

  test('add requires --file and supports --project-dir and --dry-run', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    expect(await run(['add'], context())).toBe(2);
    expect(await run(['add', '--help'], context())).toBe(0);
    expect(stdout()).toContain('interop-decl add --file <path>');
    expect(stdout()).toContain('--entry-module <name>');
    expect(stdout()).toContain('always generates from the input files');
    expect(stdout()).toContain('does not select generation entries');
    expect(await run(['add', '--file', input, '--project-dir', projectRoot, '--dry-run'], outside())).toBe(0);
    expect(fs.existsSync(path.join(projectRoot, 'entry', 'interop-config.json5'))).toBe(false);
  });

  test.each([
    ['--product', 'beta', "unknown product 'beta'", 'available products: default, release'],
    ['--target', 'tablet', "unknown target 'tablet'", 'available targets: phone, default, ohosTest'],
  ])('add validates %s before updating configuration', async (option, value, message, hint) => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');

    expect(await run(['add', '--file', input, option, value], context())).toBe(3);
    expect(stderr()).toContain(message);
    expect(stderr()).toContain(hint);
    expect(fs.existsSync(configPath)).toBe(false);
  });

  test('add defaults to each file owner and supports multi-module dry-run', async () => {
    const entryInput = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const libraryInput = installProjectLibrary();
    const entryConfig = path.join(projectRoot, 'entry', 'interop-config.json5');
    const libraryConfig = path.join(projectRoot, 'library', 'interop-config.json5');
    const args = ['add', '--file', entryInput, '--file', libraryInput];

    expect(await run([...args, '--dry-run'], context())).toBe(0);
    expect(fs.existsSync(entryConfig)).toBe(false);
    expect(fs.existsSync(libraryConfig)).toBe(false);

    expect(await run(args, context())).toBe(0);
    expect(JSON.parse(fs.readFileSync(entryConfig, 'utf8'))).toEqual({
      interopEntries: { dynamic: ['src/main/ets/Index.ets'] },
    });
    expect(JSON.parse(fs.readFileSync(libraryConfig, 'utf8'))).toEqual({
      interopEntries: { static: ['src/main/ets/Index.ats'] },
    });
  });

  test('add --entry-module puts own and dependency files in the selected configuration', async () => {
    const entryInput = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const libraryInput = installProjectLibrary();
    const entryConfig = path.join(projectRoot, 'entry', 'interop-config.json5');

    expect(
      await run(
        ['add', '--file', entryInput, '--file', libraryInput, '--entry-module', 'com.example.entry'],
        context(),
      ),
    ).toBe(0);

    expect(JSON.parse(fs.readFileSync(entryConfig, 'utf8'))).toEqual({
      interopEntries: {
        dynamic: ['src/main/ets/Index.ets'],
        dependency: { source: { 'com.example.library': { static: ['src/main/ets/Index.ats'] } } },
      },
    });
    expect(fs.existsSync(path.join(projectRoot, 'library', 'interop-config.json5'))).toBe(false);
  });

  test('add without --entry-module updates an external file owner instead of its consumer', async () => {
    installExternalPackage();
    const input = path.join(projectRoot, 'oh_modules', 'lib.ext', 'Index.ats');
    fs.writeFileSync(input, '');

    expect(await run(['add', '--file', input], context())).toBe(0);

    const config = JSON.parse(
      fs.readFileSync(path.join(projectRoot, 'oh_modules', 'lib.ext', 'interop-config.json5'), 'utf8'),
    );
    expect(config).toEqual({ interopEntries: { static: ['Index.ats'] } });
    expect(fs.existsSync(path.join(projectRoot, 'entry', 'interop-config.json5'))).toBe(false);
  });

  test('add validates every affected configuration before writing any of them', async () => {
    const entryInput = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const libraryInput = installProjectLibrary();
    const entryConfig = path.join(projectRoot, 'entry', 'interop-config.json5');
    fs.writeFileSync(path.join(projectRoot, 'library', 'interop-config.json5'), '{ invalid');

    expect(await run(['add', '--file', entryInput, '--file', libraryInput], context())).toBe(3);
    expect(fs.existsSync(entryConfig)).toBe(false);
  });

  test('add rejects a missing or unknown --entry-module value without writing', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');

    expect(await run(['add', '--file', input, '--entry-module'], context())).toBe(2);
    expect(await run(['add', '--file', input, '--entry-module', 'missing'], context())).toBe(3);
    expect(stderr()).toContain("unknown module 'missing'");
    expect(fs.existsSync(configPath)).toBe(false);
  });

  test('add --entry-module rejects files outside the selected dependency scope', async () => {
    const input = installProjectLibrary(false);
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');

    expect(await run(['add', '--file', input, '--entry-module', 'entry'], context())).toBe(3);
    expect(stderr()).toContain("package 'com.example.library' is not in entry module 'entry' dependency scope");
    expect(fs.existsSync(configPath)).toBe(false);
  });

  test('add writes dependency files under their package names with an explicit entry', async () => {
    installExternalPackage();
    const input = path.join(projectRoot, 'oh_modules', 'lib.ext', 'Index.ats');
    fs.writeFileSync(input, '');

    expect(await run(['add', '--file', input, '--entry-module', 'entry'], context())).toBe(0);

    const config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), 'utf8'));
    expect(config.interopEntries.dependency).toEqual({ source: { 'lib.ext': { static: ['Index.ats'] } } });
  });

  test('add preserves existing module entries and whole-package selections', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    writeJson(path.join(projectRoot, 'entry', 'interop-config.json5'), {
      interopEntries: { static: ['src/main/ets/Existing.ats'] },
    });
    expect(await run(['add', '--file', input], context())).toBe(0);
    let config = JSON.parse(fs.readFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), 'utf8'));
    expect(config.interopEntries).toEqual({
      static: ['src/main/ets/Existing.ats'],
      dynamic: ['src/main/ets/Index.ets'],
    });

    const libraryInput = installProjectLibrary();
    const wholePackage = `{
  // whole-package formatting stays
  interopEntries: { dependency: { package: ['com.example.library'] }, },
}`;
    fs.writeFileSync(path.join(projectRoot, 'entry', 'interop-config.json5'), wholePackage, 'utf8');
    expect(await run(['add', '--file', libraryInput, '--entry-module', 'entry'], context())).toBe(0);
    const wholePackagePath = path.join(projectRoot, 'entry', 'interop-config.json5');
    expect(fs.readFileSync(wholePackagePath, 'utf8')).toBe(wholePackage);
    config = JSON5.parse(fs.readFileSync(wholePackagePath, 'utf8'));
    expect(config.interopEntries.dependency.package).toEqual(['com.example.library']);
  });

  test('add preserves existing JSON5 formatting, dry-run and repeated writes', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');
    const original = `{
  // retain this comment
  version: '1.0.0',
  interopEntries: {
    dynamic: ['src/main/ets/Existing.ts',], // source stays
  },
}`;
    const expected = `{
  // retain this comment
  version: '1.0.0',
  interopEntries: {
    dynamic: ['src/main/ets/Existing.ts', "src/main/ets/Index.ets",], // source stays
  },
}`;
    fs.writeFileSync(configPath, original, 'utf8');

    expect(await run(['add', '--file', input, '--dry-run'], context())).toBe(0);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(original);
    expect(await run(['add', '--file', input], context())).toBe(0);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(expected);
    expect(await run(['add', '--file', input], context())).toBe(0);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(expected);
  });

  test('add accepts a configuration without version and preserves additional user fields', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');
    fs.writeFileSync(
      configPath,
      `{
  // user extension stays
  customOption: true,
  interopEntries: {
    customEntryOption: 'keep',
  },
}`,
      'utf8',
    );

    expect(await run(['add', '--file', input], context())).toBe(0);

    const config = JSON5.parse(fs.readFileSync(configPath, 'utf8'));
    expect(config).toEqual({
      customOption: true,
      interopEntries: {
        customEntryOption: 'keep',
        dynamic: ['src/main/ets/Index.ets'],
      },
    });
  });

  test('add preserves dependency selection formatting', async () => {
    installExternalPackage();
    const input = path.join(projectRoot, 'oh_modules', 'lib.ext', 'Index.ats');
    fs.writeFileSync(input, '');
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');
    fs.writeFileSync(
      configPath,
      `{
  version: '1.0.0',
  interopEntries: {
    dependency: {
      source: { 'lib.ext': { static: [
        'Existing.ats', // existing dependency entry
      ] } },
    },
  },
}`,
      'utf8',
    );

    expect(await run(['add', '--file', input, '--entry-module', 'entry'], context())).toBe(0);

    expect(fs.readFileSync(configPath, 'utf8')).toBe(`{
  version: '1.0.0',
  interopEntries: {
    dependency: {
      source: { 'lib.ext': { static: [
        'Existing.ats', // existing dependency entry
        "Index.ats",
      ] } },
    },
  },
}`);
  });

  test('add rejects an invalid input without changing configuration', async () => {
    const configPath = path.join(projectRoot, 'entry', 'interop-config.json5');
    expect(await run(['add', '--file', 'missing.ats'], context())).toBe(3);
    expect(fs.existsSync(configPath)).toBe(false);
  });

  test('add --generate uses the generation flow after writing configuration', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    expect(await run(['add', '--file', input, '--generate', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('gen (dry-run)');
    expect(fs.existsSync(path.join(projectRoot, 'entry', 'interop-config.json5'))).toBe(false);
    expect(fs.existsSync(path.join(projectRoot, 'build', '.declgen', 'default'))).toBe(false);

    const tsconfigPath = path.join(sdkDir, '5.0.2', 'ets', 'dynamic', 'build-tools', 'ets-loader', 'tsconfig.json');
    fs.mkdirSync(path.dirname(tsconfigPath), { recursive: true });
    fs.writeFileSync(tsconfigPath, '{}', 'utf8');
    expect(await run(['add', '--file', input, '--generate', '--target', 'default'], context())).toBe(0);
    expect(fs.existsSync(path.join(projectRoot, 'entry', 'interop-config.json5'))).toBe(true);
    const planPath = path.join(projectRoot, 'build', '.declgen', 'default', 'generation-plan.json');
    const savedPlan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    expect(savedPlan.entryFiles).toEqual([input]);
    expect(fs.existsSync(path.join(projectRoot, 'build', '.declgen', 'default', 'default', 'arktsconfig.json'))).toBe(
      true,
    );
  });

  test('add --generate uses input files even when --entry-module selects the configuration', async () => {
    const input = installProjectLibrary();

    expect(await run(['add', '--file', input, '--entry-module', 'library', '--generate', '--dry-run'], context())).toBe(
      0,
    );
    expect(stdout()).toContain('module:    library');
    expect(stdout()).toContain(`entry:     ${input}`);
    expect(stdout()).not.toContain('entry:     library');
    expect(fs.existsSync(path.join(projectRoot, 'library', 'interop-config.json5'))).toBe(false);
  });

  test('add --generate prints every input file without inferring an entry module', async () => {
    const entryInput = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const libraryInput = installProjectLibrary();
    writeJson(path.join(projectRoot, 'entry', 'src', 'main', 'module.json5'), {
      module: { name: 'entry', type: 'har' },
    });

    expect(await run(['add', '--file', entryInput, '--file', libraryInput, '--generate', '--dry-run'], context())).toBe(
      0,
    );
    expect(stdout()).toContain(`entry:     ${entryInput}`);
    expect(stdout()).toContain(`entry:     ${libraryInput}`);
    expect(fs.existsSync(path.join(projectRoot, 'entry', 'interop-config.json5'))).toBe(false);
    expect(fs.existsSync(path.join(projectRoot, 'library', 'interop-config.json5'))).toBe(false);
  });

  // -- clean cache -----------------------------------------------------------

  test('clean cache --dry-run prints the plan without removing anything', async () => {
    const cache = path.join(projectRoot, 'build', '.declgen');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'state.json'), '{}');

    expect(await run(['clean', 'cache', '--dry-run'], context())).toBe(0);
    expect(stdout()).toContain('clean cache (dry-run)');
    expect(stdout()).toContain('project:');
    expect(stdout()).toContain('would remove');
    expect(stdout()).toContain(`cache:     ${cache}`);
    expect(fs.existsSync(path.join(cache, 'state.json'))).toBe(true);
  });

  test('clean cache removes only build/.declgen and is idempotent', async () => {
    const cache = path.join(projectRoot, 'build', '.declgen');
    const sibling = path.join(projectRoot, 'build', 'other.json');
    fs.mkdirSync(path.join(cache, 'default', 'default'), { recursive: true });
    fs.writeFileSync(path.join(cache, 'default', 'default', 'tsconfig.json'), '{}');
    fs.writeFileSync(sibling, '{}');

    expect(await run(['clean', 'cache'], context())).toBe(0);
    expect(fs.existsSync(cache)).toBe(false);
    expect(fs.existsSync(sibling)).toBe(true);
    expect(stdout()).toContain('status:    removed');
    expect(stderr()).not.toContain('cache removal is not implemented');

    expect(await run(['clean', 'cache'], context())).toBe(0);
    expect(fs.existsSync(cache)).toBe(false);
  });

  test('generation and cache cleanup refuse to overwrite an active run', async () => {
    const cache = path.join(projectRoot, 'build', '.declgen');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(`${cache}.lock`, `${process.pid}\n`);
    expect(await run(['gen', 'entry'], context())).toBe(3);
    expect(fs.existsSync(path.join(cache, 'default', 'generation-plan.json'))).toBe(false);
    expect(await run(['clean', 'cache'], context())).toBe(3);
    expect(fs.existsSync(cache)).toBe(true);
    expect(fs.readFileSync(`${cache}.lock`, 'utf8')).toBe(`${process.pid}\n`);
  });

  test('clean cache validates the project root before removal', async () => {
    expect(await run(['clean', 'cache'], outside())).toBe(3);
    expect(stderr()).toContain('is not an ArkTS project root');
  });

  test('clean cache accepts --project-dir pointing at a project root', async () => {
    expect(await run(['clean', 'cache', '--project-dir', projectRoot, '--dry-run'], outside())).toBe(0);
    expect(stdout()).toContain(`cache:     ${path.join(projectRoot, 'build', '.declgen')}`);
  });

  test('clean cache rejects a --project-dir that is not a project root', async () => {
    expect(await run(['clean', 'cache', '--project-dir', nonRootDir, '--dry-run'], context())).toBe(3);
    expect(stderr()).toContain('is not an ArkTS project root');
  });

  // -- run log ----------------------------------------------------------------

  test('a command action writes a debug-level run log under the cache', async () => {
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(0);
    const logs = path.join(projectRoot, 'build', '.declgen', '.logs');
    const names = fs.readdirSync(logs).filter((name) => name.startsWith('interop-decl-'));
    expect(names).toHaveLength(1);
    const content = fs.readFileSync(path.join(logs, names[0]), 'utf-8');
    // Debug lines the console filters out: the selection's product narrowing.
    expect(content).toContain("Effective product 'default'");
    expect(content).toContain('run exits with code 0');
  });

  test('add --generate initializes the run log once for the combined action', async () => {
    const startRunLogSpy = jest.spyOn(runLog, 'startRunLog');
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');

    expect(await run(['add', '--file', input, '--generate', '--dry-run'], context())).toBe(0);
    expect(startRunLogSpy).toHaveBeenCalledTimes(1);
  });

  test('usage errors and --help never write a run log', async () => {
    expect(await run(['gen', 'entry', '--product'], context())).toBe(2);
    expect(await run(['--help'], context())).toBe(0);
    expect(fs.existsSync(path.join(projectRoot, 'build', '.declgen', '.logs'))).toBe(false);
  });

  test('clean cache also logs its run', async () => {
    expect(await run(['clean', 'cache', '--dry-run'], context())).toBe(0);
    expect(fs.readdirSync(path.join(projectRoot, 'build', '.declgen', '.logs'))).toHaveLength(1);
  });

  test('a failing run keeps its log, with the failure in it', async () => {
    // The log starts before the model load, so a run that fails there still
    // leaves a file — and the summary names the code it failed with.
    fs.rmSync(path.join(projectRoot, 'AppScope'), { recursive: true, force: true });
    expect(await run(['gen', 'entry', '--dry-run'], context())).toBe(3);
    const logs = path.join(projectRoot, 'build', '.declgen', '.logs');
    const names = fs.readdirSync(logs).filter((name) => name.startsWith('interop-decl-'));
    expect(names).toHaveLength(1);
    expect(fs.readFileSync(path.join(logs, names[0]), 'utf-8')).toContain('run exits with code 3');
  });
});

/** JSON is valid JSON5; the fixture writer keeps the manifest payloads terse. */
function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
}

function writeSdkApiLayout(ets: string): void {
  for (const language of ['dynamic', 'static']) {
    for (const prefix of ['api', 'kits', 'arkts', 'build-tools']) {
      fs.mkdirSync(path.join(ets, language, prefix), { recursive: true });
    }
    const tool = language === 'static' ? 'ets2panda' : 'ets-loader';
    fs.mkdirSync(path.join(ets, language, 'build-tools', tool), { recursive: true });
    const interopRoot = path.join(ets, language, 'build-tools', 'interop');
    const apiRoot = language === 'static' ? path.join(interopRoot, 'declaration') : interopRoot;
    for (const prefix of ['api', 'kits', 'arkts']) {
      fs.mkdirSync(path.join(apiRoot, prefix), { recursive: true });
    }
  }
}

function writeHmsApiLayout(ets: string): void {
  for (const language of ['dynamic', 'static']) {
    for (const prefix of ['api', 'kits']) {
      fs.mkdirSync(path.join(ets, language, prefix), { recursive: true });
    }
    const tool = language === 'static' ? 'ets2panda' : 'ets-loader';
    fs.mkdirSync(path.join(ets, language, 'build-tools', tool), { recursive: true });
    const interopRoot = path.join(ets, language, 'build-tools', 'interop');
    if (language === 'dynamic') {
      for (const prefix of ['api', 'kits']) {
        fs.mkdirSync(path.join(interopRoot, prefix), { recursive: true });
      }
    } else {
      const declarationRoot = path.join(interopRoot, 'declaration');
      fs.mkdirSync(declarationRoot, { recursive: true });
      fs.writeFileSync(path.join(declarationRoot, 'static.Record.d.ts'), '', 'utf8');
    }
  }
}

/**
 * One fake SDK component under `<sdkDir>/<apiVersion>/ets`: the definition
 * file the component parser accepts (path, displayName, a four-part
 * version, the apiVersion) plus the arkts-sta directories
 * (static/, dynamic/) selectSdk requires.
 */
function writeSdkComponent(sdkDir: string, apiVersion: string): void {
  const ets = path.join(sdkDir, apiVersion, 'ets');
  fs.mkdirSync(path.join(ets, 'static', 'api'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'static', 'build-tools', 'ets2panda'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'dynamic', 'api'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'dynamic', 'build-tools', 'ets-loader'), { recursive: true });
  writeJson(path.join(ets, 'oh-uni-package.json'), {
    path: 'ets',
    displayName: 'ArkTS',
    version: '5.0.5.100',
    apiVersion,
  });
}
