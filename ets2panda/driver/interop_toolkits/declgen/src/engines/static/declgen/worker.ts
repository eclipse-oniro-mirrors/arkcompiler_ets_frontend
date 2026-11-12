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
 * Worker entry: executes declgen tasks and reports results over IPC.
 *
 * Diagnostics travel as canonical `Diagnostic` payloads (JSON-serializable,
 * registry-backed identity). A generation failure inside the C++ pipeline is
 * a SOURCE-level error (ID2): the .ets inputs are wrong and the user can fix
 * them. The parent process's engine is the authority; this side only
 * produces.
 */

import { Executor } from './executor';
import type { DeclgenTask } from './task';
import { WorkerMessageType } from './taskManager';
import { STATIC_SOURCE_GENERATION_FAILED } from '../../../diagnostics/codes.generated';

function execute(id: string, task: DeclgenTask): void {
  const executor = new Executor(task.buildConfig);
  executor.execute(task.inputFiles, task.arktsconfigPath);
  process.send?.({
    type: WorkerMessageType.DECL_GENERATED,
    data: {
      taskId: id,
    },
  });
}

interface AssignTaskMessage {
  type: WorkerMessageType.ASSIGN_TASK;
  data: {
    taskId: string;
    payload: DeclgenTask;
  };
}

process.on('message', (message: AssignTaskMessage) => {
  const { type, data } = message;
  if (type !== WorkerMessageType.ASSIGN_TASK) {
    return;
  }
  try {
    execute(data.taskId, data.payload);
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error);
    const diagnostic = {
      code: STATIC_SOURCE_GENERATION_FAILED.code,
      name: STATIC_SOURCE_GENERATION_FAILED.name,
      severity: STATIC_SOURCE_GENERATION_FAILED.severity,
      category: STATIC_SOURCE_GENERATION_FAILED.category,
      producer: STATIC_SOURCE_GENERATION_FAILED.producer,
      message: (STATIC_SOURCE_GENERATION_FAILED.message as (description: string) => string)(description),
    };
    process.send?.({
      type: WorkerMessageType.ERROR_OCCURED,
      data: {
        taskId: data.taskId,
        error: diagnostic,
      },
    });
  } finally {
    process.send?.({
      type: WorkerMessageType.TASK_FINISHED,
      data: {
        taskId: data.taskId,
      },
    });
  }
});
