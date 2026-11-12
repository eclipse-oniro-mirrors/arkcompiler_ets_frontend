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

import * as path from 'node:path';

export function resolveCacheLocation(projectRoot: string): string {
  return path.join(projectRoot, 'build', '.declgen');
}

export const CACHE_TOOLS = ['depAnalyzer', 'staticDeclgen', 'dynamicDeclgen'] as const;
export type CacheTool = (typeof CACHE_TOOLS)[number];

/** Immutable cache paths for one target. No file-system operations are performed. */
export class TargetCacheLayout {
  public readonly root: string;
  public readonly depAnalyzer: string;
  public readonly staticDeclgen: string;
  public readonly dynamicDeclgen: string;

  public constructor(
    public readonly cacheRoot: string,
    public readonly productName: string,
    public readonly targetName: string,
  ) {
    assertPathSegment(productName, 'productName');
    assertPathSegment(targetName, 'targetName');
    this.root = path.join(cacheRoot, productName, targetName);
    this.depAnalyzer = this.tool('depAnalyzer');
    this.staticDeclgen = this.tool('staticDeclgen');
    this.dynamicDeclgen = this.tool('dynamicDeclgen');
  }

  public tool(name: CacheTool): string {
    return path.join(this.root, name);
  }

  public resolve(tool: CacheTool, ...segments: readonly string[]): string {
    const root = this.tool(tool);
    const filePath = path.resolve(root, ...segments);
    const relative = path.relative(root, filePath);
    if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error('cache file path must name a file below the selected tool cache directory');
    }
    return filePath;
  }
}

/** Immutable cache paths for one product, including all of its targets. */
export class ProductCacheLayout {
  public readonly root: string;

  public constructor(
    public readonly cacheRoot: string,
    public readonly productName = 'default',
  ) {
    assertPathSegment(productName, 'productName');
    this.root = path.join(cacheRoot, productName);
  }

  public target(targetName: string): TargetCacheLayout {
    return new TargetCacheLayout(this.cacheRoot, this.productName, targetName);
  }
}

export function createCacheLayout(cacheRoot: string, productName = 'default'): ProductCacheLayout {
  return new ProductCacheLayout(cacheRoot, productName);
}

function assertPathSegment(value: string, name: string): void {
  if (value === '' || value === '.' || value === '..' || path.isAbsolute(value) || /[/\\\0]/.test(value)) {
    throw new Error(`${name} must be a non-empty cache path segment`);
  }
}
