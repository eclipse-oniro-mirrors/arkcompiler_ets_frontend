#!/usr/bin/env ruby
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

# Generates the compile-context-info parsing code (options_context_info_parser.inc) from the
# TEMPLATE table below, following the lexer/scripts/keywords.rb generator convention (data
# embedded in the script). Invoked by the build via scripts/gen_context_info.sh:
# ruby gen_context_info_parser.rb <output.inc>

WRAP_COLUMN = 112

AUTO_BANNER = <<~BANNER
  /*
   * AUTO-GENERATED from the template embedded in aot/templates/gen_context_info_parser.rb.
   * DO NOT EDIT MANUALLY: change the template in the generator script; this file is
   * regenerated on every build (gn action gen_context_info_parser).
   */
BANNER

COPYRIGHT = <<~HEADER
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
HEADER

# Fixed library of validator kinds: id -> [C++ function, body lines].
# Only the kinds referenced by the template are emitted.
# Convention: validators referenced from fields return true for valid values (IsValid*).
# Each body implements the toolchain-side schema pattern quoted in its comment (the pkgName
# pattern uses lookbehind, which std::regex does not support, so the semantics are spelled out).
VALIDATOR_BODIES = {
  'moduleName' => ['IsValidModuleName', [
    'bool IsValidModuleName(const std::string &moduleName)',
    '{',
    "    // Implements the module name pattern '^[a-zA-Z][0-9a-zA-Z_.]*$' from the toolchain schema: it",
    "    // starts with a letter and contains only letters, digits, '_' and '.' -- this excludes the",
    "    // ohmurl separator '&', path separators, whitespace and control characters such as NUL.",
    '    auto isLetter = [](char ch) { return (ch >= \'a\' && ch <= \'z\') || (ch >= \'A\' && ch <= \'Z\'); };',
    '    auto isNameChar = [&isLetter](char ch) {',
    "        return isLetter(ch) || (ch >= '0' && ch <= '9') || ch == '_' || ch == '.';",
    '    };',
    '    return !moduleName.empty() && isLetter(moduleName.front()) &&',
    '        std::all_of(moduleName.begin() + 1, moduleName.end(), isNameChar);',
    '}',
  ]],
  'harPkgName' => ['IsValidHarPkgName', [
    'bool IsValidHarPkgName(const std::string &pkgName)',
    '{',
    "    // Implements the package name pattern",
    "    // '^(@(?![0-9-_])[a-z0-9-_]+(?<![-_])/)?(?![0-9-_.])[a-z0-9-_.]+(?<![-_.])$' from the toolchain",
    "    // schema: a lowercase name of [a-z0-9-._] that starts with a lowercase letter and does not end",
    "    // with '-'/'_'/'.', or a scoped \"@scope/name\" whose scope is [a-z0-9-_] with the same start and",
    "    // end rules ('_' is allowed inside both parts). The character sets exclude '&', whitespace,",
    "    // control characters such as NUL and any '/' outside the scoped form.",
    "    auto isLowerAlnum = [](char ch) { return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'); };",
    "    auto isScopeChar = [&isLowerAlnum](char ch) { return isLowerAlnum(ch) || ch == '-' || ch == '_'; };",
    "    auto isNameChar = [&isScopeChar](char ch) { return isScopeChar(ch) || ch == '.'; };",
    "    auto isNameStart = [](char ch) { return ch >= 'a' && ch <= 'z'; };",
    '    size_t nameStart = 0;',
    "    if (!pkgName.empty() && pkgName.front() == '@') {",
    "        size_t slash = pkgName.find('/');",
    "        if (slash == std::string::npos || slash < 2 || !isNameStart(pkgName[1]) ||",
    "            !isLowerAlnum(pkgName[slash - 1])) {",
    '            return false;',
    '        }',
    '        for (size_t i = 1; i < slash; i++) {',
    '            if (!isScopeChar(pkgName[i])) {',
    '                return false;',
    '            }',
    '        }',
    '        nameStart = slash + 1;',
    '    }',
    "    if (nameStart >= pkgName.size() || !isNameStart(pkgName[nameStart])) {",
    '        return false;',
    '    }',
    '    for (size_t i = nameStart + 1; i < pkgName.size(); i++) {',
    '        if (!isNameChar(pkgName[i])) {',
    '            return false;',
    '        }',
    '    }',
    '    return isLowerAlnum(pkgName.back());',
    '}',
  ]],
}.freeze

