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

import type * as ts from 'ohos-typescript';
import { stages, type DeclgenPlugin, type PluginStageSpec } from '../../engines/dynamic';

interface UiHandler {
  createCustomTransformer: (node: ts.SourceFile) => ts.SourceFile;
}

/** Adapt the SDK's CommonJS UI transformer to the dynamic plugin pipeline. */
export function createUiPlugin(scriptPath: string): DeclgenPlugin {
  // Plugins are CommonJS build hooks loaded from the selected SDK.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { HandleUIImports } = require(scriptPath);
  class UITraverser extends stages.Traverser<undefined, undefined> {
    private uiHandler: UiHandler;

    constructor(
      context: ts.TransformationContext,
      typeChecker: ts.TypeChecker,
      state: stages.TraverserState<undefined, undefined>,
    ) {
      super(context, typeChecker, state);
      this.uiHandler = new HandleUIImports(typeChecker, context);
    }

    traverse(node: ts.SourceFile): ts.SourceFile {
      return this.uiHandler.createCustomTransformer(node);
    }
  }
  class UIStage extends stages.TransformationStage<undefined, undefined, undefined> {
    override get name(): string {
      return 'ui-imports';
    }

    constructor() {
      super(
        [UITraverser],
        () => undefined,
        () => undefined,
        false,
      );
    }
  }
  return {
    name: 'ui-imports',
    stages: (): PluginStageSpec[] => [
      {
        id: 'com.ui-imports',
        version: '0.0.0',
        stage: new UIStage(),
        dependencyKind: 'local-write',
        anchor: 'after-declaration',
        requiresFreshChecker: false,
      },
    ],
  };
}

export function loadUiPlugin(plugins: Readonly<Record<string, string>>): DeclgenPlugin[] {
  const scriptPath = plugins['ArkUI-Interop'];
  return scriptPath === undefined ? [] : [createUiPlugin(scriptPath)];
}
