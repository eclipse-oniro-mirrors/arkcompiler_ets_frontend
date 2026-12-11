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

#include <cstdlib>
#include <iostream>
#include <string>

#include "libarkbase/os/filesystem.h"
#include "public/es2panda_lib.h"

extern "C" void decl_dump_test_AfterCheck(es2panda_Context *context)
{
    const auto *impl = es2panda_GetImpl(ES2PANDA_LIB_VERSION);
    const auto outputDir = ark::os::GetAbsolutePath(".");
    for (const auto *name : {"Greet.d.ats", "Greet.d.ets"}) {
        const std::string path = outputDir + "/" + name;
        if (impl == nullptr || impl->GenerateStaticDeclarationsFromContext(context, path.c_str()) != 0) {
            std::cerr << "Failed to generate declaration: " << path << std::endl;
            std::exit(EXIT_FAILURE);
        }
    }
}
