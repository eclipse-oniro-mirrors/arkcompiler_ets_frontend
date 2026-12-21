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

'use static'

export interface I {
    name: string;
    area(): number;
    perimeter(): number;
}

export abstract class A implements I {
    name: string = "";

    public area(): number {
        return 0;
    }
}

export abstract class B implements I {
    name: string = "";
}

export class C extends A {
    public perimeter(): number {
        return 0;
    }
}

export abstract class D implements I {
    public perimeter(): number {
        return 1;
    }
}

// Same-name static members do not satisfy the instance interface contract:
// the missing instance members must still be completed as abstract members.
export interface IStatic {
    compute(): number;
    limit: number;
}

export abstract class StaticShadow implements IStatic {
    static limit: number = 0;

    static compute(): number {
        return 0;
    }
}

// User-declared interface accessors must be completed as abstract accessors.
export interface IAccessor {
    get value(): number;
    set value(value: number);
}

export abstract class MissingAccessor implements IAccessor {
    public tag(): string {
        return "a";
    }
}

// Default interface methods carry their own implementation: implementors
// inherit them, so they must not be completed as abstract members.
export interface IDefault {
    defaulted(): number {
        return 1;
    }

    required(): number;
}

export abstract class MissingDefault implements IDefault {
}

export interface BoxLike<T> {
    getItem(): T;
    item: T;
}

export interface SizedBox<U> extends BoxLike<U> {
    size(): number;
}

export abstract class GenericCompletion implements SizedBox<number> {
}

export interface IRequires {
    tick(): number;
}

export interface IProvides {
    tick(): number {
        return 1;
    }
}

export abstract class AbstractDefaultSibling implements IRequires, IProvides {
}

export class ConcreteDefaultSibling implements IRequires, IProvides {
}

export interface IFieldBase {
    mixed: number;
}

export interface IAccessorChild extends IFieldBase {
    get mixed(): number;
    set mixed(value: number);
}

export abstract class MixedKindCompletion implements IAccessorChild {
}
