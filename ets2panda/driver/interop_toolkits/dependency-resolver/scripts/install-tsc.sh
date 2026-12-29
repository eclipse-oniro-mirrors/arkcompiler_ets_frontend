#!/bin/bash
# Copyright (c) 2026 Huawei Device Co., Ltd.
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

# Install ohos-typescript (built from the OpenHarmony third_party_typescript
# sources) as the "ohos-typescript" module into node_modules. The stock
# "typescript" module is left untouched so that the upstream tsc remains
# the build tool of this package.

set -e

# Check if a root directory parameter is provided, default to the current directory if not
ROOT_DIR="${1:-$(pwd)}"

# Clone the repository and checkout the current Git branch
TYPESCRIPT_REPO="https://gitcode.com/openharmony/third_party_typescript.git"  # Replace with your correct Typescript repository URL
CURRENT_BRANCH="master" # fetch from master

# Define the third_party directory
THIRD_PARTY_DIR="$ROOT_DIR/third_party"
TYPESCRIPT_ROOT_DIR="$THIRD_PARTY_DIR/typescript"  # Set the directory to 'typescript' inside 'third_party'

# Prefer the third_party/typescript sources of the local OpenHarmony
# checkout (the same origin the GN build packs); fall back to cloning the
# repository when the package is developed standalone.
LOCAL_TYPESCRIPT_DIR="$ROOT_DIR/../../../../../../third_party/typescript"
if [ -d "$LOCAL_TYPESCRIPT_DIR" ]; then
    echo "Using local OpenHarmony checkout: $LOCAL_TYPESCRIPT_DIR"
    TYPESCRIPT_SOURCE_DIR="$LOCAL_TYPESCRIPT_DIR"
else
    # Clone the repository if it doesn't exist, or fetch the latest changes
    if [ -d "$TYPESCRIPT_ROOT_DIR" ]; then
        echo "Directory $TYPESCRIPT_ROOT_DIR exists, removing..."
        rm -rf "$TYPESCRIPT_ROOT_DIR"
    fi
    echo "Cloning the TypeScript repository, tag: $CURRENT_BRANCH"
    mkdir -p "$THIRD_PARTY_DIR"
    git clone --depth 1 --branch "$CURRENT_BRANCH" "$TYPESCRIPT_REPO" "$TYPESCRIPT_ROOT_DIR"
    TYPESCRIPT_SOURCE_DIR="$TYPESCRIPT_ROOT_DIR"
fi

old_work_dir=$(pwd)
echo "-----------------------------start building typescript-----------------------------"

# Pack the TypeScript sources in a temporary directory so that the sources
# (in particular the local OpenHarmony checkout) stay untouched.
PACK_DIR="$THIRD_PARTY_DIR/tsc_pack"
target_files=("lib" "bin" "package.json" "LICENSE" "LICENSE.txt" "README.md" "README.OpenSource" "SECURITY.md" "ThirdPartyNoticeText.txt")
[ -n "$PACK_DIR" ] && rm -rf "$PACK_DIR" && mkdir -p "$PACK_DIR"
for file in "${target_files[@]}"; do
    if [ -e "$TYPESCRIPT_SOURCE_DIR/$file" ]; then
        cp -rP "$TYPESCRIPT_SOURCE_DIR/$file" "$PACK_DIR/"
    fi
done

pushd "$PACK_DIR" > /dev/null
    package_name=$(npm pack | grep "ohos-typescript")
    echo "$package_name"
popd > /dev/null
echo "-----------------------------end building typescript-----------------------------"

cd "$old_work_dir"
target_dir="$ROOT_DIR/node_modules/ohos-typescript"

echo "Install $package_name as $target_dir"

mkdir -p "$ROOT_DIR/node_modules"
tar -xzf "$PACK_DIR/$package_name" -C "$ROOT_DIR/node_modules"
if [ -d "$target_dir" ]; then
    rm -r "$target_dir"
fi
mv "$ROOT_DIR/node_modules/package" "$target_dir"

if [ -d "$THIRD_PARTY_DIR" ]; then
    echo "Clean $THIRD_PARTY_DIR..."
    rm -rf "$THIRD_PARTY_DIR"
fi
echo "------------------------------------finished-------------------------------------"
