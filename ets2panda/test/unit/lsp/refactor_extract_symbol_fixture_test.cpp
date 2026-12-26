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

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <memory>
#include <optional>
#include <regex>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "lsp/include/api.h"
#include "lsp/include/formatting/formatting.h"
#include "lsp/include/internal_api.h"
#include "lsp/include/lsp_utils.h"
#include "lsp/include/refactors/extract_symbol.h"
#include "lsp/include/user_preferences.h"
#include "lsp_api_test.h"

namespace {

using namespace ark::es2panda::lsp;

enum class Symbol { CONSTANT, FUNCTION };
enum class Availability { REQUIRED, REJECTED };

struct ExtractCase {
    const char *name;
    const char *file;
    size_t line;
    std::string_view selection;
    Symbol symbol;
    Availability availability;
    std::string_view expression {};
    std::string_view requiredAction {};
};

constexpr char NAMESPACE_FIXTURE[] = "extract_symbol_namespace_scope.ets";
constexpr char FUNCTION_FIXTURE[] = "extract_symbol_function_scope.ets";
constexpr char CLASS_FIXTURE[] = "extract_symbol_class_scope.ets";

constexpr ExtractCase CASES[] = {
    {"NamespaceScopeLine57Constant", NAMESPACE_FIXTURE, 57, "9007199254740991n;", Symbol::CONSTANT,
     Availability::REQUIRED, "9007199254740991n"},
    {"NamespaceScopeLine69Constant", NAMESPACE_FIXTURE, 69, "'Up' | 'Down' | 'Left' | 'Right'", Symbol::CONSTANT,
     Availability::REJECTED},
    {"NamespaceScopeLine71Constant", NAMESPACE_FIXTURE, 71, "Color.yellow", Symbol::CONSTANT, Availability::REQUIRED},
    {"NamespaceScopeLine90Constant", NAMESPACE_FIXTURE, 90, "const B_intVar: int = 301;", Symbol::CONSTANT,
     Availability::REQUIRED, "301", EXTRACT_CONSTANT_ACTION_GLOBAL.name},
    {"NamespaceScopeLine96Constant", NAMESPACE_FIXTURE, 96, "= true", Symbol::CONSTANT, Availability::REQUIRED, "true"},
    {"NamespaceScopeLine104Constant", NAMESPACE_FIXTURE, 104, "undefined", Symbol::CONSTANT, Availability::REQUIRED},
    {"NamespaceScopeLine106Constant", NAMESPACE_FIXTURE, 106, "B_intVar * B_intVar", Symbol::CONSTANT,
     Availability::REQUIRED},
    {"NamespaceScopeLine108Constant", NAMESPACE_FIXTURE, 108, "B_shortVar / (B_shortVar + 1)", Symbol::CONSTANT,
     Availability::REQUIRED},
    {"NamespaceScopeLine112Constant", NAMESPACE_FIXTURE, 112, "`Hello, ${B_partWord}!`", Symbol::CONSTANT,
     Availability::REQUIRED},
    {"FunctionScopeLine33Constant", FUNCTION_FIXTURE, 33, "'Up' | 'Down' | 'Left' | 'Right'", Symbol::CONSTANT,
     Availability::REJECTED},
    {"FunctionScopeLine38Constant", FUNCTION_FIXTURE, 38, "F_Npro + 1", Symbol::CONSTANT, Availability::REQUIRED},
    {"FunctionScopeLine48Constant", FUNCTION_FIXTURE, 48, "9007199254740991n;", Symbol::CONSTANT,
     Availability::REQUIRED, "9007199254740991n"},
    {"FunctionScopeLine52Constant",
     FUNCTION_FIXTURE,
     52,
     "{ id: 1, name: \"jack\", isAdmin: true }",
     Symbol::CONSTANT,
     Availability::REQUIRED,
     {},
     EXTRACT_CONSTANT_ACTION_GLOBAL.name},
    {"FunctionScopeLine61Constant", FUNCTION_FIXTURE, 61, "Color.yellow", Symbol::CONSTANT, Availability::REQUIRED},
    {"FunctionScopeLine63Constant", FUNCTION_FIXTURE, 63, "c'她'", Symbol::CONSTANT, Availability::REQUIRED},
    {"FunctionScopeLine74Constant", FUNCTION_FIXTURE, 74, "3 + 6 - 9 * 1 / 2", Symbol::CONSTANT,
     Availability::REQUIRED},
    {"FunctionScopeLine78Constant", FUNCTION_FIXTURE, 78, "FF_emptyArr: Array<float> = []", Symbol::CONSTANT,
     Availability::REQUIRED, "[]"},
    {"FunctionScopeLine84Constant", FUNCTION_FIXTURE, 84, "undefined", Symbol::CONSTANT, Availability::REQUIRED},
    {"FunctionScopeLine86Constant", FUNCTION_FIXTURE, 86, "FF_intVar * FF_intVar", Symbol::CONSTANT,
     Availability::REQUIRED},
    {"FunctionScopeLine89Constant", FUNCTION_FIXTURE, 89, "'Down'", Symbol::CONSTANT, Availability::REQUIRED},
    {"ClassScopeLine37Constant", CLASS_FIXTURE, 37, "1.2e3f", Symbol::CONSTANT, Availability::REQUIRED},
    {"ClassScopeLine61Constant", CLASS_FIXTURE, 61, "c'她'", Symbol::CONSTANT, Availability::REQUIRED},
    {"NamespaceScopeLine56Function", NAMESPACE_FIXTURE, 56, "= true", Symbol::FUNCTION, Availability::REQUIRED, "true"},
    {"NamespaceScopeLine64Function", NAMESPACE_FIXTURE, 64, "undefined", Symbol::FUNCTION, Availability::REQUIRED},
    {"NamespaceScopeLine97Function", NAMESPACE_FIXTURE, 97, "9007199254740991n;", Symbol::FUNCTION,
     Availability::REQUIRED, "9007199254740991n"},
    {"NamespaceScopeLine107Function", NAMESPACE_FIXTURE, 107, "B_intvar_plus1 + 2", Symbol::FUNCTION,
     Availability::REQUIRED},
    {"NamespaceScopeLine111Function", NAMESPACE_FIXTURE, 111, "Color.black", Symbol::FUNCTION, Availability::REQUIRED},
    {"NamespaceScopeLine113Function", NAMESPACE_FIXTURE, 113, "c'她'", Symbol::FUNCTION, Availability::REQUIRED},
    {"FunctionScopeLine47Function", FUNCTION_FIXTURE, 47, "true", Symbol::FUNCTION, Availability::REQUIRED},
    {"FunctionScopeLine49Function", FUNCTION_FIXTURE, 49, "let F_emptyArr: Array<float> = [];", Symbol::FUNCTION,
     Availability::REQUIRED, "[]"},
    {"FunctionScopeLine55Function", FUNCTION_FIXTURE, 55, "undefined", Symbol::FUNCTION, Availability::REQUIRED},
    {"FunctionScopeLine57Function", FUNCTION_FIXTURE, 57, "F_intVar * F_intVar", Symbol::FUNCTION,
     Availability::REQUIRED},
    {"FunctionScopeLine77Function", FUNCTION_FIXTURE, 77, "9007199254740991n;", Symbol::FUNCTION,
     Availability::REQUIRED, "9007199254740991n"},
    {"FunctionScopeLine92Function", FUNCTION_FIXTURE, 92, "c'她'", Symbol::FUNCTION, Availability::REQUIRED},
    {"ClassScopeLine53Function", CLASS_FIXTURE, 53, "undefined", Symbol::FUNCTION, Availability::REQUIRED},
};

std::multiset<std::string> Errors(const LSPAPI &api, es2panda_Context *context)
{
    std::multiset<std::string> errors;
    for (const auto &result : {api.getSyntacticDiagnostics(context), api.getSemanticDiagnostics(context)}) {
        for (const auto &diagnostic : result.diagnostic) {
            if (diagnostic.severity_ == DiagnosticSeverity::Error) {
                errors.insert(diagnostic.message_);
            }
        }
    }
    return errors;
}

struct Scope {
    std::string_view label;
    size_t begin;
    size_t end;
};

std::vector<Scope> EnclosingScopes(const ExtractCase &test, const std::string &source, size_t selection)
{
    std::vector<Scope> scopes;
    auto add = [&scopes, &source, selection](std::string_view label, std::string_view opener, std::string_view closer) {
        const auto open = source.find(opener);
        if (open == std::string::npos) {
            return;
        }
        const auto brace = source.find('{', open);
        const auto end = source.find(closer, brace);
        if (brace != std::string::npos && end != std::string::npos && brace < selection && selection < end) {
            scopes.push_back({label, brace + 1, end + 1});
        }
    };
    const std::string_view fixture = test.file;
    if (fixture == NAMESPACE_FIXTURE) {
        add("namespace 'A'", "namespace A {", "\n}\n\n// const DOMAIN");
        add("namespace 'B'", "export namespace B {", "\n  }\n\n}");
    } else if (fixture == FUNCTION_FIXTURE) {
        add("function 'TestFunction'", "export function TestFunction", "\n}\n");
        add("function 'TestLambda'", "let TestLambda", "\n  }\n");
    } else {
        add("class 'TestClass'", "export class TestClass {", "\n}\n");
    }
    return scopes;
}

void CheckScopedInsertion(const std::vector<Scope> &scopes, std::string_view description, size_t insertion)
{
    if (description.find("global scope") != std::string_view::npos) {
        EXPECT_TRUE(scopes.empty() || insertion < scopes.front().begin || insertion > scopes.front().end);
        return;
    }
    ASSERT_FALSE(scopes.empty()) << "This selection has only the file scope";

    const auto named = std::find_if(scopes.begin(), scopes.end(), [description](const Scope &scope) {
        return description.find(scope.label) != std::string_view::npos;
    });
    if (named != scopes.end()) {
        EXPECT_GE(insertion, named->begin);
        EXPECT_LE(insertion, named->end);
        const auto child = std::next(named);
        EXPECT_TRUE(child == scopes.end() || insertion < child->begin || insertion > child->end);
    } else if (description.find("enclosing scope") != std::string_view::npos) {
        EXPECT_GE(insertion, scopes.back().begin);
        EXPECT_LE(insertion, scopes.back().end);
    } else if (description.find("class scope") != std::string_view::npos) {
        EXPECT_GE(insertion, scopes.front().begin);
        EXPECT_LE(insertion, scopes.front().end);
    } else {
        ADD_FAILURE() << "Action names a scope outside the selection's enclosing scopes: " << description;
    }
}

void CheckInsertion(const std::string &source, const std::vector<Scope> &scopes, std::string_view description,
                    size_t insertion)
{
    const auto directive = source.find("'use static'");
    if (directive != std::string::npos) {
        EXPECT_GE(insertion, source.find('\n', directive) + 1);
    }
    const auto importStart = source.find("\nimport ");
    if (importStart != std::string::npos) {
        EXPECT_GE(insertion, source.find('\n', importStart + 1) + 1);
    }
    CheckScopedInsertion(scopes, description, insertion);
}

std::optional<TextRange> FindFixtureSelection(const ExtractCase &test, const std::string &source)
{
    size_t lineStart = 0;
    for (size_t line = 1; line < test.line; ++line) {
        const auto newline = source.find('\n', lineStart);
        if (newline == std::string::npos) {
            return std::nullopt;
        }
        lineStart = newline + 1;
    }
    const auto lineEnd = source.find('\n', lineStart);
    const auto annotation = source.find("//", lineStart);
    if (annotation >= lineEnd || annotation - lineStart < test.selection.size()) {
        return std::nullopt;
    }
    const auto start = source.rfind(test.selection, annotation - test.selection.size());
    if (start == std::string::npos || start < lineStart) {
        return std::nullopt;
    }
    return TextRange {start, start + test.selection.size()};
}

class FixtureCheck {
public:
    FixtureCheck(const ExtractCase &test, const std::filesystem::path &path, const std::string &source,
                 TextRange expression)
        : test_(test),
          path_(path),
          source_(source),
          expression_(expression),
          scopes_(EnclosingScopes(test, source, expression.pos))
    {
    }