# Validators whose bodies call another validator; the dependencies are emitted as well.
# Currently no validator does.
VALIDATOR_DEPENDENCIES = {}.freeze

# The declarative template of the compile-context-info JSON fields: structure, validation
# and error messages. This is the single place to change parsing behaviour -- add or edit a
# field here and rebuild (the generated functions are declared in aot/options.h and invoked
# from ParseCompileContextInfo in aot/options.cpp; adding a field also needs those two small
# manual steps).
TEMPLATE = {
  'context' => {
    'optionsClass' => 'Options',
    'storage' => 'compilerOptions_.compileContextInfo',
    'pathMember' => 'compilerOptions_.compileContextInfoPath',
  },
  'required' => {
    'fields' => ['compileEntries', 'hspPkgNames'],
    'missingMessage' => "The input json file '{path}' is not contain compileEntries or hspPkgNames.",
    'formatMessage' => "The input json file '{path}' compileEntries or hspPkgNames format is incorrect",
  },
  'messages' => {
    'fieldWrongType' => "The input file '{path}', {field} type is incorrect.",
    'emptyKey' => "The input file '{path}', {field} contains an empty abc package name key.",
    'entryWrongType' => "The input file '{path}', {field}.{key} type is incorrect.",
    'subArrayMissingOrWrongType' => "The input file '{path}', {field}.{key}.{sub} is missing or its type is incorrect.",
    'arrayElemWrongType' => "The input file '{path}', {field}.{key}.{sub} element type is incorrect.",
    'arrayElemEmptyOrInvalid' => "The input file '{path}', {field}.{key}.{sub} element does not match the expected package name format.",
    'subStringMissingOrWrongTypeOrEmpty' => "The input file '{path}', {field}.{key}.{sub} is missing, its type is incorrect or empty.",
    'stringInvalidFormat' => "The input file '{path}', {field}.{key}.{sub} does not match the expected module name format '^[a-zA-Z][0-9a-zA-Z_.]*$'.",
    'updateVersionInfoFormat' => "The input file '{path}' updateVersionInfo format is incorrect.",
  },
  'validators' => [
    {
      'id' => 'moduleName',
      'function' => 'IsValidModuleName',
      'doc' => "A module name follows the toolchain pattern '^[a-zA-Z][0-9a-zA-Z_.]*$': it starts with a letter and"\
              " contains only letters, digits, '_' and '.'.",
    },
    {
      'id' => 'harPkgName',
      'function' => 'IsValidHarPkgName',
      'doc' => "A package name follows the toolchain pattern"\
              " '^(@(?![0-9-_])[a-z0-9-_]+(?<![-_])/)?(?![0-9-_.])[a-z0-9-_.]+(?<![-_.])$': a lowercase name,"\
              " or a scoped \"@scope/name\"; '_' is allowed inside both parts. This forbids '&', whitespace,"\
              " control characters such as NUL and any other path separator.",
    },
  ],
  'orchestrator' => {
    'function' => 'ParseCompileContextInfo',
    'paramName' => 'compileContextInfoPath',
    'steps' => [
      { 'field' => 'needModifyRecord' },
      { 'field' => 'bundleName' },
      { 'field' => 'hspPkgNames' },
      { 'call' => 'ParseCompileEntries' },
      { 'call' => 'ParseUpdateVersionInfo' },
      { 'call' => 'ParseDeduplicatedHarInfo' },
      { 'field' => 'replaceRecords', 'containsGate' => true },
    ],
  },
  'fields' => [
    {
      'name' => 'compileEntries',
      'function' => 'ParseCompileEntries',
      'type' => 'array',
      'cppType' => 'std::vector<std::string>',
      'storage' => 'compileEntries',
      'element' => { 'type' => 'string', 'invalid' => 'error' },
    },
    {
      'name' => 'hspPkgNames',
      'type' => 'array',
      'parse' => 'inline',
      'cppType' => 'std::set<std::string>',
      'storage' => 'externalPkgNames',
      'element' => { 'type' => 'string', 'invalid' => 'skip' },
    },
    {
      'name' => 'needModifyRecord',
      'type' => 'boolean',
      'parse' => 'inline',
      'storage' => 'needModifyRecord',
    },
    {
      'name' => 'bundleName',
      'type' => 'string',
      'parse' => 'inline',
      'storage' => 'bundleName',
    },
    {
      'name' => 'updateVersionInfo',
      'function' => 'ParseUpdateVersionInfo',
      'type' => 'alternatives',
      'alternatives' => [
        {
          'name' => 'updateVersionInfo',
          'type' => 'map',
          'keyVar' => 'abcName',
          'jsonVar' => 'versionInfo',
          'cppType' => 'std::unordered_map<std::string, std::unordered_map<std::string, PkgInfo>>',
          'storage' => 'updateVersionInfo',
          'key' => {},
          'value' => { 'type' => 'versionMap', 'cppType' => 'PkgInfo' },
        },
        {
          'name' => 'pkgContextInfo',
          'type' => 'map',
          'keyVar' => 'pkgName',
          'jsonVar' => 'pkgContextInfo',
          'cppType' => 'std::unordered_map<std::string, PkgInfo>',
          'storage' => 'pkgContextInfo',
          'key' => {},
          'value' => {
            'type' => 'pkgContextObject',
            'cppType' => 'PkgInfo',
            'fields' => [
              {
                'name' => 'version',
                'type' => 'string',
                'message' => 'Failed to get version from pkgContextInfo.',
              },
              {
                'name' => 'packageName',
                'type' => 'string',
                'message' => 'Failed to get package name from pkgContextInfo.',
              },
            ],
          },
        },
      ],
      'noMatch' => 'unreachable',
    },
    {
      'name' => 'deduplicatedHarInfo',
      'function' => 'ParseDeduplicatedHarInfo',
      'entryFunction' => 'ParseDeduplicatedHarEntry',
      'optional' => true,
      'type' => 'map',
      'keyVar' => 'abcPkgName',
      'jsonVar' => 'harInfo',
      'cppType' => 'std::unordered_map<std::string, DeduplicatedHarInfo>',
      'key' => { 'nonEmpty' => true },
      'value' => {
        'cppType' => 'DeduplicatedHarInfo',
        'type' => 'object',
        'fields' => [
          {
            'name' => 'deduplicateHarList',
            'type' => 'array',
            'element' => {
              'type' => 'string',
              'varName' => 'pkgName',
              'nonEmpty' => true,
              'validator' => 'harPkgName',
            },
          },
          {
            'name' => 'moduleName',
            'type' => 'string',
            'nonEmpty' => true,
            'validator' => 'moduleName',
          },
        ],
      },
    },
    {
      'name' => 'replaceRecords',
      'function' => 'ParseReplaceRecords',
      'type' => 'map',
      'keyVar' => 'abcName',
      'jsonVar' => 'recordsArr',
      'cppType' => 'std::unordered_map<std::string, std::vector<std::string>>',
      'storage' => 'replaceRecords',
      'key' => {},
      'value' => { 'type' => 'array', 'element' => { 'type' => 'string', 'invalid' => 'skip' } },
      'postCheck' => 'recordsExist',
    },
  ],
}.freeze

