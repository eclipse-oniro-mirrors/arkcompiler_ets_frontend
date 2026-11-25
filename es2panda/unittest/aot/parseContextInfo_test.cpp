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

#include <aot/options.h>
#include <gtest/gtest.h>

#include <cstdio>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>

namespace panda::es2panda::aot {

class ParseContextInfoTest : public ::testing::Test {
protected:
    void SetUp() override
    {
        options_ = std::make_unique<Options>();
        // A minimal source input: the option parser only needs a compilable file next to the context info.
        {
            std::ofstream out(TS_PATH);
            out << "let x = 1;";
        }
    }

    void TearDown() override
    {
        std::remove(JSON_PATH.c_str());
        std::remove(TS_PATH.c_str());
    }

    /**
     * Write the json body to a temp file and run the CLI option parsing on it, mirroring
     * 'es2abc tiny.ts --compile-context-info <file>'. The return value follows the CLI exit code.
     */
    bool ParseWith(const std::string &jsonBody)
    {
        {
            std::ofstream out(JSON_PATH);
            out << jsonBody;
        }
        const char *argv[] = {"es2abc", TS_PATH.c_str(), "--compile-context-info", JSON_PATH.c_str()};
        return options_->Parse(std::size(argv), argv);
    }

    // Wrap a deduplicatedHarInfo entry with the required top-level fields.
    std::string HarInfo(const std::string &harListJson, const std::string &moduleNameJson)
    {
        return "{\"compileEntries\": [], \"hspPkgNames\": [], \"updateVersionInfo\": {},"
               "\"deduplicatedHarInfo\": {\"bytecodehar1\": {\"deduplicateHarList\": [" + harListJson +
               "], \"moduleName\": " + moduleNameJson + "}}}";
    }

    std::unique_ptr<Options> options_ {};

private:
    const std::string TS_PATH = "/tmp/es2panda_context_info_test_tiny.ts";
    const std::string JSON_PATH = "/tmp/es2panda_context_info_test.json";
};

// NUL would silently truncate the ohmurl in the NUL-terminated string table of the abc file.
TEST_F(ParseContextInfoTest, RejectNulInModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"en\\u0000try\"")));
}

TEST_F(ParseContextInfoTest, RejectBackslashInModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"entry\\\\x\"")));
}

TEST_F(ParseContextInfoTest, RejectAmpersandInModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"entry&lib\"")));
}

TEST_F(ParseContextInfoTest, RejectWhitespaceInModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"entry lib\"")));
}

// The module name pattern '^[a-zA-Z][0-9a-zA-Z_.]*$' forbids separators, NUL and other special characters.
TEST_F(ParseContextInfoTest, RejectSlashInModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"a/b\"")));
}

TEST_F(ParseContextInfoTest, RejectDigitLeadingModuleName)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib\"", "\"1entry\"")));
}

TEST_F(ParseContextInfoTest, AllowDotAndUnderscoreInModuleName)
{
    EXPECT_TRUE(ParseWith(HarInfo("\"lib\"", "\"entry_1.2\"")));
}

TEST_F(ParseContextInfoTest, RejectNulInHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"li\\u0000b\"", "\"entry\"")));
}

TEST_F(ParseContextInfoTest, RejectBackslashInHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"@dd\\\\d/aaa\"", "\"entry\"")));
}

// The package name pattern only allows lowercase letters, digits, '-' and '.'.
TEST_F(ParseContextInfoTest, RejectUppercaseInHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"Lib\"", "\"entry\"")));
}

// A package name must not end with '-' or '.'.
TEST_F(ParseContextInfoTest, RejectHyphenTrailingHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib-\"", "\"entry\"")));
}

// A scoped package name keeps exactly one slash between non-empty scope and name.
TEST_F(ParseContextInfoTest, AllowScopedNameInHarList)
{
    EXPECT_TRUE(ParseWith(HarInfo("\"@ohos/lib\"", "\"entry\"")));
}

// Real-world HAR names contain '_' (e.g. "library_extra").
TEST_F(ParseContextInfoTest, AllowUnderscoreInHarListElement)
{
    EXPECT_TRUE(ParseWith(HarInfo("\"library_extra\"", "\"entry\"")));
}

// The package name must start with a lowercase letter, not '_'.
TEST_F(ParseContextInfoTest, RejectUnderscoreLeadingHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"_lib\"", "\"entry\"")));
}

// The package name must not end with '-'/'_'/'.'.
TEST_F(ParseContextInfoTest, RejectUnderscoreTrailingHarListElement)
{
    EXPECT_FALSE(ParseWith(HarInfo("\"lib_\"", "\"entry\"")));
}

}  // namespace panda::es2panda::aot