    void Run(TextRange selection)
    {
        const auto context = CreateContext(source_);
        ASSERT_NE(context, nullptr);
        before_ = Errors(api_, context.get());
        CheckSelection(context.get(), expression_, true);
        if (!test_.expression.empty()) {
            CheckSelection(context.get(), selection, false);
        }
    }

private:
    using ContextPtr = std::unique_ptr<es2panda_Context, std::function<void(es2panda_Context *)>>;

    ContextPtr CreateContext(const std::string &text)
    {
        return ContextPtr(initializer_.CreateContext(path_.c_str(), ES2PANDA_STATE_CHECKED, text.c_str()),
                          [this](es2panda_Context *context) { initializer_.DestroyContext(context); });
    }

    void ExpectRequiredAction(const std::vector<ApplicableRefactorInfo> &actions) const
    {
        if (test_.requiredAction.empty()) {
            return;
        }
        EXPECT_TRUE(std::any_of(
            actions.begin(), actions.end(),
            [this](const ApplicableRefactorInfo &action) { return action.action.name == test_.requiredAction; }))
            << "Missing required extraction action " << test_.requiredAction;
    }

    void CheckSelection(es2panda_Context *context, TextRange selection, bool required)
    {
        const TextRange positions {ByteOffsetToCodePointOffset(source_, selection.pos),
                                   ByteOffsetToCodePointOffset(source_, selection.end)};
        const auto *kind = test_.symbol == Symbol::CONSTANT ? "refactor.extract.constant" : "refactor.extract.function";
        const auto actions = api_.getApplicableRefactors(context, kind, positions.pos, positions.end);
        if (required) {
            ExpectRequiredAction(actions);
        }
        std::set<std::string> labels;
        std::set<std::string> editedDocuments;
        for (const auto &action : actions) {
            if (action.action.kind != kind) {
                continue;
            }
            SCOPED_TRACE(action.action.description);
            EXPECT_TRUE(labels.insert(action.action.description).second) << "Duplicate action label in the IDE menu";
            if (test_.availability == Availability::REJECTED) {
                ADD_FAILURE() << "A type selection was offered as executable code";
                continue;
            }
            CheckAction(action, positions, editedDocuments);
        }
        if (required && test_.availability == Availability::REQUIRED) {
            EXPECT_FALSE(labels.empty()) << "No extraction action for "
                                         << source_.substr(selection.pos, selection.end - selection.pos);
        }
    }

