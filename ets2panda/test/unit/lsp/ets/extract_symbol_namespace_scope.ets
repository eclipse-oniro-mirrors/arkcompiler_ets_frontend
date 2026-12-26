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

import { PositionFunc_plus2 as hilog } from './extract_symbol_class_scope';

export interface I { a: int | float | double }

export interface Mes {
  id: int;
  name: string;
  isAdmin: boolean;
}

let i0: I = { a: 0 }; // Variable { a: 0 } : auto
let i1: I = { a: 1 }; // Variable { a: 1 } <only>
let i2: I = { a: 2 }; // Variable { a: 2 } <all>
const /*A*/Npro = 1,
  /*B*/Nbak = /*start*/Npro + 1/*end*/; // Constant start-end : auto

namespace A {

  export enum Color {
    red,
    yellow,
    blue,
    black
  }

  function A_Func1() {}

  const /*A*/A_Npro = 1,
    /*B*/A_Nbak = /*start*/A_Npro + 1/*end*/; // Constant start-end : auto
  let A_i1: I = { a: 1 }; // Variable { a: 1 } : auto
  let A_i2: I = { a: 2 }; // unused
  let A_n101 = 101; // Constant 101 -> global scope <all>
  const A_intVar: int = 201; // Method const A_intVar: int = 201; -> namespace 'A'
  let A_shortVar: short = 202;  // Constant 202 -> global scope
  let A_longVar: long = 203;// Method 203 -> global scope
  let A_strVar: string = 123 - 100 + 'abc'; // Constant 123 - 100 + 'abc' -> global scope
  let A_doubleVar: double = 6 + 3 - 9 * 1 / 2; // Method 6 + 3 - 9 * 1 / 2 -> global scope
  let A_floatVar: float = 1.2e3f; // Constant 1.2e3f -> enclosing scope
  let A_boolVar: boolean = true; // Method = true : error
  let A_bigintVar: bigint = 9007199254740991n; // Constant 9007199254740991n; : error
  let A_emptyArr: Array<float> = []; // Method let A_emptyArr: Array<float> = []; -> namespace 'A' <only>
  let A_arrVar: Array<int> = [1, 2, 3]; // Constant A_arrVar: Array<int> = [1, 2, 3] -> global scope <all>
  let A_tupleVar: Array<int|string|boolean> = [1, 'string', true]; // Method [1, 'string', true] -> namespace 'A'
  let A_user: Mes = { id: 1, name: "jack", isAdmin: true }; // Constant { id: 1, name: "jack", isAdmin: true } -> global scope
  let A_regVar: RegExp = new RegExp("abc"); // Method new RegExp("abc") -> namespace 'A'
  let A_nullValue = null; // Constant null -> enclosing scope <only>
  let A_undefinedValue = undefined; // Method undefined : error
  let A_sysNum = 0b1110 + 0o765 - 0xFE; // Constant 0b1110 + 0o765 - 0xFE -> enclosing scope
  const A_intxint = A_intVar * A_intVar; // Method A_intVar * A_intVar -> global scope
  let A_intvar_plus1 = 1, A_mixVar = /**/ A_intvar_plus1 + 2; // Constant A_intvar_plus1 + 2 : auto
  let A_fdf = A_shortVar / (A_shortVar + 1); // Method A_shortVar / (A_shortVar + 1) -> namespace 'A'
  type A_directVars = 'Up' | 'Down' | 'Left' | 'Right'; // Constant 'Up' | 'Down' | 'Left' | 'Right' : error
  const A_skipVar: A_directVars = 'Up'; // Method 'Up' -> namespace 'A'
  let A_colorVar: Color = Color.yellow; // Constant Color.yellow : auto
  let A_partWord = "ArkTS"; let Words = `Hello, ${A_partWord}!`; // Method `Hello, ${A_partWord}!` -> namespace 'A'
  let A_ChinaChar: char = c'她'; // Constant c'她' -> global scope
  let A_ChinaStr1: string = "他看她"; // Method "他看她" -> namespace 'A'
  let A_ChinaStr2: string = '她看他'; // Constant '她看他' -> enclosing scope

  export namespace B {

    function B_Func1(): void {
      let x = 2;
      /*start*/
      let y = 5;
      let z = A_n101;
      x = y;
      A_Func1();/*end*/ // Method start-end -> namespace 'A'
    }

    let B_i2: I = { a: 2 } // unused
    let B_n101: int = 101; // unused
    const B_intVar: int = 301; // Constant const B_intVar: int = 301; -> global scope
    let B_shortVar: short = 302; // Method 302 -> namespace 'A'
    let B_longVar: long = 303; // Constant 303 -> global scope
    let B_strVar: string = 123 - 23 + 'abc'; // Method 123 - 23 + 'abc' -> namespace 'B'
    let B_doubleVar: double = 3 + 6 - 9 * 1 / 2; // Constant 3 + 6 - 9 * 1 / 2 -> namespace 'A'
    let B_floatVar: float = 1.5e3f; // Method 1.5e3f -> global scope
    let B_boolVar: boolean = true; // Constant = true : error
    let B_bigintVar: bigint = 9007199254740991n; // Method 9007199254740991n; : error
    let B_emptyArr: Array<float> = []; // Constant B_emptyArr: Array<float> = [] -> global scope <all>
    let B_arrVar: Array<int> = [1, 2, 3]; // unused
    let B_tupleVar: Array<int|string|boolean> = [2, 'str', false]; // Constant [2, 'str', false] -> namespace 'A'
    let B_user: Mes = { id: 2, name: "rose", isAdmin: false }; // Method { id: 2, name: "rose", isAdmin: false } -> namespace 'A'
    let B_regVar: RegExp = new RegExp("cba"); // Constant new RegExp("cba") -> namespace 'A'
    let B_nullValue: null = null; // Method null -> namespace 'B'
    let B_undefinedValue:undefined = undefined; // Constant undefined : error
    let B_sysNum: int  = 0b1010 + 0o755 - 0xFF; // Method 0b1010 + 0o755 - 0xFF -> global scope
    const B_intxint: int  = B_intVar * B_intVar; // Constant B_intVar * B_intVar : auto
    let B_intvar_plus1: int = 1, B_mixVar: int  = /**/ B_intvar_plus1 + 2; // Method B_intvar_plus1 + 2 -> global scope
    let B_fdf:double = B_shortVar / (B_shortVar + 1); // Constant B_shortVar / (B_shortVar + 1) : auto
    type B_directVars = 'Up' | 'Down' | 'Left' | 'Right'; // Method 'Up' | 'Down' | 'Left' | 'Right' : error
    const B_skipVar: B_directVars = 'Down'; // Constant 'Down' -> global scope
    let B_colorVar: Color = Color.black; // Method Color.black -> global scope
    let B_partWord: string = "ArkTS"; let Words: string = `Hello, ${B_partWord}!`; // Constant `Hello, ${B_partWord}!` : auto
    let B_ChinaChar: char = c'她'; // Method c'她' -> namespace 'B'
    let B_ChinaStr1: string = "他看它"; // Constant "他看它" -> namespace 'A'
    let B_ChinaStr2: string = '它看她'; // Method '它看她' -> global scope

  }

}

// const DOMAIN: int = 0x0000;
// const TAG = '[调试调优]';

/* 下方函数仅作调试定位使用，无实际测试意义，请报持其为本文件最底部！*/
export function PositionFunc() :void{}