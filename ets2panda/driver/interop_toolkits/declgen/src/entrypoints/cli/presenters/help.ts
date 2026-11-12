/*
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

import { cliVersion } from '../version';

const EXIT_CODES = `Exit codes:
  0  success (source warnings do not fail the run)
  1  source error: an input could not be parsed or generated
  2  usage error: the command line itself is wrong
  3  configuration, environment or internal error`;

export type HelpStream = 'stdout' | 'stderr';

export function printRootHelp(stream: HelpStream = 'stdout'): void {
  printTo(
    stream,
    `interop-decl ${cliVersion()}
Command line tools for generating interop declarations between
ArkTS-Dyn and ArkTS-Sta.

Usage:
  interop-decl <command> [arguments]

Commands:
  gen        Generate declarations from one module's interop configuration
  add        Add files to module interop configurations
  clean      Remove generated state by target (cache)

Global options:
  -h, --help         Print help
  -V, --version      Print the version
  -v, --verbose      More diagnostics on stderr (repeatable)
  -q, --quiet        Print only errors
      --dry-run      Print intended actions without writing
  @<argfile>         Read arguments from a file (javac/gcc convention)

Run 'interop-decl <command> --help' for command help.

${EXIT_CODES}`,
  );
}

export function printGenHelp(): void {
  console.log(`Usage:
  interop-decl gen <entry-module> [options]

Arguments:
  entry-module             Configuration-root module name or package name (required)

Options:
      --project-dir <dir>   Project root directory (default: the current directory)
      --product <name>      Product configuration to use (default: default)
      --target <name>       Target to generate for (default: all targets)
      --diagnostic <rule>   Severity override: <level>=<spec>, e.g. error=interop-tags (repeatable)
      --warnings-as-errors  Promote all native warnings to errors

Generation reads the project interop configuration and the configurations of
the entry module and its reachable dependencies. These configurations select
the actual source entry modules and files. No configuration is modified.
Use interop-decl add to manage configured files.

${EXIT_CODES}`);
}

export function printAddHelp(): void {
  console.log(`Usage:
  interop-decl add --file <path> [--file <path>...] [options]

Options:
      --file <path>         File to add; required and repeatable
      --generate            Generate declarations from the input files after updating configuration
      --entry-module <name> Module whose interop configuration receives every file
      --project-dir <dir>   Project root directory (default: the current directory)
      --product <name>      Product configuration to use (default: default)
      --target <name>       Target to generate for (default: all targets)

By default, each file is written to its owning module's interop-config.json5.
With --entry-module, own files are source entries and other files are dependency
entries in the selected module's configuration.
The --generate option uses the same generation flow as interop-decl gen, but
always generates from the input files. --entry-module changes only the
configuration destination; it does not select generation entries.

${EXIT_CODES}`);
}

export function printCleanHelp(): void {
  console.log(`Usage:
  interop-decl clean cache [options]

Options:
      --project-dir <dir>   Project root directory (default: the current directory)

Targets:
  cache                    Remove the declgen cache directory

${EXIT_CODES}`);
}

function printTo(stream: HelpStream, text: string): void {
  if (stream === 'stderr') {
    console.error(text);
  } else {
    console.log(text);
  }
}