    void CheckAction(const ApplicableRefactorInfo &action, TextRange positions, std::set<std::string> &editedDocuments)
    {
        const auto context = CreateContext(source_);
        ASSERT_NE(context, nullptr);
        auto preferences = UserPreferences::GetDefaultUserPreferences();
        auto settings = GetDefaultFormatCodeSettings("\n");
        auto format = GetFormatContext(settings);
        LanguageServiceHost host;
        TextChangesContext changesContext {host, format, preferences};
        RefactorContext request;
        request.context = context.get();
        request.textChangesContext = &changesContext;
        request.span = positions;
        request.kind = action.action.kind;
        const auto edits = api_.getEditsForRefactor(request, action.name, action.action.name);
        ASSERT_NE(edits, nullptr);
        const auto &files = edits->GetFileTextChanges();
        ASSERT_FALSE(files.empty());
        for (size_t option = 0; option < files.size(); ++option) {
            const auto &file = files[option];
            SCOPED_TRACE(option == 0 ? "Replace selected occurrence" : "Replace all occurrences");
            ASSERT_EQ(std::filesystem::path(file.fileName).lexically_normal(), path_);
            std::string edited;
            ASSERT_NO_FATAL_FAILURE(ApplyEdits(file.textChanges, action.action.description, edited));
            if (option == 0) {
                EXPECT_TRUE(editedDocuments.insert(edited).second) << "Multiple IDE actions produce the same edit";
            }
            CheckEditedSource(edited);
        }
    }

