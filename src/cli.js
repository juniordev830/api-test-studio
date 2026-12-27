import { checkEndpoint } from './test-api.js';
import { parseArgs } from 'node:util';

function decimal(value, label) {
  if (value.length === 0 || /[^0-9]/u.test(value)) {
    throw new TypeError(`${label} must be a decimal integer`);
  }
  return Number(value);
}

try {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      tokens: true,
      options: { method: { type: 'string' }, timeout: { type: 'string' }, 'max-duration': { type: 'string' }, 'content-type': { type: 'string' } },
    });
  } catch {
    throw new TypeError('Invalid CLI option or missing value; see usage in README');
  }
  // Every option is scalar. Reject duplicate names before accessing any input
  // or starting a request; parseArgs otherwise silently keeps the last value.
  const names = parsed.tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(names).size !== names.length) throw new TypeError('Duplicate CLI option; specify each option once');
  const { values, positionals } = parsed;
  if (positionals.length < 1 || positionals.length > 2) {
    throw new Error('Usage: node src/cli.js URL [status] [--method GET|HEAD] [--timeout ms] [--max-duration ms] [--content-type MIME]');
  }
  const [endpoint, status = '200'] = positionals;
  const options = {
    method: values.method?.toUpperCase() ?? 'GET',
    timeoutMs: values.timeout === undefined ? 5000 : decimal(values.timeout, 'Timeout'),
    ...(values['max-duration'] === undefined ? {} : { maxDurationMs: decimal(values['max-duration'], 'Maximum duration') }),
    ...(values['content-type'] === undefined ? {} : { expectedContentType: values['content-type'] }),
  };
  const output = await checkEndpoint(endpoint, decimal(status, 'Expected status'), fetch, options);
  console.log(JSON.stringify(output, null, 2));
  if (!output.passed) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
