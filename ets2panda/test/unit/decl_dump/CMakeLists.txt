# Copyright (c) 2024-2026 Huawei Device Co., Ltd.
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

set(DECL_DUMP_CONFIG ${CMAKE_CURRENT_BINARY_DIR}/arktsconfig.json)
set(DECL_DUMP_OUTPUT_DIR ${CMAKE_CURRENT_BINARY_DIR}/decl_dump)
configure_file(${CMAKE_CURRENT_SOURCE_DIR}/basic/arktsconfig.in.json ${DECL_DUMP_CONFIG})
file(MAKE_DIRECTORY ${DECL_DUMP_OUTPUT_DIR})

foreach(ext IN ITEMS ats ets)
    set(USE_STATIC_DIRECTIVE "")
    if(ext STREQUAL "ets")
        set(USE_STATIC_DIRECTIVE "'use static'\n")
    endif()
    configure_file(basic/Greet-expected.txt.in Greet.d.${ext}-expected.txt @ONLY)
endforeach()

panda_frontend_add_library(decl_dump_test SHARED decl_dump_test.cpp)
panda_target_include_directories(decl_dump_test
    PRIVATE ${ES2PANDA_PATH} ${OUTPUT_DIR} ${CMAKE_BINARY_DIR})
panda_target_link_libraries(decl_dump_test es2panda-public)
panda_add_sanitizers(TARGET decl_dump_test SANITIZERS ${PANDA_SANITIZERS_LIST})

add_custom_target(decl-dump-test
    WORKING_DIRECTORY ${DECL_DUMP_OUTPUT_DIR}
    COMMAND ${CMAKE_COMMAND} -E remove -f Greet.d.ats Greet.d.ets
    COMMAND ${CMAKE_COMMAND} -E env
        LD_LIBRARY_PATH=${CMAKE_LIBRARY_OUTPUT_DIRECTORY} ${PANDA_RUN_PREFIX}
        $<TARGET_FILE:es2panda> --plugins=decl_dump_test --simultaneous --extension=ats --ets-unnamed
        --arktsconfig=${DECL_DUMP_CONFIG} --exit-after-phase=plugins-after-check
        ${CMAKE_CURRENT_SOURCE_DIR}/basic/Greet.ats
    COMMAND ${CMAKE_COMMAND} -E compare_files Greet.d.ats ${CMAKE_CURRENT_BINARY_DIR}/Greet.d.ats-expected.txt
    COMMAND ${CMAKE_COMMAND} -E compare_files Greet.d.ets ${CMAKE_CURRENT_BINARY_DIR}/Greet.d.ets-expected.txt
    DEPENDS decl_dump_test es2panda
    VERBATIM
)
add_dependencies(es2panda_tests decl-dump-test)
