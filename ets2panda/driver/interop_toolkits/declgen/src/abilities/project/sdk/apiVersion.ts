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

import * as regs from './versionRegex';
import type { ApiMeta } from './types';
import { ApiValType } from './types';

/** A bare API number or a 1-3-segment dotted version, no leading zeros (the spellings a manifest may legally declare). */
const dottedVersionRegex = /^[1-9]\d{0,2}(\.[0-9]\d{0,2}){0,2}$/;

/**
 * A version string split into its numeric segments. The caller guarantees the
 * shape (every input passed here already matched one of versionRegex's
 * patterns); this is pure segmentation, no validation — which is all the
 * parser needs from the former sdkmanager ApiVersion (getMajor/getMinor/
 * getPatch over an already-accepted string).
 */
interface ParsedVersion {
  getMajor(): number;
  getMinor(): number;
  getPatch(): number;
}

function splitVersion(version: string): ParsedVersion {
  const segments = version.split('.');
  const numberAt = (index: number): number => {
    const raw = segments[index] ?? '0';
    const parsed = Number(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  return {
    getMajor: () => numberAt(0),
    getMinor: () => numberAt(1),
    getPatch: () => numberAt(2),
  };
}

export function parseApiVersion(version: string | number, isHarmonyOS: boolean): ApiMeta {
  if (typeof version === 'number') {
    return parseNumberApiVersion(version, isHarmonyOS);
  }
  const osType = isHarmonyOS ? 'HarmonyOS' : 'OpenHarmony';
  if (version !== version.trim()) {
    throw new Error(`Failed to parse version '${version}' for ${osType}: surrounding whitespace is not allowed`);
  }
  const dotSeparatedResult = parseDotSeparatedVersion(version, isHarmonyOS);
  if (dotSeparatedResult) {
    return dotSeparatedResult;
  }
  // Old version format: M.S.F(X)
  if (isHarmonyOS) {
    const oldResult = regs.oldVersionRegex.exec(version);
    if (oldResult !== null) {
      const fullApiVersion: ParsedVersion = splitVersion(oldResult[2]);
      return {
        api: oldResult[1],
        version: fullApiVersion.getMajor(),
        type: ApiValType.STRING,
        fullVersion: oldResult[2],
        major: fullApiVersion.getMajor(),
        minor: fullApiVersion.getMinor(),
        patch: fullApiVersion.getPatch(),
      };
    }
  }
  if (!isHarmonyOS) {
    // The fallback accepts a bare API number or dotted spelling only.
    if (!dottedVersionRegex.test(version)) {
      throw new Error(`Failed to parse version '${version}' for ${osType}`);
    }
    const fullApiVersion: ParsedVersion = splitVersion(version);
    return {
      api: version,
      version: fullApiVersion.getMajor(),
      type: ApiValType.STRING,
      fullVersion: version,
      major: fullApiVersion.getMajor(),
      minor: fullApiVersion.getMinor(),
      patch: fullApiVersion.getPatch(),
    };
  }

  throw new Error(`Failed to parse version '${version}' for ${osType}`);
}

function parseDotSeparatedVersion(version: string, _isHarmonyOS: boolean): ApiMeta | undefined {
  if (regs.newDotSeparatedVersionRegex.test(version)) {
    const fullApiVersion = splitVersion(version);
    return {
      api: version,
      version: fullApiVersion.getMajor(),
      type: ApiValType.STRING,
      fullVersion: version,
      major: fullApiVersion.getMajor(),
      minor: fullApiVersion.getMinor(),
      patch: fullApiVersion.getPatch(),
    };
  }
  const regResult = regs.oldDotSeparatedVersionRegex.exec(version);
  if (regResult !== null) {
    const major = parseInt(regResult[1].split('.')[0], 10);
    return {
      api: regResult[1],
      version: major,
      type: ApiValType.STRING,
      fullVersion: regResult[1],
      major: major,
      minor: parseInt(regResult[1].split('.')[1], 10),
      patch: parseInt(regResult[1].split('.')[2], 10),
    };
  }
  return undefined;
}

function parseNumberApiVersion(version: number, isHarmonyOS: boolean): ApiMeta {
  if (version < 26) {
    return {
      api: `${version}`,
      version: version,
      type: ApiValType.NUM,
      fullVersion: version.toString(),
      major: version,
      minor: 0,
      patch: 0,
    };
  }
  // API 26+ uses the dot-separated M.S.F format; a bare number is not a legal
  // spelling of it — refuse instead of guessing a triple.
  const osType = isHarmonyOS ? 'HarmonyOS' : 'OpenHarmony';
  throw new Error(`API ${version} requires a dot-separated version string (e.g. '26.0.0') for ${osType}`);
}
