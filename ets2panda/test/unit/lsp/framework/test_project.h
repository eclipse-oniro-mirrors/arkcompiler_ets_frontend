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

#ifndef ES2PANDA_TEST_UNIT_LSP_FRAMEWORK_TEST_PROJECT_H
#define ES2PANDA_TEST_UNIT_LSP_FRAMEWORK_TEST_PROJECT_H

#include <cstddef>
#include <string>
#include "lsp/include/internal_api.h"

namespace ark::es2panda::lsp::test {
class TestProject {
public:
    TestProject(std::string fileName, std::string source);
    ~TestProject();
    TestProject(const TestProject &) = delete;
    TestProject &operator=(const TestProject &) = delete;

    const std::string &FileName() const;
    es2panda_Context *Context() const;
    es2panda_ContextState State() const;
    size_t CodePointOffset(size_t byteOffset) const;

private:
    std::string fileName_;
    std::string source_;
    Initializer initializer_;
    es2panda_Context *context_;
};
}  // namespace ark::es2panda::lsp::test

#endif
