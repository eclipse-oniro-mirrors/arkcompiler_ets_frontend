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

import type { BuildConfig } from '../buildConfig';
import { DeclgenAdapter } from './declgenAdapter';
import { ErrorCode } from '../errors';
import { StaticDeclgen } from '../../lib/engines/static/declgen/declgen';
import { WORKER_TASK_TIMEOUT } from '../../lib/diagnostics/codes.generated';
import * as common from '@interop-toolkits/common';

export class StaticDeclgenAdapter extends DeclgenAdapter {
  constructor(
    buildConfig: BuildConfig,
    fileManager: common.fileManager.FileManager,
    compilerConfigPath: string,
    private readonly logger: common.ILogger,
  ) {
    super(buildConfig, fileManager, compilerConfigPath);
  }
  async run(entryFiles: string[]): Promise<void> {
    const staticDeclgen = new StaticDeclgen(this.buildConfig, entryFiles, this.compilerConfigPath);
    // Hvigor expects one block per worker failure, before CLI sorting or deduplication.
    await staticDeclgen.run({
      report: ({ code, message, metadata }) => {
        this.logger.printError(
          new common.LogData({
            code:
              code === WORKER_TASK_TIMEOUT.code
                ? ErrorCode.STATIC_WORKER_TASK_TIMEOUT
                : ErrorCode.STATIC_WORKER_PROCESS_FAILED,
            description: message,
            cause: typeof metadata?.cause === 'string' ? metadata.cause : undefined,
          }),
        );
      },
    });
  }
}