    void ApplyEdits(std::vector<TextChange> changes, const std::string &description, std::string &edited)
    {
        ASSERT_FALSE(changes.empty());
        std::stable_sort(changes.begin(), changes.end(),
                         [](const TextChange &a, const TextChange &b) { return a.span.start < b.span.start; });
        size_t cursor = 0;
        size_t declarations = 0;
        bool replacedSelection = false;
        for (const auto &change : changes) {
            const auto begin = CodePointOffsetToByteOffset(source_, change.span.start);
            const auto finish = CodePointOffsetToByteOffset(source_, change.span.start + change.span.length);
            ASSERT_GE(begin, cursor);
            ASSERT_LE(finish, source_.size());
            if (change.span.length == 0 && !change.newText.empty()) {
                ++declarations;
                CheckInsertion(source_, scopes_, description, begin);
            }
            replacedSelection |= begin <= expression_.pos && finish >= expression_.end && change.span.length != 0;
            edited.append(source_, cursor, begin - cursor);
            edited += change.newText;
            cursor = finish;
        }
        edited.append(source_, cursor, source_.size() - cursor);
        EXPECT_GT(declarations, 0U);
        EXPECT_TRUE(replacedSelection) << edited;
    }

    void CheckEditedSource(const std::string &edited)
    {
        if (std::string_view(test_.name) == "FunctionScopeLine57Function") {
            // The extracted function must still square its input, even if the parameter is renamed.
            const std::regex squareReturn(R"(return\s+([A-Za-z_]\w*)\s*\*\s*\1\s*;)");
            EXPECT_TRUE(std::regex_search(edited, squareReturn)) << edited;
        }
        const auto updated = CreateContext(edited);
        ASSERT_NE(updated, nullptr);
        const auto after = Errors(api_, updated.get());
        std::vector<std::string> newErrors;
        std::set_difference(after.begin(), after.end(), before_.begin(), before_.end(), std::back_inserter(newErrors));
        EXPECT_TRUE(newErrors.empty()) << testing::PrintToString(newErrors);
    }

