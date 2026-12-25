import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateRunResult, summary, toJson, toMarkdown, toJUnit, formatReport,
} from '../src/report.js';

const sample = {
  name: 'Health & <status>',
  total: 2, passed: 1, failed: 1, success: false, durationMs: 34.5,
  results: [
    {
      id: 'healthy', url: 'http://localhost/ok', method: 'GET',
      passed: true, status: 200, durationMs: 10, attempts: [
        { attempt: 1, passed: true, status: 200, durationMs: 10,
          checks: [{ kind: 'status', passed: true, message: 'ok' }] },
      ],
    },
    {
      id: 'error | <xml>', url: 'http://localhost/error', method: 'HEAD',
      passed: false, status: 503, durationMs: 24.5, attempts: [
        { attempt: 1, passed: false, status: 503, durationMs: 24.5,
          checks: [{ kind: 'status', passed: false, message: 'Expected "200" & received <503>' }] },
      ],
    },
  ],
};

test('accepts a well-formed run result', () => {
  assert.equal(validateRunResult(sample), sample);
});

test('rejects malformed run totals and case structures', () => {
  const invalid = [
    null, {}, { ...sample, total: 3 }, { ...sample, passed: 2 },
    { ...sample, results: null },
    { ...sample, results: [{ id: 'x', passed: true }] },
    { ...sample, results: [{ id: 2, passed: true, attempts: [] }, sample.results[1]] },
  ];
  for (const input of invalid) assert.throws(() => validateRunResult(input), TypeError);
});

test('summarizes failures without copying successful response bodies', () => {
  const result = summary(sample);
  assert.equal(result.name, sample.name);
  assert.equal(result.total, 2);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.success, false);
  assert.deepEqual(result.failures, [{
    id: 'error | <xml>', attempts: 1,
    reasons: ['Expected "200" & received <503>'],
    error: null,
  }]);
});

test('serializes JSON with optional pretty printing', () => {
  assert.deepEqual(JSON.parse(toJson(sample)), sample);
  assert.deepEqual(JSON.parse(toJson(sample, false)), sample);
  assert.equal(toJson(sample).endsWith('\n'), true);
  assert.equal(toJson(sample, false).includes('\n  '), false);
});

