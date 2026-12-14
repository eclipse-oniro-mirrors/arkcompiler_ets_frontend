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

#include "test_project.h"

#include <utility>
#include "lsp/include/lsp_utils.h"

namespace ark::es2panda::lsp::test {
TestProject::TestProject(std::string fileName, std::string source)
    : fileName_(std::move(fileName)),
      source_(std::move(source)),
      context_(initializer_.CreateContext(fileName_.c_str(), ES2PANDA_STATE_CHECKED, source_.c_str()))
{
}

TestProject::~TestProject()
{
    if (context_ != nullptr) {
        initializer_.DestroyContext(context_);
    }
}

const std::string &TestProject::FileName() const
{
    return fileName_;
}

es2panda_Context *TestProject::Context() const
{
    return context_;
}

es2panda_ContextState TestProject::State() const
{
    return es2panda_GetImpl(ES2PANDA_LIB_VERSION)->ContextState(context_);
}

size_t TestProject::CodePointOffset(size_t byteOffset) const
{
    return ByteOffsetToCodePointOffset(source_, byteOffset);
}
}  // namespace ark::es2panda::lsp::test
