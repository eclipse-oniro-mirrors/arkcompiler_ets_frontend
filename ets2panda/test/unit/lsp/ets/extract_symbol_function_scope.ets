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

interface I { a: int | float | double }

interface Mes {
  id: int;
  name: string;
  isAdmin: boolean;
}

enum Color {
  red,
  yellow,
  blue,
  black
}

type directVars = 'Up' | 'Down' | 'Left' | 'Right'; // Constant 'Up' | 'Down' | 'Left' | 'Right' : error

export function TestFunction(params: number) :void{

  const /*A*/F_Npro = 1,
    /*B*/F_Nbak = /*start*/F_Npro + 1/*end*/; // Constant start-end : auto
  let F_i1: I = { a: 1 }; // Variable { a: 1 } : auto
  let F_n101 = 101; // Constant 101 -> global scope <all>
  const F_intVar: int = 201; // Method const F_intVar: int = 201; : auto
  let F_shortVar: short = 202;  // Constant 202 -> global scope
  let F_longVar: long = 203;// Method 203 : auto
  let F_strVar: string = 123 - 100 + 'abc'; // Constant 123 - 100 + 'abc' -> enclosing scope
  let F_doubleVar: double = 6 + 3 - 9 * 1 / 2; // Method 6 + 3 - 9 * 1 / 2 : auto
  let F_floatVar: float = 1.2e3f; // Constant 1.2e3f -> enclosing scope
  let F_boolVar: boolean = true; // Method true : auto <all>
  let F_bigintVar: bigint = 9007199254740991n; // Constant 9007199254740991n; : error
  let F_emptyArr: Array<float> = []; // Method let F_emptyArr: Array<float> = []; <only>
  let F_arrVar: Array<int> = [1, 2, 3]; // Constant F_arrVar: Array<int> = [1, 2, 3] -> global scope <all>
  let F_tupleVar: Array<int|string|boolean> = [1, 'string', true]; // Method [1, 'string', true] : auto
  let F_user: Mes = { id: 1, name: "jack", isAdmin: true }; // Constant { id: 1, name: "jack", isAdmin: true } -> global scope
  let F_regVar: RegExp = new RegExp("abc"); // Method new RegExp("abc") : auto
  let F_nullValue = null; // Constant null -> enclosing scope <only>
  let F_undefinedValue = undefined; // Method undefined : error
  let F_sysNum = 0b1110 + 0o765 - 0xFE; // Constant 0b1110 + 0o765 - 0xFE -> enclosing scope
  const F_intxint = F_intVar * F_intVar; // Method F_intVar * F_intVar : auto
  let F_intvar_plus1 = 1, F_mixVar = /**/ F_intvar_plus1 + 2; // Constant F_intvar_plus1 + 2 : auto
  let F_fdf = F_shortVar / (F_shortVar + 1); // Method F_shortVar / (F_shortVar + 1) : auto
  const F_skipVar: directVars = 'Up'; // Method 'Up' : auto
  let F_colorVar: Color = Color.yellow; // Constant Color.yellow -> global scope
  let F_partWord = "ArkTS"; let Words = `Hello, ${F_partWord}!`; // Method `Hello, ${F_partWord}!` : auto
  let F_ChinaChar: char = c'她'; // Constant c'她' -> global scope
  let F_ChinaStr1: string = "他看她"; // Method "他看她" : auto
  let F_ChinaStr2: string = '她看他'; // Constant '她看他' -> enclosing scope

  let TestLambda  = () => {

    let FF_n101 = 101; // unused
    const FF_intVar: int = 301; // Constant const FF_intVar: int = 301; -> enclosing scope
    let FF_shortVar: short = 302; // Method 302 : auto
    let FF_longVar: long = 303; // Constant 303 -> global scope
    let FF_strVar: string = 123 - 23 + 'abc'; // Method 123 - 23 + 'abc' : auto
    let FF_doubleVar: double = 3 + 6 - 9 * 1 / 2; // Constant 3 + 6 - 9 * 1 / 2 -> function 'TestFunction'
    let FF_floatVar: float = 1.5e3f; // Method 1.5e3f : auto
    let FF_boolVar: boolean = true; // unused
    let FF_bigintVar: bigint = 9007199254740991n; // Method 9007199254740991n; : error
    let FF_emptyArr: Array<float> = []; // Constant FF_emptyArr: Array<float> = [] -> global scope <all>
    let FF_arrVar: Array<int> = [1, 2, 3]; // unused
    let FF_tupleVar: Array<int|string|boolean> = [2, 'str', false]; // Constant [2, 'str', false] -> function 'TestFunction'
    let FF_user: Mes = { id: 2, name: "rose", isAdmin: false }; // Method { id: 2, name: "rose", isAdmin: false } : auto
    let FF_regVar: RegExp = new RegExp("cba"); // Constant new RegExp("cba") -> enclosing scope
    let FF_nullValue = null; // Method null <all>
    let FF_undefinedValue = undefined; // Constant undefined : error
    let FF_sysNum = 0b1010 + 0o755 - 0xFF; // Method 0b1010 + 0o755 - 0xFF : auto
    const FF_intxint = FF_intVar * FF_intVar; // Constant FF_intVar * FF_intVar : auto
    let FF_intvar_plus1 = 1, FF_mixVar = /**/ FF_intvar_plus1 + 2; // Method FF_intvar_plus1 + 2 : auto
    let FF_fdf = FF_shortVar / (FF_shortVar + 1); // Constant FF_shortVar / (FF_shortVar + 1) : auto
    const FF_skipVar: directVars = 'Down'; // Constant 'Down' -> function 'TestFunction'
    let FF_colorVar: Color = Color.black; // Method Color.black : auto
    let FF_partWord = "ArkTS"; let Words = `Hello, ${FF_partWord}!`; // Constant `Hello, ${FF_partWord}!` : auto
    let FF_ChinaChar: char = c'她'; // Method c'她' : auto
    let FF_ChinaStr1: string = "他看它"; // Constant "他看它" -> global scope
    let FF_ChinaStr2: string = '它看她'; // Method '它看她' : auto

  }

}

/* 下方函数仅作调试定位使用，无实际测试意义，请报持其为本文件最底部！*/
export function PositionFunc_plus1() :void{}