def fail(msg)
  abort "gen_context_info_parser.rb: template error: #{msg}"
end

def validate!(template)
  %w[context required messages validators orchestrator fields].each do |key|
    fail("missing top-level '#{key}' section") unless template.key?(key)
  end
  %w[optionsClass storage pathMember].each do |key|
    fail("missing 'context.#{key}'") unless template['context'].key?(key)
  end
  %w[fields missingMessage formatMessage].each do |key|
    fail("missing 'required.#{key}'") unless template['required'].key?(key)
  end
  %w[function paramName steps].each do |key|
    fail("missing 'orchestrator.#{key}'") unless template['orchestrator'].key?(key)
  end
  known = template['validators'].map { |v| v['id'] }
  check_validator = lambda do |node|
    fail("unknown validator '#{node['validator']}'") if node['validator'] && !known.include?(node['validator'])
  end
  template['fields'].each do |field|
    %w[name type].each do |key|
      fail("field '#{field['name']}' is missing '#{key}'") unless field.key?(key)
    end
    case field['type']
    when 'array'
      %w[cppType element storage].each do |key|
        fail("field '#{field['name']}' is missing '#{key}'") unless field.key?(key)
      end
      check_validator.call(field['element'])
    when 'map'
      %w[cppType key value].each do |key|
        fail("field '#{field['name']}' is missing '#{key}'") unless field.key?(key)
      end
      if field['value']['type'] == 'object'
        field['value']['fields'].each do |sub|
          fail("field '#{field['name']}' subfield missing 'name'") unless sub.key?('name')
          fail("field '#{field['name']}' subfield missing 'type'") unless sub.key?('type')
          check_validator.call(sub.key?('element') ? sub['element'] : sub)
        end
      end
    when 'alternatives'
      %w[function alternatives noMatch].each do |key|
        fail("field '#{field['name']}' is missing '#{key}'") unless field.key?(key)
      end
      field['alternatives'].each do |alt|
        %w[name type cppType storage key value].each do |key|
          fail("alternative '#{alt['name']}' is missing '#{key}'") unless alt.key?(key)
        end
      end
    when 'boolean', 'string'
      if field['parse'] != 'inline'
        fail("field '#{field['name']}' of type '#{field['type']}' must be parsed inline")
      end
    else
      fail("field '#{field['name']}': unsupported type '#{field['type']}'")
    end
  end
  by_name = {}
  template['fields'].each { |f| by_name[f['name']] = f }
  template['orchestrator']['steps'].each do |step|
    if step.key?('field')
      fail("orchestrator step references unknown field '#{step['field']}'") unless by_name.key?(step['field'])
    elsif step.key?('call')
      owner = template['fields'].any? { |f| f['function'] == step['call'] }
      fail("orchestrator step references unknown function '#{step['call']}'") unless owner
    else
      fail("orchestrator step must have 'field' or 'call'")
    end
  end
  template['required']['fields'].each do |name|
    fail("'required' references unknown field '#{name}'") unless by_name.key?(name)
  end
