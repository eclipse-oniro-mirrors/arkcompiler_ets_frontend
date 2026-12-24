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

#include "generated/code_fix_register.h"
#include "lsp_api_test.h"
#include "util/diagnostic.h"

#include <gtest/gtest.h>

#include "lsp/include/api.h"
#include "lsp/include/cancellation_token.h"
#include "lsp/include/register_code_fix/fix_spelling_for_type.h"
#include "lsp/include/symbol_reference_index.h"

namespace {

using ark::es2panda::lsp::Initializer;
using ark::es2panda::lsp::codefixes::FIX_SPELLING_FOR_TYPE;
using ark::es2panda::util::DiagnosticType;

constexpr std::string_view EXPECTED_FIX_NAME = FIX_SPELLING_FOR_TYPE.GetFixId();
constexpr auto ERROR_CODES = FIX_SPELLING_FOR_TYPE.GetSupportedCodeNumbers();
// TYPE_NOT_FOUND: DiagnosticType::SEMANTIC * DIAGNOSTIC_CODE_MULTIPLIER + 371
constexpr int TYPE_NOT_FOUND_CODE = 2371;
constexpr int DEFAULT_THROTTLE = 20;

class FixSpellingForTypeTests : public LSPAPITests {
public:
    static ark::es2panda::lsp::CancellationToken CreateNonCancellationToken()
    {
        return ark::es2panda::lsp::CancellationToken(DEFAULT_THROTTLE, &GetNullHost());
    }

    static size_t LineColToPos(es2panda_Context *context, const size_t line, const size_t col)
    {
        auto ctx = reinterpret_cast<ark::es2panda::public_lib::Context *>(context);
        auto index = ark::es2panda::lexer::LineIndex(ctx->parserProgram->SourceCode());
        auto pos = index.GetOffset(ark::es2panda::lexer::SourceLocation(line, col, ctx->parserProgram));
        return pos;
    }

    static void ValidateCodeFixActionInfo(const CodeFixActionInfo &info, const std::string &expectedNewText,
                                          const std::string &expectedFileName)
    {
        ASSERT_EQ(info.fixName_, EXPECTED_FIX_NAME);
        ASSERT_EQ(info.fixId_, EXPECTED_FIX_NAME);
        ASSERT_FALSE(info.description_.empty());
        ASSERT_EQ(info.changes_[0].fileName, expectedFileName);
        ASSERT_EQ(info.changes_[0].textChanges.size(), 1U);
        ASSERT_EQ(info.changes_[0].textChanges[0].newText, expectedNewText);
    }

    static std::vector<CodeFixActionInfo> GetCodeFixes(es2panda_Context *context, const size_t start,
                                                       const size_t length)
    {
        std::vector<int> errorCodes(ERROR_CODES.begin(), ERROR_CODES.end());
        CodeFixOptions options = {CreateNonCancellationToken(), ark::es2panda::lsp::FormatCodeSettings(), {}};
        return ark::es2panda::lsp::GetCodeFixesAtPositionImpl(context, start, start + length, errorCodes, options);
    }

    static bool ContainsSuggestion(const std::vector<CodeFixActionInfo> &fixResult, const std::string &suggestion,
                                   const std::string &expectedFileName)
    {
        for (const auto &result : fixResult) {
            if (result.description_.find(suggestion) != std::string::npos) {
                ValidateCodeFixActionInfo(result, suggestion, expectedFileName);
                return true;
            }
        }
        return false;
    }

private:
    class NullCancellationToken : public ark::es2panda::lsp::HostCancellationToken {
    public:
        bool IsCancellationRequested() override
        {
            return false;
        }
    };