test('creates readable Markdown tables with literal escaped punctuation', () => {
  const markdown = toMarkdown(sample);
  assert.match(markdown, /Health &#38; &#60;status&#62;/);
  assert.match(markdown, /Total: \*\*2\*\*/);
  assert.match(markdown, /healthy \| GET \| 200 \| PASS/);
  assert.match(markdown, /error &#124; &#60;xml&#62;/);
  assert.match(markdown, /## Failures/);
  assert.match(markdown, /Expected &#34;200&#34;/);
});

test('creates valid XML escaping special characters in attributes', () => {
  const xml = toJUnit(sample);
  assert.match(xml, /<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /Health &amp; &lt;status&gt;/);
  assert.match(xml, /tests="2" failures="1"/);
  assert.match(xml, /name="error \| &lt;xml&gt;"/);
  assert.match(xml, /&quot;200&quot; &amp; received &lt;503&gt;/);
  assert.match(xml, /<failure message=/);
  assert.equal((xml.match(/<testcase /g) ?? []).length, 2);
});

test('omits failure section for a fully passing report', () => {
  const passed = {
    ...sample, total: 1, passed: 1, failed: 0, success: true,
    results: [sample.results[0]],
  };
  assert.equal(toMarkdown(passed).includes('## Failures'), false);
  assert.equal(toJUnit(passed).includes('<failure'), false);
  assert.deepEqual(summary(passed).failures, []);
});

test('handles network failures with no response status', () => {
  const network = {
    ...sample, total: 1, passed: 0, failed: 1,
    results: [{
      id: 'offline', method: 'GET', status: null, passed: false,
      durationMs: 1, attempts: [{
        attempt: 1, passed: false, error: 'Request timed out', checks: [],
      }],
    }],
  };
  assert.equal(summary(network).failures[0].error, 'Request timed out');
  assert.match(toMarkdown(network), /Request timed out/);
  assert.match(toJUnit(network), /Request timed out/);
});

test('dispatches supported report formats and rejects unknown ones', () => {
  assert.equal(formatReport(sample, 'json'), toJson(sample));
  assert.equal(formatReport(sample, 'markdown'), toMarkdown(sample));
  assert.equal(formatReport(sample, 'junit'), toJUnit(sample));
  assert.throws(() => formatReport(sample, 'html'), RangeError);
});

test('rejects contradictory case counts from all public report formats', () => {
  const wrongCount = { ...sample, passed: 2, failed: 0 };
  for (const format of ['json', 'markdown', 'junit']) {
    assert.throws(() => formatReport(wrongCount, format), /totals.*case results/i);
  }
  assert.throws(() => summary(wrongCount), /totals.*case results/i);
});

test('checks an optional success flag without changing legacy report objects', () => {
  const { success, ...legacy } = sample;
  assert.equal(success, false);
  assert.deepEqual(JSON.parse(formatReport(legacy)), legacy);
  assert.equal(summary(legacy).success, false);
  for (const invalid of [true, 'false', null]) {
    assert.throws(() => formatReport({ ...sample, success: invalid }), /success.*failed/i);
  }
  const corrected = JSON.parse(formatReport(sample));
  assert.deepEqual(corrected, sample);
  assert.match(formatReport(sample, 'junit'), /tests="2" failures="1"/);
});

test('JUnit rejects missing or invalid suite and case durations', () => {
  for (const durationMs of [undefined, null, '1', NaN, Infinity, -0.5]) {
    const invalidRun = { ...sample, durationMs };
    const invalidCase = {
      ...sample, results: [{ ...sample.results[0], durationMs }, sample.results[1]],
    };
    assert.throws(() => formatReport(invalidRun, 'junit'), /collection duration/i);
    assert.throws(() => formatReport(invalidCase, 'junit'), /case duration/i);
  }
});

test('JUnit preserves numeric time rounding and zero; other formats stay compatible', () => {
  assert.match(formatReport(sample, 'junit'), /<testsuite[^>]* time="0.035"/);
  const untimed = { ...sample, durationMs: undefined };
  assert.deepEqual(JSON.parse(formatReport(untimed, 'json')), JSON.parse(JSON.stringify(untimed)));
  assert.equal(formatReport(untimed, 'markdown'), formatReport(sample, 'markdown'));
  const zero = {
    ...sample, durationMs: 0, results: [{ ...sample.results[0], durationMs: 0 }, sample.results[1]],
  };
  const xml = formatReport(zero, 'junit');
  assert.match(xml, /<testsuite[^>]* time="0.000"/);
  assert.match(xml, /<testcase name="healthy"[^>]* time="0.000"/);
});

test('JUnit strips all XML 1.0 forbidden characters preserving Unicode symbols', () => {
  const run = structuredClone(sample);
  run.name = 'Teste😀\uFFFE\uFFFF\uD800\u0000';
  run.results[1].attempts[0].checks[0].message = 'Falha\uFDD0\uDC00\u001F';
  const xml = toJUnit(run);
  assert.match(xml, /Teste😀/);
  assert.doesNotMatch(xml, /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u);
});

test('counts report allows only aggregate numeric data, never user-controlled strings', () => {
  const run = structuredClone(sample);
  run.name = 'PRIVATE-COLLECTION';
  run.results[0].id = 'PRIVATE-ID';
  run.results[1].url = 'http://localhost/PRIVATE-URL';
  run.results[1].attempts[0].checks[0].message = 'PRIVATE-ASSERTION';
  run.results[1].attempts[0].error = 'PRIVATE-ERROR';
  run.extra = 'PRIVATE-EXTRA';
  const result = formatReport(run, 'counts');
  assert.deepEqual(JSON.parse(result), { total: 2, passed: 1, failed: 1, success: false });
  assert.doesNotMatch(result, /PRIVATE/);
  assert.throws(() => formatReport({...run, passed: 2}, 'counts'), /Invalid collection run result|totals/i);
});

test('Markdown treats collection labels and failed checks as literal text, not markup', () => {
  const run = structuredClone(sample);
  run.name = 'Título <em>literal</em> & [sample](http://127.0.0.1/example)';
  run.results[1].id = 'id | *literal*\r\n<code>fixture</code>';
  run.results[1].attempts[0].checks[0].message = 'Expected [text](http://127.0.0.1/demo)';
  const report = toMarkdown(run);
  assert.doesNotMatch(report, /<\/?(?:em|code)>|\[sample\]\(|\[text\]\(|http:\/\//);
  assert.match(report, /Título &#60;em&#62;literal&#60;&#47;em&#62;/);
  assert.match(report, /id &#124; &#42;literal&#42; &#60;code&#62;fixture&#60;&#47;code&#62;/);
  assert.match(report, /Expected &#91;text&#93;&#40;http&#58;&#47;&#47;/);
});
