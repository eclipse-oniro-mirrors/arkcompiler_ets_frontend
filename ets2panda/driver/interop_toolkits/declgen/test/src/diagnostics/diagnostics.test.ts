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

import * as common from '@interop-toolkits/common';

import { SentinelNotConfiguredError, WorkerTaskFailure } from '../../../src/diagnostics/errors';
import {
  DiagnosticEngine,
  SeverityPolicy,
  classOf,
  deriveOutcome,
  entryByName,
  fromError,
  parseSpec,
} from '../../../src/diagnostics';

const { errorToDiagnostics } = fromError;

function sentinelError(fileName: string): SentinelNotConfiguredError {
  return new SentinelNotConfiguredError({
    description: 'Failed to validate interop entries.',
    cause: `${fileName} is not configured as an interop entry.`,
    solutions: ['Add it into the interop configuration.'],
  });
}

// The bridge maps any UserError carrying this description shape via the
// sentinel entry; a plain UserError without a mapping falls through to
// unmapped-user-error (never silent).
function unmappedUserError(): common.errors.UserError {
  return new common.errors.UserError({ description: 'never mapped' });
}

describe('errorToDiagnostics (the fromError bridge)', () => {
  it('renders every aggregated user error as an independent diagnostic', () => {
    const diagnostics = errorToDiagnostics(
      new common.errors.AggregateUserError([unmappedUserError(), sentinelError('b.ets')]),
    );

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].code).toBe('12000002'); // plain UserError: no mapping
    expect(diagnostics[1].message).toContain('b.ets');
  });

  it('maps sentinel errors to the invalid-interop-config entry', () => {
    const sentinel = new SentinelNotConfiguredError({
      description: 'Failed to validate interop entries.',
      cause: 'a.ts is not configured as an interop entry.',
      solutions: ['Add it into the interop configuration.'],
    });

    const diagnostics = errorToDiagnostics(sentinel);

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].code).toBe('12003001');
    expect(diagnostics[0].name).toBe('invalid-interop-config');
  });

  it('maps interop config errors to their registry entry', () => {
    const interopConfigError = new common.interopConfig.InteropConfigError({
      description: 'The interop configuration for package "pkg" could not be read or parsed.',
      cause: 'unknown interop configuration failure',
      solutions: ['Check that the file exists and contains valid JSON5.'],
    });

    const diagnostics = errorToDiagnostics(interopConfigError);

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].code).toBe('12003001');
    expect(diagnostics[0].name).toBe('invalid-interop-config');
    expect(diagnostics[0].message).toContain('could not be read or parsed');
  });

  it('flattens nested aggregates through recursive dispatch', () => {
    const nested = new common.errors.AggregateUserError([sentinelError('a.ts')]);

    const diagnostics = errorToDiagnostics(new common.errors.AggregateUserError([nested, sentinelError('b.ets')]));

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].message).toContain('a.ts');
    expect(diagnostics[1].message).toContain('b.ets');
  });

  it('maps internal errors to the internal-error entry', () => {
    const diagnostics = errorToDiagnostics(new common.errors.InternalError('unexpected failure'));

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].code).toBe('12000001');
    expect(diagnostics[0].message).toBe('unexpected failure');
  });

  it('never stays silent for unknown user errors', () => {
    class UnmappedUserError extends common.errors.UserError {}

    const diagnostics = errorToDiagnostics(new UnmappedUserError({ description: 'never mapped' }));

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].code).toBe('12000002');
    expect(diagnostics[0].message).toContain('never mapped');
  });

  it('bridges worker task failures payload by payload', () => {
    const diagnostics = errorToDiagnostics(
      new WorkerTaskFailure([
        {
          code: '12008001',
          name: 'worker-process-failed',
          severity: 'error' as const,
          category: 'worker',
          producer: 'static:worker',
          message: 'worker died',
        },
        {
          code: '12006001',
          name: 'worker-task-timeout',
          severity: 'error' as const,
          category: 'worker',
          producer: 'static:worker',
          message: 'Task t-1 is not completed. Dropping it.',
        },
      ]),
    );

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].code).toBe('12008001');
    expect(diagnostics[0].message).toBe('worker died');
    expect(diagnostics[1].code).toBe('12006001');
    expect(diagnostics[1].name).toBe('worker-task-timeout');
    expect(diagnostics[1].message).toBe('Task t-1 is not completed. Dropping it.');
  });

  it('maps plain errors to the unexpected-error entry', () => {
    const diagnostics = errorToDiagnostics(new Error('unknown'));

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].code).toBe('12000003');
    expect(diagnostics[0].message).toBe('internal error: unknown');
  });
});

describe('DiagnosticEngine', () => {
  function diagnosticOf(name: string, message: string): ReturnType<typeof errorToDiagnostics>[number] {
    const entry = entryByName(name)!;
    return {
      code: entry.code,
      name: entry.name,
      severity: entry.severity,
      category: entry.category,
      producer: entry.producer,
      message,
    };
  }

  it('drains in stable order with ties keeping insertion order', () => {
    const engine = new DiagnosticEngine();
    engine.report({ ...diagnosticOf('unexpected-error', 'second'), range: { fileName: 'b.ets', line: 1 } });
    engine.report({ ...diagnosticOf('unexpected-error', 'first'), range: { fileName: 'a.ets', line: 1 } });
    engine.report({ ...diagnosticOf('unexpected-error', 'tie-a'), range: { fileName: 'a.ets', line: 1 } });
    engine.report({ ...diagnosticOf('unexpected-error', 'line-0'), range: { fileName: 'a.ets', line: 0 } });

    const drained = engine.drain();
    expect(drained.map((d) => d.message)).toEqual(['line-0', 'first', 'tie-a', 'second']);
  });

  it('drops duplicates and is one-shot', () => {
    const engine = new DiagnosticEngine();
    const diag = diagnosticOf('unexpected-error', 'same');
    engine.report(diag);
    engine.report({ ...diag });

    expect(engine.drain()).toHaveLength(1);
    expect(engine.drain()).toHaveLength(0);
  });

  it('supports checkpoint/rollback for speculative diagnostics', () => {
    const engine = new DiagnosticEngine();
    engine.report(diagnosticOf('unexpected-error', 'kept'));
    const checkpoint = engine.checkpoint();
    engine.report(diagnosticOf('unexpected-error', 'speculative'));
    engine.rollback(checkpoint);

    expect(engine.drain().map((d) => d.message)).toEqual(['kept']);
  });
});

