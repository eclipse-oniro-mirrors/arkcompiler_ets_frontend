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

export interface Mes {
  id: int;
  name: string;
  isAdmin: boolean;
}

export enum Color {
  red,
  yellow,
  blue,
  black
}

type directVars = 'Up' | 'Down' | 'Left' | 'Right'; // Method 'Up' | 'Down' | 'Left' | 'Right' : error
const C_i1: I = { a: 1 }; // Variable { a: 1 } : auto
let arrVar: Array<int> = [1, 2, 3]; // Constant arrVar: Array<int> = [1, 2, 3] <all>
const longVar: long = 203; // Method 203 : auto
let floatVar: float = 1.2e3f; // Constant 1.2e3f : auto
const bigintVar: bigint = 9007199254740991n; // Constant 9007199254740991n; : error
let lxl = (longVar - 1) * longVar; // Method (longVar - 1) * longVar : auto

export class TestClass {

  C_n101:int = 101; // Constant 101 -> class 'TestClass'
  C_shortVar: short = 202;  // Constant 202 -> global scope
  C_strVar: string = 123 - 100 + 'abc'; // Method 123 - 100 + 'abc' -> class 'TestClass'
  C_boolVar: boolean = true; // Method true -> global scope <all>
  C_emptyArr: Array<float> = []; // Constant [] -> class 'TestClass'
  C_arrVar: Array<int> = [1, 2, 3]; // unused
  C_tupleVar: Array<int|string|boolean> = [1, 'string', true]; // Method [1, 'string', true] -> class 'TestClass'
  C_user: Mes = { id: 1, name: "jack", isAdmin: true }; // Constant { id: 1, name: "jack", isAdmin: true } -> global scope
  C_regVar: RegExp = new RegExp("abc"); // Method new RegExp("abc") -> global scope
  C_nullValue:null = null; // Constant null -> class 'TestClass'
  C_undefinedValue:undefined = undefined; // Method undefined : error
  C_sysNum:int = 0b1110 + 0o765 - 0xFE; // Constant 0b1110 + 0o765 - 0xFE -> global scope
  C_intvar_plus1:int = 1;
  C_mixVar:int = /**/ this.C_intvar_plus1 + 2; // Constant this.C_intvar_plus1 + 2 : auto
  C_fdf:double = this.C_shortVar / (this.C_shortVar + 1); // Method this.C_shortVar / (this.C_shortVar + 1) : auto
  C_skipVar: directVars = 'Up'; // Method 'Up' -> global scope
  C_colorVar: Color = Color.yellow; // Constant Color.yellow -> class 'TestClass'
  C_partWord:string = "ArkTS"; Words:string = `Hello, ${this.C_partWord}!`; // Method `Hello, ${this.C_partWord}!` : auto
  C_ChinaChar: char = c'她'; // Constant c'她' -> global scope
  C_ChinaStr1: string = "他看她"; // Method "他看她" -> class 'TestClass'

  constructor(intVar: int) {
    // this. = intVar;
  }

  TestMethod(a: int, b: int): void {
    let /*start*/c = a + b;
    let d = c * c/*end*/; // Method start-end : error
    const C_intVar: int = 201; // Method const C_intVar: int = 201; -> global scope
    let C_intxint = C_intVar * C_intVar; // Method C_intVar * C_intVar -> class 'TestClass'
    const C_doubleVar: double = 6 + 3 - 9 * 1 / 2; // Constant 6 + 3 - 9 * 1 / 2 -> class 'TestClass'
    let C_ChinaStr2: string = '她看他'; // Constant '她看他' -> global scope
  }

}

/* 下方函数仅作调试定位使用，无实际测试意义，请报持其为本文件最底部！*/
export function PositionFunc_plus2() :void{}