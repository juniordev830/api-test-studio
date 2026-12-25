import { isRecord } from './assertions.js';

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
}

function markdownEscape(value) {
  // Encode syntax punctuation as text instead of letting free-form labels
  // create Markdown links, formatting, table delimiters or raw HTML.
  return String(value)
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(/[\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E]/g,
      char => '&#' + char.charCodeAt(0) + ';');
}

export function validateRunResult(run) {
  if (!isRecord(run) || typeof run.name !== 'string' ||
      !Array.isArray(run.results) || !Number.isInteger(run.total) ||
      !Number.isInteger(run.passed) || !Number.isInteger(run.failed) ||
      run.total !== run.results.length || run.passed + run.failed !== run.total) {
    throw new TypeError('Invalid collection run result');
  }
  let passedCases = 0;
  for (const item of run.results) {
    if (!isRecord(item) || typeof item.id !== 'string' ||
        typeof item.passed !== 'boolean' || !Array.isArray(item.attempts)) {
      throw new TypeError('Invalid case result');
    }
    if (item.passed) passedCases++;
  }
  if (run.passed !== passedCases || run.failed !== run.total - passedCases) {
    throw new TypeError('Collection run totals must match the case results');
  }
  if (run.success !== undefined && run.success !== (run.failed === 0)) {
    throw new TypeError('Collection run success must match the failed count');
  }
  return run;
}

export function summary(run) {
  validateRunResult(run);
  const failures = run.results.filter(item => !item.passed).map(item => ({
    id: item.id,
    attempts: item.attempts.length,
    reasons: item.attempts.at(-1)?.checks?.filter(check => !check.passed)
      .map(check => check.message) ?? [],
    error: item.attempts.at(-1)?.error ?? null,
  }));
  return {
    name: run.name,
    total: run.total,
    passed: run.passed,
    failed: run.failed,
    success: run.failed === 0,
    durationMs: run.durationMs,
    failures,
  };
}

export function toJson(run, pretty = true) {
  validateRunResult(run);
  return JSON.stringify(run, null, pretty ? 2 : 0) + '\n';
}

export function toMarkdown(run) {
  validateRunResult(run);
  const lines = [
    '# API Test Studio — ' + markdownEscape(run.name),
    '',
    'Total: **' + run.total + '** | Passed: **' + run.passed +
      '** | Failed: **' + run.failed + '**',
    '',
    '| Case | Method | Status | Result | Attempts | Duration (ms) |',
    '| --- | --- | ---: | --- | ---: | ---: |',
  ];
  for (const item of run.results) {
    lines.push('| ' + markdownEscape(item.id) + ' | ' + markdownEscape(item.method) +
      ' | ' + markdownEscape(item.status ?? '—') + ' | ' + (item.passed ? 'PASS' : 'FAIL') +
      ' | ' + item.attempts.length + ' | ' + markdownEscape(item.durationMs) + ' |');
  }
  if (run.failed) {
    lines.push('', '## Failures', '');
    for (const failure of summary(run).failures) {
      lines.push('- **' + markdownEscape(failure.id) + '**: ' +
        markdownEscape([failure.error, ...failure.reasons].filter(Boolean).join('; ') || 'Unknown failure'));
    }
  }
  return lines.join('\n') + '\n';
}

function junitDuration(durationMs, scope) {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new TypeError('Invalid JUnit ' + scope + ' duration: expected finite, non-negative milliseconds');
  }
  return (durationMs / 1000).toFixed(3);
}

export function toJUnit(run) {
  validateRunResult(run);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="' + xmlEscape(run.name) + '" tests="' + run.total +
      '" failures="' + run.failed + '" errors="0" time="' +
      junitDuration(run.durationMs, 'collection') + '">',
  ];
  for (const item of run.results) {
    lines.push('  <testcase name="' + xmlEscape(item.id) +
      '" classname="api-test-studio" time="' + junitDuration(item.durationMs, 'case') + '">');
    if (!item.passed) {
      const last = item.attempts.at(-1);
      const reason = [last?.error, ...(last?.checks ?? [])
        .filter(check => !check.passed).map(check => check.message)]
        .filter(Boolean).join('; ') || 'Assertion failed';
      lines.push('    <failure message="' + xmlEscape(reason) + '"/>');
    }
    lines.push('  </testcase>');
  }
  lines.push('</testsuite>');
  return lines.join('\n') + '\n';
}

export function formatReport(run, format = 'json') {
  switch (format) {
    case 'counts': {
      validateRunResult(run);
      const { total, passed, failed } = run;
      return JSON.stringify({ total, passed, failed, success: failed === 0 }) + '\n';
    }
    case 'json': return toJson(run);
    case 'markdown': return toMarkdown(run);
    case 'junit': return toJUnit(run);
    default: throw new RangeError('Unknown report format: ' + format);
  }
}
