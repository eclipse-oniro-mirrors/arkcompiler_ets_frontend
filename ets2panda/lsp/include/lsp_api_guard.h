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

#ifndef ES2PANDA_LSP_INCLUDE_LSP_API_GUARD_H
#define ES2PANDA_LSP_INCLUDE_LSP_API_GUARD_H

#include <exception>
#include <utility>
#include "api.h"
#include "libarkbase/utils/logger.h"

namespace ark::es2panda::lsp {

template <typename Ret>
inline Ret LspExceptionFallback()
{
    return Ret {};
}

template <>
inline TextSpan LspExceptionFallback<TextSpan>()
{
    return TextSpan(0, 0);
}

template <>
inline TokenTypeInfo LspExceptionFallback<TokenTypeInfo>()
{
    return TokenTypeInfo("", "");
}

template <>
inline LineAndCharacter LspExceptionFallback<LineAndCharacter>()
{
    return LineAndCharacter(0, 0);
}

template <>
inline RenameInfoType LspExceptionFallback<RenameInfoType>()
{
    return RenameInfoFailure(false, "You cannot rename this element.");
}

template <>
inline FormatContext LspExceptionFallback<FormatContext>()
{
    FormatCodeSettings settings {};
    RulesMap rules {};
    return FormatContext(settings, rules);
}

template <>
inline int LspExceptionFallback<int>()
{
    return -1;
}

template <auto Fn, typename Sig = decltype(Fn)>
struct LspApiGuard;

template <auto Fn, typename Ret, typename... Args>
struct LspApiGuard<Fn, Ret (*)(Args...)> {
    static Ret Invoke(Args... args)
    {
        try {
            return Fn(std::forward<Args>(args)...);
        } catch (const std::exception &e) {
#if defined(_MSC_VER)
            const char *apiSig = __FUNCSIG__;
#else
            const char *apiSig = __PRETTY_FUNCTION__;
#endif
            LOG(ERROR, ES2PANDA) << "Unhandled std::exception in " << apiSig << ": " << e.what();
            return LspExceptionFallback<Ret>();
        } catch (...) {
#if defined(_MSC_VER)
            const char *apiSig = __FUNCSIG__;
#else
            const char *apiSig = __PRETTY_FUNCTION__;
#endif
            LOG(ERROR, ES2PANDA) << "Unhandled unknown exception in " << apiSig;
            return LspExceptionFallback<Ret>();
        }
    }
};

template <auto Fn, typename... Args>
struct LspApiGuard<Fn, void (*)(Args...)> {
    static void Invoke(Args... args)
    {
        try {
            Fn(std::forward<Args>(args)...);
        } catch (const std::exception &e) {
#if defined(_MSC_VER)
            const char *apiSig = __FUNCSIG__;
#else
            const char *apiSig = __PRETTY_FUNCTION__;
#endif
            LOG(ERROR, ES2PANDA) << "Unhandled std::exception in " << apiSig << ": " << e.what();
        } catch (...) {
#if defined(_MSC_VER)
            const char *apiSig = __FUNCSIG__;
#else
            const char *apiSig = __PRETTY_FUNCTION__;
#endif
            LOG(ERROR, ES2PANDA) << "Unhandled unknown exception in " << apiSig;
        }
    }
};

}  // namespace ark::es2panda::lsp

#endif