    static NullCancellationToken &GetNullHost()
    {
        static NullCancellationToken instance;
        return instance;
    }
};

// Test: type name "MyClas" should suggest "MyClass" as correction
// Using a user-defined class so the symbol is indexed from source
TEST_F(FixSpellingForTypeTests, TestFixSpellingForTypeSuggestClass)
{
    std::vector<std::string> fileNames = {"TestFixSpellingForTypeSuggestClass.ats"};
    std::vector<std::string> fileContents = {R"(
class MyClass {
    myProp: string = "hello";
}
let x: MyClas = new MyClass();
)"};
    auto filePaths = CreateTempFile(fileNames, fileContents);
    ASSERT_EQ(fileNames.size(), filePaths.size());

    Initializer initializer = Initializer();
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);

    // Build symbol index so that "MyClass" is indexed
    ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context);

    // Position at "MyClas" type name (line 5, col 8)
    const size_t start = LineColToPos(context, 5, 8);
    const size_t length = 6;

    std::vector<int> errorCodes(ERROR_CODES.begin(), ERROR_CODES.end());
    // Verify target error code: TYPE_NOT_FOUND(2371)
    ASSERT_EQ(errorCodes.size(), 1U);
    ASSERT_EQ(errorCodes[0], TYPE_NOT_FOUND_CODE);
    CodeFixOptions options = {CreateNonCancellationToken(), ark::es2panda::lsp::FormatCodeSettings(), {}};

    auto fixResult =
        ark::es2panda::lsp::GetCodeFixesAtPositionImpl(context, start, start + length, errorCodes, options);

    ASSERT_GE(fixResult.size(), 1U);

    // Find the fix action that suggests "MyClass"
    bool foundClassSuggestion = false;
    for (const auto &result : fixResult) {
        if (result.description_.find("MyClass") != std::string::npos) {
            ValidateCodeFixActionInfo(result, "MyClass", filePaths[0]);
            foundClassSuggestion = true;
            break;
        }
    }
    ASSERT_TRUE(foundClassSuggestion);

    initializer.DestroyContext(context);
}

TEST_F(FixSpellingForTypeTests, TestFixSpellingForTypeSkipsInterfaceConstructor)
{
    constexpr size_t TARGET_LINE = 3;
    constexpr size_t TYPE_COLUMN = 10;
    constexpr size_t CONSTRUCTOR_COLUMN = 27;
    constexpr size_t MISSPELLED_TYPE_LENGTH = 9;
    const std::string expectedTypeName = "IMyService";
    std::vector<std::string> fileNames = {"TestFixSpellingForTypeSkipsInterfaceConstructor.ats"};
    std::vector<std::string> fileContents = {R"(
interface IMyService {}
let svc: IMyServic = new IMyServic();
)"};
    auto filePaths = CreateTempFile(fileNames, fileContents);
    ASSERT_EQ(fileNames.size(), filePaths.size());

    Initializer initializer = Initializer();
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);

    ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context);

    const auto typeStart = LineColToPos(context, TARGET_LINE, TYPE_COLUMN);
    auto typeFixResult = GetCodeFixes(context, typeStart, MISSPELLED_TYPE_LENGTH);
    ASSERT_GE(typeFixResult.size(), 1U);
    ASSERT_TRUE(ContainsSuggestion(typeFixResult, expectedTypeName, filePaths[0]));

    const auto constructorStart = LineColToPos(context, TARGET_LINE, CONSTRUCTOR_COLUMN);
    auto constructorFixResult = GetCodeFixes(context, constructorStart, MISSPELLED_TYPE_LENGTH);
    ASSERT_EQ(constructorFixResult.size(), 0U);

    initializer.DestroyContext(context);
}

// Test: no similar type found should return empty result
TEST_F(FixSpellingForTypeTests, TestFixSpellingForTypeNoMatch)
{
    std::vector<std::string> fileNames = {"TestFixSpellingForTypeNoMatch.ats"};
    std::vector<std::string> fileContents = {R"(
let x: xyzabc = 1;
)"};
    auto filePaths = CreateTempFile(fileNames, fileContents);
    ASSERT_EQ(fileNames.size(), filePaths.size());

    Initializer initializer = Initializer();
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);

    ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context);

    const size_t start = LineColToPos(context, 2, 8);
    const size_t length = 6;

    std::vector<int> errorCodes(ERROR_CODES.begin(), ERROR_CODES.end());
    CodeFixOptions options = {CreateNonCancellationToken(), ark::es2panda::lsp::FormatCodeSettings(), {}};

    auto fixResult =
        ark::es2panda::lsp::GetCodeFixesAtPositionImpl(context, start, start + length, errorCodes, options);

    // Should return empty - no similar types
    ASSERT_EQ(fixResult.size(), 0U);

    initializer.DestroyContext(context);
}