end

def collect_validators(template)
  used = []
  add = lambda do |vid|
    next if used.include?(vid)
    used << vid
    (VALIDATOR_DEPENDENCIES[vid] || []).each { |dep| add.call(dep) }
  end
  template['fields'].each do |field|
    case field['type']
    when 'map'
      value = field['value']
      next unless value && value['type'] == 'object'
      value['fields'].each do |sub|
        node = sub.key?('element') ? sub['element'] : sub
        add.call(node['validator']) if node['validator']
      end
    when 'array'
      next if field['parse'] == 'inline'
      add.call(field['element']['validator']) if field['element']['validator']
    end
  end
  used
end

def parts_from_format(fmt, path_expr, key_expr)
  parts = []
  literal = +''
  fmt.split(/(\{path\}|\{key\})/).each do |chunk|
    if chunk == '{path}'
      parts << ['lit', literal] unless literal.empty?
      literal = +''
      parts << ['expr', path_expr]
    elsif chunk == '{key}'
      parts << ['lit', literal] unless literal.empty?
      literal = +''
      parts << ['expr', key_expr]
    else
      literal << chunk
    end
  end
  parts << ['lit', literal] unless literal.empty?
  parts
end

def emit_cerr_text(fmt, indent, path_expr = 'inputFile', key_expr = nil)
  tokens = parts_from_format(fmt, path_expr, key_expr).map do |kind, value|
    kind == 'lit' ? "\"#{value}\"" : value
  end
  tokens << 'std::endl'
  wrap_chain("#{indent}std::cerr << ", ' ' * (indent.length + 'std::cerr << '.length), tokens)
end

def message_parts(messages, key, field_name, sub_name = nil, key_expr = 'abcPkgName')
  fail("missing message '#{key}'") unless messages.key?(key)
  fmt = messages[key].dup
  fmt = fmt.gsub('{field}', field_name) if field_name
  fmt = fmt.gsub('{sub}', sub_name) if sub_name
  parts_from_format(fmt, 'inputFile', key_expr)
end

def wrap_chain(prefix, cont, tokens, suffix = ';', sep = ' << ')
  lines = []
  cur = prefix.dup
  tokens.each_with_index do |tok, idx|
    tail = idx == tokens.length - 1 ? suffix : sep
    if idx.positive? && cur.length + tok.length + tail.length > WRAP_COLUMN
      lines << cur.rstrip
      cur = +"#{cont}#{tok}#{tail}"
    else
      cur << tok << tail
    end
  end
  lines << cur
  lines.join("\n")
end