describe('SeverityPolicy', () => {
  const warning = {
    code: '12006001',
    name: 'worker-task-timeout',
    severity: 'warning' as const,
    category: 'worker',
    producer: 'static:worker',
    message: 'w',
  };

  it('identity policy keeps native severity', () => {
    const engine = new DiagnosticEngine();
    engine.report(warning);
    const drained = engine.drain();
    expect(drained[0].effectiveLevel).toBe('warning');
    expect(drained[0].overridden).toBe(false);
  });

  it('last matching rule wins', () => {
    const policy = SeverityPolicy.fromRules([
      { level: 'info', spec: 'worker-task-timeout' },
      { level: 'error', spec: 'worker-task-timeout' },
    ]);
    const engine = new DiagnosticEngine(policy);
    engine.report(warning);
    expect(engine.drain()[0].effectiveLevel).toBe('error');
  });

  it('promoted warnings count as errors for control flow', () => {
    const policy = SeverityPolicy.fromRules([{ level: 'error', spec: 'warnings' }]);
    const engine = new DiagnosticEngine(policy);
    engine.report(warning);
    expect(engine.hasErrors()).toBe(true);
    expect(engine.drain()[0].overridden).toBe(true);
  });

  it('suppress removes the diagnostic entirely', () => {
    const policy = SeverityPolicy.fromRules([{ level: 'suppress', spec: 'worker' }]);
    const engine = new DiagnosticEngine(policy);
    engine.report(warning);
    expect(engine.drain()).toHaveLength(0);
  });

  it('warnings pseudo-spec matches native warnings only (no cascade)', () => {
    const policy = SeverityPolicy.fromRules([
      { level: 'info', spec: 'worker-task-timeout' },
      { level: 'error', spec: 'warnings' },
    ]);
    const engine = new DiagnosticEngine(policy);
    engine.report({ ...warning, severity: 'warning' as const });
    // First rule lowered it to info; error=warnings does not re-promote.
    expect(engine.drain()[0].effectiveLevel).toBe('info');
  });

  it('rejects unknown specs', () => {
    expect(() => SeverityPolicy.fromRules([{ level: 'error', spec: 'no-such-thing' }])).toThrow();
  });
});

describe('deriveOutcome', () => {
  it('derives tool-error from ID0 errors', () => {
    const diagnostics = errorToDiagnostics(new common.errors.InternalError('x'));
    const drained = drainedWith(diagnostics);
    expect(deriveOutcome(drained)).toBe('tool-error');
  });

  it('derives success from warnings alone', () => {
    const warning = {
      code: '12006001',
      name: 'worker-task-timeout',
      severity: 'warning' as const,
      category: 'worker',
      producer: 'static:worker',
      message: 'w',
    };
    expect(deriveOutcome(drainedWith([warning]))).toBe('success');
  });

  it('derives source-error from source-domain errors', () => {
    const sourceError = {
      code: '12005001',
      name: 'example-source-error',
      severity: 'error' as const,
      category: 'interop-tags',
      producer: 'dynamic:interop-tags',
      message: 'm',
    };
    expect(deriveOutcome(drainedWith([sourceError]))).toBe('source-error');
  });
});

describe('parseSpec / classOf', () => {
  it('resolves by name, code, category, class keyword and pseudo-spec', () => {
    expect(parseSpec('worker-task-timeout')).toEqual({ kind: 'name', name: 'worker-task-timeout' });
    expect(parseSpec('12006001')).toEqual({ kind: 'code', code: '12006001' });
    expect(parseSpec('worker')).toEqual({ kind: 'category', category: 'worker' });
    expect(parseSpec('limit')).toEqual({ kind: 'class', class: 'limit' });
    expect(parseSpec('syntax')).toEqual({ kind: 'class', class: 'syntax' });
    expect(parseSpec('warnings')).toEqual({ kind: 'warnings' });
  });

  it('derives the class from digits 4-5 of the code', () => {
    expect(classOf('12006001')).toBe('limit');
    expect(classOf('12005001')).toBe('syntax');
    expect(classOf('12003001')).toBe('configuration');
    expect(classOf('12000001')).toBe('undefined');
    expect(classOf('12008001')).toBe('operation');
    expect(classOf('12010001')).toBe('custom10');
  });

  it('throws on unknown specs', () => {
    expect(() => parseSpec('not-a-spec')).toThrow();
  });
});

function drainedWith(
  diagnostics: readonly ReturnType<typeof errorToDiagnostics>[number][],
): ReturnType<DiagnosticEngine['drain']> {
  const engine = new DiagnosticEngine();
  diagnostics.forEach((diagnostic) => engine.report(diagnostic));
  return engine.drain();
}
