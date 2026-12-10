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

'use static';

import { canIUse } from "dynamic@internal/full/global";
import router from "dynamic@ohos.router";
import * as globalSdk from "dynamic@internal/full/global";

export * as globalExports from "dynamic@internal/full/global";
export { canIUse as exportedCanIUse } from "dynamic@internal/full/global";
export * from "dynamic@ohos.router";

export function isSupportedViaNamespace(): boolean {
  return globalSdk.canIUse('SystemCapability.ArkUI.ArkUI.Full');
}

export function isSupported(): boolean {
  return canIUse('SystemCapability.ArkUI.ArkUI.Full');
}

export function getRouterLength(): string {
  return router.getLength();
}
