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

#ifndef ES2PANDA_TEST_DECLGEN_PROJECT_FIXTURE_H
#define ES2PANDA_TEST_DECLGEN_PROJECT_FIXTURE_H

#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "public/es2panda_lib.h"
#include "test/unit/import_path_manager/module_project_test.h"

namespace ark::es2panda::test {

struct DeclOutput {
    std::string source;
    std::string declaration;
    std::string glue;
};

class DeclgenProjectTest : public ark::es2panda::util::test::ModuleProjectTest {
protected:
    void CloseSession()
    {
        if (generator_ != nullptr) {
            api_->DestroyTsDeclgen(generator_);
            generator_ = nullptr;
        }
        if (context_ != nullptr) {
            api_->DestroyContext(context_);
            context_ = nullptr;
        }
        if (config_ != nullptr) {
            api_->DestroyConfig(config_);
            config_ = nullptr;
            api_->MemFinalize();
        }
    }

    void TearDown() override
    {
        CloseSession();
        ModuleProjectTest::TearDown();
    }

    void Parse(const std::vector<std::string> &sources)
    {
        ASSERT_NE(api_, nullptr);
        ASSERT_FALSE(sources.empty());
        const bool simultaneous = sources.size() > 1;
        const char *args[] = {ES2PANDA_BIN_PATH, "--extension=ats", "--ets-unnamed", "--simultaneous"};
        config_ = api_->CreateConfig(simultaneous ? std::size(args) : std::size(args) - 1, args);
        ASSERT_NE(config_, nullptr);
        std::vector<const char *> inputs;
        for (const auto &source : sources) {
            inputs.push_back(source.c_str());
        }
        context_ = simultaneous ? api_->CreateContextSimultaneousMode(config_, inputs.size(), inputs.data())
                                : api_->CreateContextFromFile(config_, inputs.front());
        ASSERT_NE(context_, nullptr);
        api_->ProceedToState(context_, ES2PANDA_STATE_PARSED);
        ASSERT_EQ(api_->ContextState(context_), ES2PANDA_STATE_PARSED) << api_->GetAllErrorMessages(context_);
    }

    void Create(const std::vector<DeclOutput> &outputs, bool isolated = false, bool exportAll = false,
                bool annotations = true)
    {
        std::vector<const char *> sources;
        std::vector<const char *> declarations;
        std::vector<const char *> glue;
        for (const auto &output : outputs) {
            sources.push_back(output.source.c_str());
            declarations.push_back(output.declaration.c_str());
            glue.push_back(output.glue.c_str());
        }
        generator_ = api_->CreateTsDeclgen(context_, sources.size(), sources.data(), declarations.data(), glue.data(),
                                           exportAll, isolated, nullptr, annotations);
    }

    void Check()
    {
        api_->ProceedToState(context_, ES2PANDA_STATE_CHECKED);
        ASSERT_EQ(api_->ContextState(context_), ES2PANDA_STATE_CHECKED) << api_->GetAllErrorMessages(context_);
    }

    void Generate()
    {
        ASSERT_NE(generator_, nullptr);
        ASSERT_EQ(api_->GenerateTsDeclarationsAfterParsed(generator_), 0);
        ASSERT_NO_FATAL_FAILURE(Check());
        ASSERT_EQ(api_->GenerateTsDeclarationsAfterCheck(generator_), 0);
    }

    std::string Read(const std::string &path)
    {
        std::ifstream input(path);
        EXPECT_TRUE(input.is_open()) << path;
        return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
    }

    DeclOutput Output(std::string_view source, std::string_view name)
    {
        const auto prefix = Path(name).string();
        return {Path(source).string(), prefix + ".d.ets", prefix + ".ts"};
    }

    const es2panda_Impl *api_ = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    es2panda_Config *config_ = nullptr;
    es2panda_Context *context_ = nullptr;
    es2panda_TsDeclgen *generator_ = nullptr;
};

}  // namespace ark::es2panda::test

#endif
