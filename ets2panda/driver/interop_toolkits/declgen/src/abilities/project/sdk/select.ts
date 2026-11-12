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

import * as path from 'node:path';
import * as fs from 'node:fs';
import { HmosLoader } from './hmosLoader';
import { Property } from './property';
import { discoverHmosComponents, discoverOhosComponents, type SdkComponent } from './component';
import type { ApiMeta, SdkLayout, EtsPaths } from './types';
import { OhosLoader } from './ohosLoader';
import { ModelFindingsError } from '../discovery/errors';
import { logger } from '../../../logger';

const log = logger('cli');

enum ComponentPaths {
  ETS = 'ets',
  ATS = 'ats',
  JS = 'js',
  NATIVE = 'native',
  TOOLCHAINS = 'toolchains',
  PREVIEWER = 'previewer',
}

function getComponentDir(componentMap: Map<string, SdkComponent>, name: string): string | undefined {
  return componentMap.get(name)?.location;
}

/**
 * Select sdk and get paths. Without a declared compile version, the product's
 * SDK selection chooses an installed version or the fixed default directory.
 */
async function selectEts(
  projectRoot: string,
  runtimeOS: string,
  compileSdkVersion: ApiMeta | undefined,
): Promise<SelectedSdkPaths> {
  const isHarmonyOS = runtimeOS === 'HarmonyOS';

  const property = new Property(projectRoot);
  const sdkdir = isHarmonyOS ? property.getHwSdkDir() : property.getSdkDir();

  if (isHarmonyOS) {
    const loader = HmosLoader.getInstance(sdkdir);
    const hmosComponents = await loader.getHmosSdkComponents([ComponentPaths.ETS]);
    const hmsComponents = await loader.getHmsSdkComponents([ComponentPaths.ETS]);
    const ats = discoverHmosComponents(sdkdir, 'openharmony', [ComponentPaths.ATS]).found;
    const hmsAts = discoverHmosComponents(sdkdir, 'hms', [ComponentPaths.ATS]).found;

    return {
      ohos: getComponentDir(hmosComponents, ComponentPaths.ETS),
      hms: getComponentDir(hmsComponents, ComponentPaths.ETS),
      ohosAts: getComponentDir(ats, ComponentPaths.ATS),
      hmsAts: getComponentDir(hmsAts, ComponentPaths.ATS),
    };
  }

  const version = compileSdkVersion?.fullVersion ?? newestOhosSdkDir(sdkdir);
  const loader = OhosLoader.getInstance(sdkdir);
  const ohosComponents = await loader.getOhosSdkComponents(version, [ComponentPaths.ETS]);
  const ats = discoverOhosComponents(sdkdir, version, [ComponentPaths.ATS]).found;
  return {
    ohos: getComponentDir(ohosComponents, ComponentPaths.ETS),
    ohosAts: getComponentDir(ats, ComponentPaths.ATS),
  };
}

/**
 * The newest versioned directory name under the OpenHarmony SDK root:
 * directory names that parse as an SDK version (bare API number or M.S.F),
 * ordered by the parsed (major, minor, patch) triple.
 */