def emit_cerr(messages, key, field_name, indent, sub_name = nil, key_expr = 'abcPkgName')
  tokens = message_parts(messages, key, field_name, sub_name, key_expr).map do |kind, value|
    kind == 'lit' ? "\"#{value}\"" : value
  end
  tokens << 'std::endl'
  wrap_chain("#{indent}std::cerr << ", ' ' * (indent.length + 'std::cerr << '.length), tokens)
end

def emit_subfield(messages, field_name, sub)
  lines = []
  name = sub['name']
  if sub['type'] == 'array'
    lines << "    if (!harInfo.contains(\"#{name}\") || !harInfo.at(\"#{name}\").is_array()) {"
    lines << emit_cerr(messages, 'subArrayMissingOrWrongType', field_name, ' ' * 8, name)
    lines << '        return false;'
    lines << '    }'
    elem = sub['element']
    var = elem.key?('varName') ? elem['varName'] : 'elemValue'
    lines << "    for (const auto& elem : harInfo.at(\"#{name}\")) {"
    lines << '        if (!elem.is_string()) {'
    lines << emit_cerr(messages, 'arrayElemWrongType', field_name, ' ' * 12, name)
    lines << '            return false;'
    lines << '        }'
    lines << "        std::string #{var} = elem.get<std::string>();"
    check = "#{var}.empty()"
    if elem['validator']
      check += " || !#{VALIDATOR_BODIES[elem['validator']][0]}(#{var})"
    end
    lines << "        if (#{check}) {"
    lines << emit_cerr(messages, 'arrayElemEmptyOrInvalid', field_name, ' ' * 12, name)
    lines << '            return false;'
    lines << '        }'
    lines << "        info.#{name}.push_back(std::move(#{var}));"
    lines << '    }'
  elsif sub['type'] == 'string'
    lines << "    if (!harInfo.contains(\"#{name}\") || !harInfo.at(\"#{name}\").is_string() ||"
    lines << "        harInfo.at(\"#{name}\").get<std::string>().empty()) {"
    lines << emit_cerr(messages, 'subStringMissingOrWrongTypeOrEmpty', field_name, ' ' * 8, name)
    lines << '        return false;'
    lines << '    }'
    lines << "    info.#{name} = harInfo.at(\"#{name}\").get<std::string>();"
    if sub['validator']
      # Field validators use the IsValid* convention (true = valid), so a rejection is the negated call.
      lines << "    if (!#{VALIDATOR_BODIES[sub['validator']][0]}(info.#{name})) {"
      lines << emit_cerr(messages, 'stringInvalidFormat', field_name, ' ' * 8, name)
      lines << '        return false;'
      lines << '    }'
    end
  else
    fail("field '#{field_name}' subfield '#{name}': unsupported type '#{sub['type']}'")
  end
  lines
end

def emit_entry_function(template, field)
  ctx = template['context']
  messages = template['messages']
  signature = "bool #{ctx['optionsClass']}::#{field['entryFunction']}("
  params = ['const std::string &abcPkgName', 'const nlohmann::json &harInfo',
            "#{field['value']['cppType']} &info"]
  align = ' ' * signature.length
  lines = ["#{signature}#{params[0]}, #{params[1]},", "#{align}#{params[2]})"]
  lines << '{'
  lines << "    const std::string &inputFile = #{ctx['pathMember']};"
  lines << '    if (!harInfo.is_object()) {'
  lines << emit_cerr(messages, 'entryWrongType', field['name'], ' ' * 8)
  lines << '        return false;'
  lines << '    }'
  field['value']['fields'].each do |sub|
    lines.concat(emit_subfield(messages, field['name'], sub))
  end
  lines << '    return true;'
  lines << '}'
  lines
end

def emit_array_field_function(template, field)
  ctx = template['context']
  messages = template['messages']
  name = field['name']
  elem = field['element']
  lines = ["bool #{ctx['optionsClass']}::#{field['function']}(nlohmann::json &compileContextInfoJson)"]
  lines << '{'
  lines << "    const std::string &inputFile = #{ctx['pathMember']};"
  lines << "    for (const auto& elem : compileContextInfoJson[\"#{name}\"]) {"
  lines << '        if (elem.is_string()) {'
  lines << "            #{ctx['storage']}.#{field['storage']}.push_back(elem.get<std::string>());"
  if elem['invalid'] == 'error'
    lines << '        } else {'
    lines << emit_cerr(messages, 'fieldWrongType', name, ' ' * 12)
    lines << '            return false;'
    lines << '        }'
  else
    lines << '        }'
  end
  lines << '    }'
  lines << '    return true;'
  lines << '}'
  lines