    const ExtractCase &test_;
    const std::filesystem::path &path_;
    const std::string &source_;
    TextRange expression_;
    std::vector<Scope> scopes_;
    Initializer initializer_;
    const LSPAPI &api_ = *GetImpl();
    std::multiset<std::string> before_;
};

class RefactorExtractSymbolFixtureTest : public LSPAPITests, public testing::WithParamInterface<ExtractCase> {};

TEST_P(RefactorExtractSymbolFixtureTest, ExtractSymbol)
{
    const auto &test = GetParam();
    const auto path = std::filesystem::path(LSP_EXTRACT_FIXTURE_DIR) / test.file;
    SCOPED_TRACE(path.string() + ":" + std::to_string(test.line));
    std::ifstream file(path);
    ASSERT_TRUE(file.is_open());
    const std::string source {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    const auto selection = FindFixtureSelection(test, source);
    ASSERT_TRUE(selection.has_value()) << test.selection;

    TextRange expression = *selection;
    if (!test.expression.empty()) {
        const auto offset = test.selection.find(test.expression);
        ASSERT_NE(offset, std::string_view::npos);
        expression.pos += offset;
        expression.end = expression.pos + test.expression.size();
    }
    FixtureCheck(test, path, source, expression).Run(*selection);
}

INSTANTIATE_TEST_SUITE_P(Fixtures, RefactorExtractSymbolFixtureTest, testing::ValuesIn(CASES),
                         [](const testing::TestParamInfo<ExtractCase> &info) { return info.param.name; });

}  // namespace
