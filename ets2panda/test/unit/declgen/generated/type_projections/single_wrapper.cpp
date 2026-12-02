/**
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

#include "cases.h"

#include <iterator>

namespace ark::es2panda::test::type_corpus {

// clang-format off
const TypeProjection SINGLE_WRAPPER[86] = {
    {"Array<int>", "st.Array<number>"},
    {"Array<long>", "st.Array<number>"},
    {"Array<double>", "st.Array<number>"},
    {"Array<char>", "st.Array<string>"},
    {"Array<string>", "st.Array<string>"},
    {"Array<boolean>", "st.Array<boolean>"},
    {"Array<Object>", "st.Array<Object>"},
    {"Array<bigint>", "st.Array<bigint>"},
    {"Array<Payload>", "st.Array<Payload>"},
    {"Array<Level>", "st.Array<Level>"},
    {"Array<Payload | null>", "st.Array<Payload | null>"},
    {"Set<int>", "st.Set<number>"},
    {"Set<long>", "st.Set<number>"},
    {"Set<double>", "st.Set<number>"},
    {"Set<char>", "st.Set<string>"},
    {"Set<string>", "st.Set<string>"},
    {"Set<boolean>", "st.Set<boolean>"},
    {"Set<Object>", "st.Set<Object>"},
    {"Set<bigint>", "st.Set<bigint>"},
    {"Set<Payload>", "st.Set<Payload>"},
    {"Set<Level>", "st.Set<Level>"},
    {"Set<Payload | null>", "st.Set<Payload | null>"},
    {"Promise<int>", "Promise<number>"},
    {"Promise<long>", "Promise<number>"},
    {"Promise<double>", "Promise<number>"},
    {"Promise<char>", "Promise<string>"},
    {"Promise<string>", "Promise<string>"},
    {"Promise<boolean>", "Promise<boolean>"},
    {"Promise<Object>", "Promise<Object>"},
    {"Promise<bigint>", "Promise<bigint>"},
    {"Promise<Payload>", "Promise<Payload>"},
    {"Promise<Level>", "Promise<Level>"},
    {"Promise<Payload | null>", "Promise<Payload | null>"},
    {"ProjectionBox<int>", "ProjectionBox<number>"},
    {"ProjectionBox<long>", "ProjectionBox<number>"},
    {"ProjectionBox<double>", "ProjectionBox<number>"},
    {"ProjectionBox<char>", "ProjectionBox<string>"},
    {"ProjectionBox<string>", "ProjectionBox<string>"},
    {"ProjectionBox<boolean>", "ProjectionBox<boolean>"},
    {"ProjectionBox<Object>", "ProjectionBox<Object>"},
    {"ProjectionBox<bigint>", "ProjectionBox<bigint>"},
    {"ProjectionBox<Payload>", "ProjectionBox<Payload>"},
    {"ProjectionBox<Level>", "ProjectionBox<Level>"},
    {"ProjectionBox<Payload | null>", "ProjectionBox<Payload | null>"},
    {"Map<string, int>", "st.Map<string, number>"},
    {"Map<string, long>", "st.Map<string, number>"},
    {"Map<string, double>", "st.Map<string, number>"},
    {"Map<string, char>", "st.Map<string, string>"},
    {"Map<string, string>", "st.Map<string, string>"},
    {"Map<string, boolean>", "st.Map<string, boolean>"},
    {"Map<string, Object>", "st.Map<string, Object>"},
    {"Map<string, bigint>", "st.Map<string, bigint>"},
    {"Map<string, Payload>", "st.Map<string, Payload>"},
    {"Map<string, Level>", "st.Map<string, Level>"},
    {"Map<string, Payload | null>", "st.Map<string, Payload | null>"},
    {"Map<int, boolean>", "st.Map<number, boolean>"},
    {"Map<long, boolean>", "st.Map<number, boolean>"},
    {"Map<double, boolean>", "st.Map<number, boolean>"},
    {"Map<char, boolean>", "st.Map<string, boolean>"},
    {"Map<boolean, boolean>", "st.Map<boolean, boolean>"},
    {"Map<Object, boolean>", "st.Map<Object, boolean>"},
    {"Map<bigint, boolean>", "st.Map<bigint, boolean>"},
    {"Map<Payload, boolean>", "st.Map<Payload, boolean>"},
    {"Map<Level, boolean>", "st.Map<Level, boolean>"},
    {"Map<Payload | null, boolean>", "st.Map<Payload | null, boolean>"},
    {"Pair<Payload, int>", "Pair<Payload, number>"},
    {"Pair<Payload, long>", "Pair<Payload, number>"},
    {"Pair<Payload, double>", "Pair<Payload, number>"},
    {"Pair<Payload, char>", "Pair<Payload, string>"},
    {"Pair<Payload, string>", "Pair<Payload, string>"},
    {"Pair<Payload, boolean>", "Pair<Payload, boolean>"},
    {"Pair<Payload, Object>", "Pair<Payload, Object>"},
    {"Pair<Payload, bigint>", "Pair<Payload, bigint>"},
    {"Pair<Payload, Payload>", "Pair<Payload, Payload>"},
    {"Pair<Payload, Level>", "Pair<Payload, Level>"},
    {"Pair<Payload, Payload | null>", "Pair<Payload, Payload | null>"},
    {"Pair<int, Level>", "Pair<number, Level>"},
    {"Pair<long, Level>", "Pair<number, Level>"},
    {"Pair<double, Level>", "Pair<number, Level>"},
    {"Pair<char, Level>", "Pair<string, Level>"},
    {"Pair<string, Level>", "Pair<string, Level>"},
    {"Pair<boolean, Level>", "Pair<boolean, Level>"},
    {"Pair<Object, Level>", "Pair<Object, Level>"},
    {"Pair<bigint, Level>", "Pair<bigint, Level>"},
    {"Pair<Level, Level>", "Pair<Level, Level>"},
    {"Pair<Payload | null, Level>", "Pair<Payload | null, Level>"},
};
// clang-format on
static_assert(std::size(SINGLE_WRAPPER) == 86);

}  // namespace ark::es2panda::test::type_corpus