function newestOhosSdkDir(sdkDir: string): string {
  let newest: { name: string; major: number; minor: number; patch: number } | undefined;
  try {
    for (const entry of fs.readdirSync(sdkDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const parsed = parseVersionTriple(entry.name);
      if (parsed !== undefined && (newest === undefined || compareTriples(parsed, newest) > 0)) {
        newest = parsed;
      }
    }
  } catch {
    // Unreadable root falls through to the finding below.
  }
  if (newest === undefined) {
    throw new ModelFindingsError([
      {
        message:
          `The product declares no SDK version and no versioned SDK is installed under '${sdkDir}': ` +
          'set products[].compileSdkVersion in build-profile.json5 or install an SDK.',
      },
    ]);
  }
  log.debug(`No compileSdkVersion declared: falling back to the newest SDK under '${sdkDir}': '${newest.name}'`);
  return newest.name;
}

/** An SDK version directory name as a comparable (major, minor, patch) triple. */
function parseVersionTriple(name: string): { name: string; major: number; minor: number; patch: number } | undefined {
  const dotted = name.split('.');
  if (dotted.length === 1) {
    return /^[1-9]\d{0,2}$/.test(name) ? { name, major: Number(name), minor: 0, patch: 0 } : undefined;
  }
  if (dotted.length !== 3 || dotted.some((part) => !/^\d+$/.test(part))) {
    return undefined;
  }
  return { name, major: Number(dotted[0]), minor: Number(dotted[1]), patch: Number(dotted[2]) };
}

function compareTriples(
  left: { major: number; minor: number; patch: number },
  right: { major: number; minor: number; patch: number },
): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

const DYNAMIC_ETS = 'dynamic';
const STATIC_ETS = 'static';
const API_PREFIXES = ['api', 'kits', 'arkts'] as const;
const BUILD_TOOLS = 'build-tools';
const INTEROP = 'interop';
const DECLARATION = 'declaration';

type SdkSide = 'ohos' | 'hms';
type LanguageRole = 'static' | 'dynamic';
interface SelectedSdkPaths extends EtsPaths {
  ohosAts?: string;
  hmsAts?: string;
}

export async function selectSdk(
  projectRoot: string,
  runtimeOS: string,
  compileSdkVersion: ApiMeta | undefined,
): Promise<SdkLayout> {
  const etsPaths = await selectEts(projectRoot, runtimeOS, compileSdkVersion);
  log.debug(`Selected ETS paths: ${JSON.stringify(etsPaths)}`);

  if (!isDirectory(etsPaths.ohos)) {
    throw new ModelFindingsError([
      {
        message: `The selected ets component path does not exist on disk: '${etsPaths.ohos ?? 'none'}'.`,
      },
    ]);
  }

  const roots: SdkLayout['roots'] = { static: {}, dynamic: {} };
  for (const side of ['ohos', 'hms'] as const) {
    const ets = etsPaths[side];
    if (ets === undefined || ets === '') {
      continue;
    }
    const ats = side === 'ohos' ? etsPaths.ohosAts : etsPaths.hmsAts;
    const dynamic = selectLanguageRoot(side, 'dynamic', ets, path.resolve(ets, DYNAMIC_ETS));
    const staticRoot = selectLanguageRoot(side, 'static', ats, path.resolve(ets, STATIC_ETS));
    if (side === 'ohos') {
      validateOhosBuildTools(dynamic, staticRoot);
    }
    if (dynamic !== undefined) {
      roots.dynamic[side] = dynamic;
    }
    if (staticRoot !== undefined) {
      roots.static[side] = staticRoot;
    }
  }

  if (roots.dynamic.ohos === undefined || roots.static.ohos === undefined) {
    throw new ModelFindingsError([
      {
        message:
          `Arkts-sta feature seems not available in the selected sdk: '${etsPaths.ohos}'. ` +
          'Expected either ets plus ats components, or ets/dynamic plus ets/static.',
      },
    ]);
  }

  const dynamicRoots = sideRoots(roots.dynamic);
  const staticRoots = sideRoots(roots.static);
  return {
    roots,
    apis: {
      dynamic: dynamicRoots.flatMap(getApiPaths),
      static: staticRoots.flatMap(getApiPaths),
    },
    interopApis: {
      dynamic: dynamicRoots.flatMap((root) => getInteropApiPaths(root, false)),
      static: staticRoots.flatMap((root) => getInteropApiPaths(root, true)),
    },
    buildTools: {
      static: path.resolve(roots.static.ohos, BUILD_TOOLS),
      dynamic: path.resolve(roots.dynamic.ohos, BUILD_TOOLS),
    },
    plugins: {
      static: existingPluginPaths({
        'ArkUI-Interop': path.resolve(roots.static.ohos, BUILD_TOOLS, 'ui-plugins/lib/interop-plugins/index.js'),
      }),
      dynamic: existingPluginPaths({
        'ArkUI-Interop': path.resolve(roots.dynamic.ohos, BUILD_TOOLS, 'ets-loader/lib/process_interop_ui.js'),
      }),
    },
  };
}

function existingPluginPaths(candidates: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(candidates).filter(([, scriptPath]) => fs.statSync(scriptPath, { throwIfNoEntry: false })?.isFile()),
  );
}

function selectLanguageRoot(
  side: SdkSide,
  role: LanguageRole,
  newRoot: string | undefined,
  legacyRoot: string,
): string | undefined {
  const newValid = newRoot !== undefined && isValidLanguageRoot(newRoot, role);
  const legacyValid = isValidLanguageRoot(legacyRoot, role);
  if (newValid) {
    if (legacyValid) {
      log.warn(`Both new and legacy ${role} SDK layouts exist for ${side}; using '${newRoot}'.`);
    }
    return newRoot;
  }
  if (legacyValid) {
    return legacyRoot;
  }
  if (side === 'ohos') {
    throw new ModelFindingsError([
      {
        message: `Arkts-sta feature seems not available in the selected sdk: '${legacyRoot}'.`,
      },
    ]);
  }
  return API_PREFIXES.some((prefix) => isDirectory(path.resolve(legacyRoot, prefix))) ? legacyRoot : undefined;
}

function validateOhosBuildTools(dynamicRoot: string | undefined, staticRoot: string | undefined): void {
  for (const [role, root, tool] of [
    ['dynamic', dynamicRoot, 'ets-loader'],
    ['static', staticRoot, 'ets2panda'],
  ] as const) {
    if (root !== undefined && !isDirectory(path.resolve(root, BUILD_TOOLS, tool))) {
      throw new ModelFindingsError([
        { message: `The selected ohos ${role} SDK build-tools are incomplete: '${root}/${BUILD_TOOLS}/${tool}'.` },
      ]);
    }
  }
}

function isValidLanguageRoot(root: string, role: LanguageRole): boolean {
  if (!isDirectory(root) || !isDirectory(path.resolve(root, BUILD_TOOLS))) {
    return false;
  }
  const requiredTool =
    role === 'static' ? path.resolve(root, BUILD_TOOLS, 'ets2panda') : path.resolve(root, BUILD_TOOLS, 'ets-loader');
  return isDirectory(requiredTool) && API_PREFIXES.some((prefix) => isDirectory(path.resolve(root, prefix)));
}

function isDirectory(filePath: string | undefined): filePath is string {
  return (
    filePath !== undefined &&
    filePath !== '' &&
    fs.statSync(filePath, { throwIfNoEntry: false })?.isDirectory() === true
  );
}

function sideRoots(roots: EtsPaths): string[] {
  return [roots.ohos, roots.hms].filter((root): root is string => root !== undefined && root !== '');
}

function getInteropApiPaths(root: string, isStatic: boolean): string[] {
  const interopRoot = path.resolve(root, BUILD_TOOLS, INTEROP);
  const apiRoot = isStatic ? path.resolve(interopRoot, DECLARATION) : interopRoot;
  return getExistingSubdirectories(apiRoot);
}

function getApiPaths(root: string): string[] {
  return getExistingSubdirectories(root);
}

function getExistingSubdirectories(root: string): string[] {
  return API_PREFIXES.map((prefix) => path.resolve(root, prefix)).filter(isDirectory);
}