end

def emit_map_field_function(template, field)
  ctx = template['context']
  messages = template['messages']
  name = field['name']
  key_var = field.key?('keyVar') ? field['keyVar'] : 'abcPkgName'
  json_var = field.key?('jsonVar') ? field['jsonVar'] : 'harInfo'
  storage = field.key?('storage') ? field['storage'] : name
  lines = ["bool #{ctx['optionsClass']}::#{field['function']}(nlohmann::json &compileContextInfoJson)"]
  lines << '{'
  lines << "    const std::string &inputFile = #{ctx['pathMember']};"
  if field['optional']
    lines << "    if (!compileContextInfoJson.contains(\"#{name}\")) {"
    lines << '        return true;'
    lines << '    }'
  end
  lines << "    if (!compileContextInfoJson[\"#{name}\"].is_object()) {"
  lines << emit_cerr(messages, 'fieldWrongType', name, ' ' * 8)
  lines << '        return false;'
  lines << '    }'
  lines << "    #{field['cppType']} #{name} {};"
  lines << "    for (const auto& [#{key_var}, #{json_var}] : compileContextInfoJson[\"#{name}\"].items()) {"
  if field['key'] && field['key']['nonEmpty']
    lines << "        if (#{key_var}.empty()) {"
    lines << emit_cerr(messages, 'emptyKey', name, ' ' * 12)
    lines << '            return false;'
    lines << '        }'
  end
  case field['value']['type']
  when 'object'
    lines << "        #{field['value']['cppType']} info {};"
    lines << "        if (!#{field['entryFunction']}(#{key_var}, #{json_var}, info)) {"
    lines << '            return false;'
    lines << '        }'
    lines << "        #{name}[#{key_var}] = info;"
  when 'array'
    if field['value']['element']['invalid'] != 'skip'
      fail("field '#{name}': array map values only support 'skip' invalid elements")
    end
    lines << "        if (!#{json_var}.is_array()) {"
    lines << emit_cerr(messages, 'entryWrongType', name, ' ' * 12, nil, key_var)
    lines << '            return false;'
    lines << '        }'
    lines << '        std::vector<std::string> records {};'
    lines << "        for (const auto& elem : #{json_var}) {"
    lines << '            if (elem.is_string()) {'
    lines << '                records.push_back(elem.get<std::string>());'
    lines << '            }'
    lines << '        }'
    lines << "        #{name}[#{key_var}] = records;"
  else
    fail("field '#{name}': unsupported map value type '#{field['value']['type']}'")
  end
  lines << '    }'
  lines << "    #{ctx['storage']}.#{storage} = #{name};"
  if field['postCheck'] == 'recordsExist'
    lines << "    for (const auto &recordsPair : #{name}) {"
    lines << '        if (!CheckReplaceRecordsIsExist(recordsPair.second)) {'
    lines << '            return false;'
    lines << '        }'
    lines << '    }'
  elsif field['postCheck']
    fail("field '#{name}': unsupported postCheck '#{field['postCheck']}'")
  end
  lines << '    return true;'
  lines << '}'
  lines
end

def emit_version_map_body(template, alt, indent)
  ctx = template['context']
  messages = template['messages']
  name = alt['name']
  key_var = alt['keyVar']
  json_var = alt['jsonVar']
  inner = "std::unordered_map<std::string, #{alt['value']['cppType']}>"
  lines = []
  lines << "#{indent}#{alt['cppType']} #{name} {};"
  lines << "#{indent}for (const auto& [#{key_var}, #{json_var}] : compileContextInfoJson[\"#{name}\"].items()) {"
  lines << "#{indent}    if (!#{json_var}.is_object()) {"
  lines << emit_cerr(messages, 'updateVersionInfoFormat', nil, "#{indent}        ")
  lines << "#{indent}        return false;"
  lines << "#{indent}    }"
  lines << "#{indent}    #{inner} pkgContextMap {};"
  lines << "#{indent}    for (const auto& [pkgName, version] : #{json_var}.items()) {"
  lines << "#{indent}        #{alt['value']['cppType']} pkgInfo;"
  lines << "#{indent}        pkgInfo.version = version;"
  lines << "#{indent}        pkgInfo.packageName = pkgName;"
  lines << "#{indent}        pkgContextMap[pkgName] = pkgInfo;"
  lines << "#{indent}    }"
  lines << "#{indent}    #{name}[#{key_var}] = pkgContextMap;"
  lines << "#{indent}}"
  lines << "#{indent}#{ctx['storage']}.#{alt['storage']} = #{name};"
  lines
