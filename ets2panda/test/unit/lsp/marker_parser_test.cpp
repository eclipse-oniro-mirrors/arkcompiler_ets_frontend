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

#include <gtest/gtest.h>
#include "framework/marker_parser.h"

namespace ark::es2panda::lsp::test {
TEST(MarkerParserTest, PositionsUseCleanUtf8Bytes)
{
    auto source = MarkerParser::Parse("/*😀*//*@use*/x\r\n/*@end*/");
    ASSERT_TRUE(source.has_value());
    EXPECT_EQ(source->text, "/*😀*/x\r\n");
    EXPECT_EQ(source->byteOffsets.at("use"), 8U);
    EXPECT_EQ(source->byteOffsets.at("end"), 11U);
}

TEST(MarkerParserTest, RejectsAmbiguousInput)
{
    for (auto input : {"/*@*/", "/*@open", "/*@bad name*/", "/*@use*/x/*@use*/"}) {
        EXPECT_FALSE(MarkerParser::Parse(input).has_value()) << input;
    }
}

TEST(MarkerParserTest, PositionsAreLocalToEachSource)
{
    auto first = MarkerParser::Parse("/*@cursor*/one");
    auto second = MarkerParser::Parse("two/*@cursor*/");
    ASSERT_TRUE(first.has_value());
    ASSERT_TRUE(second.has_value());
    EXPECT_EQ(first->byteOffsets.at("cursor"), 0U);
    EXPECT_EQ(second->byteOffsets.at("cursor"), 3U);
}
}  // namespace ark::es2panda::lsp::test
