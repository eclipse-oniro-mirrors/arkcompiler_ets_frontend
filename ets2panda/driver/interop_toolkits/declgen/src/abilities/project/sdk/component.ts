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
 * The sdkmanager-free component model: everything the SDK selection needs
 * from an installed SDK component, distilled from the definition files the
 * toolchains lay out (oh-uni-package.json for the OpenHarmony SDK,
 * uni-package.json per component under each hwsdk side's default directory).
 * The official packages are deliberately not imported: their version mapping
 * tables ship frozen (e.g. hos-sdkmanager knows nothing past 26.0.0), which
 * would cap this tool at the last table refresh; here the version comes from
 * the component's own definition file, so a freshly installed SDK works the
 * day it lands.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { ModelFindingsError, errorMessage } from '../discovery/errors';
import { logger } from '../../../logger';

const log = logger('cli');

/** One installed SDK component, as the SDK selection consumes it. */
export interface SdkComponent {
  /** The component's identity: 'ets', 'js', 'toolchains', ... (the definition file's `path`). */
  readonly name: string;
  /** The component's installation directory (the definition file's directory). */
  readonly location: string;
  /** The component's own version string, verbatim from its definition file. */
  readonly version: string;
  /** The definition file this component was parsed from. */
  readonly definitionFile: string;
}

/** The OpenHarmony component definition file (flat JSON). */
export const OHOS_UNI_PACKAGE = 'oh-uni-package.json';

/** The hwsdk component definition file, per component directory (flat like the oh-uni-package). */
export const HMS_UNI_PACKAGE = 'uni-package.json';

/**
 * Reads and parses a JSON definition file; any read or parse failure is a
 * finding naming the file (the official loaders swallow these into debug
 * logs — a component that fails to parse silently disappears, which is how
 * "the SDK is installed but not found" happens).
 */
export function readDefinition(file: string): Record<string, unknown> {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    throw new ModelFindingsError([
      { message: `Failed to read sdk component definition '${file}': ${errorMessage(err)}`, filePath: file },
    ]);
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('the top level is not a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new ModelFindingsError([
      { message: `Failed to parse sdk component definition '${file}': ${errorMessage(err)}`, filePath: file },
    ]);
  }
}

/**
 * Parses one OpenHarmony component definition (oh-uni-package.json, flat).
 * The fields the selection needs: `path` (identity) and `version`.
 */
export function parseOhosComponent(file: string): SdkComponent {
  const raw = readDefinition(file);
  const name = typeof raw.path === 'string' ? raw.path : '';
  const version = typeof raw.version === 'string' ? raw.version : '';
  if (name === '' || version === '') {
    throw new ModelFindingsError([
      { message: `Sdk component definition '${file}' lacks a 'path' or 'version' field.`, filePath: file },
    ]);
  }
  return { name, version, location: path.dirname(file), definitionFile: file };
}

/**
 * Parses one hwsdk component definition (uni-package.json, flat: the fields
 * `path`, `version`, `apiVersion`, `platformVersion` at the top level).
 */
export function parseHmsComponent(file: string): SdkComponent {
  const raw = readDefinition(file);
  const name = typeof raw.path === 'string' ? raw.path : '';
  const version = typeof raw.version === 'string' ? raw.version : '';
  if (name === '' || version === '') {
    throw new ModelFindingsError([
      { message: `Sdk component definition '${file}' lacks a path or version field.`, filePath: file },
    ]);
  }
  return { name, version, location: path.dirname(file), definitionFile: file };
}

/**
 * The OpenHarmony SDK discovery: the components of one versioned directory
 * `<sdkDir>/<version>/<component>/oh-uni-package.json`. Only the requested
 * components are read; a missing definition file lands in `lacked` so the
 * failure path never re-scans what the existence check just scanned.
 */
export function discoverOhosComponents(
  sdkDir: string,
  version: string,
  components: readonly string[],
): { readonly found: Map<string, SdkComponent>; readonly lacked: readonly string[]; readonly versionDir: string } {
  const versionDir = path.resolve(sdkDir, version);
  const found = new Map<string, SdkComponent>();
  const lacked: string[] = [];
  for (const component of components) {
    const file = path.resolve(versionDir, component, OHOS_UNI_PACKAGE);
    if (!fs.existsSync(file)) {
      lacked.push(component);
      continue;
    }
    try {
      const parsed = parseOhosComponent(file);
      found.set(parsed.name, parsed);
    } catch (err) {
      // A definition file that exists but does not parse is a finding the
      // caller aggregates; it does not silently drop the component.
      if (err instanceof ModelFindingsError) {
        throw err;
      }
      lacked.push(component);
    }
  }
  log.debug(`ohos discovery under '${versionDir}': ${found.size} found, ${lacked.length} lacking`);
  return { found, lacked, versionDir };
}

/**
 * The hwsdk discovery: the components of one side of the versioned `default`
 * directory. The layout (a DevEco installation on disk):
 * `<sdkdir>/default/<side>/<component>/<definition>`. The two sides carry
 * different definition files: the `hms` components a uni-package.json, the
 * `openharmony` components (the OpenHarmony SDK proper) the same
 * oh-uni-package.json a standalone OpenHarmony SDK uses.
 */
export function discoverHmosComponents(
  hosSdkDir: string,
  sub: string,
  components: readonly string[],
): { readonly found: Map<string, SdkComponent>; readonly lacked: readonly string[]; readonly rootDir: string } {
  const rootDir = path.resolve(hosSdkDir, 'default', sub);
  const definition = sub === 'hms' ? HMS_UNI_PACKAGE : OHOS_UNI_PACKAGE;
  const parse = sub === 'hms' ? parseHmsComponent : parseOhosComponent;
  const found = new Map<string, SdkComponent>();
  const lacked: string[] = [];
  for (const component of components) {
    const file = path.resolve(rootDir, component, definition);
    if (!fs.existsSync(file)) {
      lacked.push(component);
      continue;
    }
    try {
      const parsed = parse(file);
      found.set(parsed.name, parsed);
    } catch (err) {
      if (err instanceof ModelFindingsError) {
        throw err;
      }
      lacked.push(component);
    }
  }
  log.debug(`hmos discovery under '${rootDir}': ${found.size} found, ${lacked.length} lacking`);
  return { found, lacked, rootDir };
}