end

def emit_pkg_context_map_body(template, alt, indent)
  ctx = template['context']
  json_var = alt['jsonVar']
  lines = []
  lines << "#{indent}std::unordered_map<std::string, #{alt['value']['cppType']}> pkgContextMap {};"
  lines << "#{indent}for (const auto& [#{alt['keyVar']}, #{json_var}] : compileContextInfoJson[\"#{alt['name']}\"].items()) {"
  lines << "#{indent}    #{alt['value']['cppType']} pkgInfo;"
  alt['value']['fields'].each do |sub|
    lines << "#{indent}    if (#{json_var}.contains(\"#{sub['name']}\") && #{json_var}[\"#{sub['name']}\"].is_string()) {"
    lines << "#{indent}        pkgInfo.#{sub['name']} = #{json_var}[\"#{sub['name']}\"];"
    lines << "#{indent}    } else {"
    lines << emit_cerr_text(sub['message'], "#{indent}        ")
    lines << "#{indent}        return false;"
    lines << "#{indent}    }"
  end
  lines << "#{indent}    pkgContextMap[#{alt['keyVar']}] = pkgInfo;"
  lines << "#{indent}}"
  lines << "#{indent}#{ctx['storage']}.#{alt['storage']} = pkgContextMap;"
  lines
end

def emit_alternatives_function(template, field)
  ctx = template['context']
  lines = ["bool #{ctx['optionsClass']}::#{field['function']}(nlohmann::json &compileContextInfoJson)"]
  lines << '{'
  lines << "    const std::string &inputFile = #{ctx['pathMember']};"
  field['alternatives'].each_with_index do |alt, idx|
    kw = idx.zero? ? '    if' : '    } else if'
    cont = ' ' * (kw.length + 2)
    lines << "#{kw} (compileContextInfoJson.contains(\"#{alt['name']}\") &&"
    lines << "#{cont}compileContextInfoJson[\"#{alt['name']}\"].is_object()) {"
    case alt['value']['type']
    when 'versionMap'
      lines.concat(emit_version_map_body(template, alt, ' ' * 8))
    when 'pkgContextObject'
      lines.concat(emit_pkg_context_map_body(template, alt, ' ' * 8))
    else
      fail("alternative '#{alt['name']}': unsupported value type '#{alt['value']['type']}'")
    end
  end
  lines << '    } else {'
  lines << '        UNREACHABLE();'
  lines << '    }'
  lines << '    return true;'
  lines << '}'
  lines
end

def emit_required_group_checks(template)
  req = template['required']
  fields = req['fields']
  lines = []
  contains = fields.map { |f| "!compileContextInfoJson.contains(\"#{f}\")" }.join(' || ')
  lines << "    if (#{contains}) {"
  lines << emit_cerr_text(req['missingMessage'], ' ' * 8, 'compileContextInfoPath')
  lines << '        return false;'
  lines << '    }'
  arrays = fields.map { |f| "!compileContextInfoJson[\"#{f}\"].is_array()" }.join(' || ')
  lines << "    if (#{arrays}) {"
  lines << emit_cerr_text(req['formatMessage'], ' ' * 8, 'compileContextInfoPath')
  lines << '        return false;'
  lines << '    }'
  lines
end

def emit_inline_scalar(template, field)
  ctx = template['context']
  name = field['name']
  type_check = field['type'] == 'boolean' ? 'is_boolean' : 'is_string'
  lines = []
  lines << "    if (compileContextInfoJson.contains(\"#{name}\") &&"
  lines << "        compileContextInfoJson[\"#{name}\"].#{type_check}()) {"
  lines << "        #{ctx['storage']}.#{field['storage']} = compileContextInfoJson[\"#{name}\"];"
  lines << '    }'
  lines
end

