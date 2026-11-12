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

/**
 * Old sdk version: M.S.F(X)
 * eg. 5.1.0(18)
 */
export const oldVersionRegex = /^([1-9]\.[0-9]\.[0-9])\((\d+)\)$/;

/**
 * Old sdk version: M.S.F
 * eg. 5.1.0
 */
export const oldDotSeparatedVersionRegex = /^([1-9]\.[0-9]\.[0-9])$/;

/**
 * New sdk version from api 26: M.S.F
 * eg: 26.0.0
 */
export const newDotSeparatedVersionRegex = /^([2-9][0-9])\.[1-9]?[0-9]\.[1-9]?[0-9]$/;