TEST_F(FixSpellingForTypeTests, TestFixSpellingForTypeIgnoresParameterAndVariableNames)
{
    const std::string source = R"('use static';
export function validationInsertAnchor(ability: UIAbility): void {
    const abilityName = ability;
}
)";
    auto filePaths = CreateTempFile({"IgnoreParamSpellingForType.ets"}, {source});
    ASSERT_EQ(filePaths.size(), 1U);

    Initializer initializer = Initializer();
    auto *context = initializer.CreateContext(filePaths[0].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);
    ark::es2panda::lsp::BuildSymbolReferenceIndexForContext(context);

    const size_t start = source.find("UIAbility");
    ASSERT_NE(start, std::string::npos);
    auto fixResult = GetCodeFixes(context, start, std::string("UIAbility").size());
    initializer.DestroyContext(context);

    ASSERT_TRUE(fixResult.empty());
}

TEST_F(FixSpellingForTypeTests, TestFixSpellingForTypeFiltersImportedValuesAndNewInterfaces)
{
    const std::string providerSrc = R"('use static';
export function myHelperFunc(): number {
    return 1;
}
export const myConstVal: number = 2;
export interface ImportedInterface {}
export class ImportedClass {}
)";
    const std::string consumerSrc = R"('use static';
import { myHelperFunc, myConstVal, ImportedInterface, ImportedClass } from './TypeSpellProvider';
let fnBad: myHelperFun;
let valBad: myConstVa;
let ifaceAndNew: ImportedInterfac = new ImportedInterfac();
let clsAndNew: ImportedClas = new ImportedClas();
)";
    auto filePaths = CreateTempFile({"TypeSpellProvider.ets", "TypeSpellConsumer.ets"}, {providerSrc, consumerSrc});
    ASSERT_EQ(filePaths.size(), 2U);

    Initializer initializer = Initializer();
    auto *context = initializer.CreateContext(filePaths[1].c_str(), ES2PANDA_STATE_CHECKED);
    ASSERT_NE(context, nullptr);

    const auto findPos = [&consumerSrc](const std::string &needle) { return consumerSrc.find(needle); };
    EXPECT_TRUE(GetCodeFixes(context, findPos("myHelperFun"), std::string("myHelperFun").size()).empty());
    EXPECT_TRUE(GetCodeFixes(context, findPos("myConstVa"), std::string("myConstVa").size()).empty());

    const auto ifaceTypePos = findPos("ImportedInterfac =");
    auto ifaceTypeFixes = GetCodeFixes(context, ifaceTypePos, std::string("ImportedInterfac").size());
    EXPECT_TRUE(ContainsSuggestion(ifaceTypeFixes, "ImportedInterface", filePaths[1]));

    const auto ifaceNewPos = findPos("ImportedInterfac()");
    EXPECT_TRUE(GetCodeFixes(context, ifaceNewPos, std::string("ImportedInterfac").size()).empty());

    const auto clsTypePos = findPos("ImportedClas =");
    EXPECT_TRUE(ContainsSuggestion(GetCodeFixes(context, clsTypePos, std::string("ImportedClas").size()),
                                   "ImportedClass", filePaths[1]));
    const auto clsNewPos = findPos("ImportedClas()");
    EXPECT_TRUE(ContainsSuggestion(GetCodeFixes(context, clsNewPos, std::string("ImportedClas").size()),
                                   "ImportedClass", filePaths[1]));

    initializer.DestroyContext(context);
}

}  // namespace