def emit_inline_array_set(template, field)
  ctx = template['context']
  name = field['name']
  local = field['storage']
  lines = []
  lines << "    #{field['cppType']} #{local};"
  lines << "    for (const auto& elem : compileContextInfoJson[\"#{name}\"]) {"
  lines << '        if (elem.is_string()) {'
  lines << "            #{local}.insert(elem.get<std::string>());"
  lines << '        }'
  lines << '    }'
  lines << "    #{ctx['storage']}.#{local} = #{local};"
  lines
end

def emit_call_chain(calls)
  conds = calls.map { |c| "!#{c}(compileContextInfoJson)" }
  head = wrap_chain('    if (', ' ' * 8, conds, ') {', ' || ')
  lines = [head]
  lines << '        return false;'
  lines << '    }'
  lines
end

def emit_orchestrator(template)
  ctx = template['context']
  orch = template['orchestrator']
  by_name = {}
  template['fields'].each { |f| by_name[f['name']] = f }
  lines = ["bool #{ctx['optionsClass']}::#{orch['function']}(const std::string #{orch['paramName']})"]
  lines << '{'
  lines << '    std::string buffer;'
  lines << "    if (!ReadFileToJsonString(#{orch['paramName']}, buffer)) {"
  lines << '        return false;'
  lines << '    }'
  lines << '    // Parse compile context info based on the input json file.'
  lines << '    nlohmann::json compileContextInfoJson = nlohmann::json::parse(buffer);'
  lines.concat(emit_required_group_checks(template))
  calls = []
  orch['steps'].each do |step|
    if step.key?('call')
      calls << step['call']
      next
    end
    field = by_name[step['field']]
    if step['containsGate']
      lines.concat(emit_call_chain(calls)) unless calls.empty?
      calls = []
      lines << "    if (compileContextInfoJson.contains(\"#{field['name']}\")) {"
      lines << "        return #{by_name[step['field']]['function']}(compileContextInfoJson);"
      lines << '    }'
    elsif %w[boolean string].include?(field['type']) && field['parse'] == 'inline'
      lines.concat(emit_inline_scalar(template, field))
    elsif field['type'] == 'array' && field['parse'] == 'inline'
      lines.concat(emit_inline_array_set(template, field))
    else
      fail("orchestrator field '#{field['name']}' has no inline emitter")
    end
  end
  lines.concat(emit_call_chain(calls)) unless calls.empty?
  lines << '    return true;'
  lines << '}'
  lines
end

def wrap_comment(doc)
  lines = []
  cur = +'//'
  doc.split(' ').each do |word|
    if cur.length + 1 + word.length > 100 && cur != '//'
      lines << cur
      cur = +'//'
    end
    cur << ' ' << word
  end
  lines << cur
end

def generate(template)
  chunks = [COPYRIGHT.chomp, '', AUTO_BANNER.chomp, '']
  docs = {}
  template['validators'].each { |v| docs[v['id']] = v['doc'] || '' }
  used = collect_validators(template)
  unless used.empty?
    chunks << 'namespace {'
    chunks << ''
    used.each do |vid|
      fail("validator '#{vid}' has no C++ body in the generator") unless VALIDATOR_BODIES.key?(vid)
      chunks << "#{VALIDATOR_BODIES[vid][1][0]};"
    end
    chunks << ''
    used.each do |vid|
      chunks.concat(wrap_comment(docs[vid])) unless docs[vid].empty?
      chunks.concat(VALIDATOR_BODIES[vid][1])
      chunks << ''
    end
    chunks << '}  // namespace'
    chunks << ''
  end
  template['fields'].each do |field|
    case field['type']
    when 'array'
      next if field['parse'] == 'inline'
      chunks.concat(emit_array_field_function(template, field))
      chunks << ''
    when 'map'
      if field['value']['type'] == 'object' && field['entryFunction']
        chunks.concat(emit_entry_function(template, field))
        chunks << ''
      end
      chunks.concat(emit_map_field_function(template, field))
      chunks << ''
    when 'alternatives'
      chunks.concat(emit_alternatives_function(template, field))
      chunks << ''
    end
  end
  chunks.concat(emit_orchestrator(template))
  chunks << ''
  chunks.join("\n").sub(/\n+\z/, '') + "\n"
end

if __FILE__ == $PROGRAM_NAME
  if ARGV.length != 1
    abort 'usage: ruby gen_context_info_parser.rb <output.inc>'
  end
  validate!(TEMPLATE)
  File.write(ARGV[0], generate(TEMPLATE))
end
