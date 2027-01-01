import { constants } from 'node:fs';
import { lstat, stat, open, writeFile, mkdtemp, link, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCollection, validateCollection } from './collection.js';
import { formatReport } from './report.js';
import { rejectDuplicateKeys } from './assertions.js';

export const HELP = [
  'API Test Studio — collection runner (Node.js 22)',
  'Usage: node src/collection-cli.js --file collection.json [options]',
  '',
  'Options:',
  '  --file PATH          JSON collection (required)',
  '  --validate-only      Validate locally without HTTP or report files',
  '  --list-cases         List exact case IDs locally without HTTP',
  '  --summarize          Summarize effective settings locally without HTTP',
  '  --format FORMAT      json | markdown | junit | counts (default json)',
  '  --output PATH        Create a new report file (never overwrite)',
  '  --concurrency N      Concurrent cases, 1 to 8 (default 2)',
  '  --case-id ID         Execute one exact case ID after full validation',
  '  --help               Show this help',
  '',
  'Exit codes: 0 all pass, 1 failed checks, 2 invalid input/runtime error.',
].join('\n');

export function parseOptions(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      tokens: true,
      options: {
        file: { type: 'string' },
        format: { type: 'string' },
        output: { type: 'string' },
        concurrency: { type: 'string' },
        'case-id': { type: 'string' },
        help: { type: 'boolean' },
        'validate-only': { type: 'boolean' },
        'list-cases': { type: 'boolean' },
        summarize: { type: 'boolean' },
      },
    });
  } catch {
    // Node's parser errors can contain untrusted option names or values.
    throw new TypeError('Invalid CLI option or missing value; use --help');
  }
  // Every option is scalar. Reject duplicate names before accessing any input
  // or starting a request; parseArgs otherwise silently keeps the last value.
  const names = parsed.tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(names).size !== names.length) throw new TypeError('Duplicate CLI option; specify each option once');
  const { values, positionals } = parsed;
  if (positionals.length) throw new TypeError('Unexpected positional arguments');
  if (values.help) return { help: true };
  if (!values.file) throw new TypeError('--file is required');
  if (values.summarize) {
    if (['validate-only', 'list-cases', 'output', 'format', 'concurrency', 'case-id'].some(key => values[key] !== undefined)) {
      throw new TypeError('--summarize cannot be combined with other execution or validation options');
    }
    return { file: resolve(values.file), summarize: true };
  }
  if (values['list-cases']) {
    if (['validate-only', 'output', 'format', 'concurrency', 'case-id'].some(key => values[key] !== undefined)) {
      throw new TypeError('--list-cases cannot be combined with other execution or validation options');
    }
    return { file: resolve(values.file), listCases: true };
  }
  if (values['validate-only']) {
    if (values.output !== undefined || values.format !== undefined || values.concurrency !== undefined || values['case-id'] !== undefined) {
      throw new TypeError('--validate-only cannot be combined with --output, --format, --concurrency or --case-id');
    }
    return { file: resolve(values.file), validateOnly: true };
  }
  const format = values.format ?? 'json';
  if (!['json', 'markdown', 'junit', 'counts'].includes(format)) {
    throw new RangeError('--format must be json, markdown, junit or counts');
  }
  if (values.concurrency !== undefined && !/^[0-9]+$/.test(values.concurrency)) {
    throw new RangeError('--concurrency must be a decimal integer from 1 to 8');
  }
  const concurrency = values.concurrency === undefined ? 2 : Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new RangeError('--concurrency must be from 1 to 8');
  }
  const file = resolve(values.file);
  if (values.output === '') throw new TypeError('--output requires a nonempty path');
  const output = values.output === undefined ? null : resolve(values.output);
  if (output && file === output) throw new TypeError('Output must not overwrite input');
  const caseId = values['case-id'];
  if (caseId !== undefined && (!caseId.trim() || caseId.length > 100)) {
    throw new TypeError('--case-id requires nonempty text of at most 100 characters');
  }
  return { file, format, output, concurrency, ...(caseId === undefined ? {} : { caseId }) };
}

// Compare metadata on the same open descriptor. A concurrent in-place edit
// or replacement can invalidate even syntactically valid bytes; refusing it
// prevents execution of a potentially mixed collection.
function unchangedDuringRead(before, after) {
  return ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs']
    .every(field => before[field] === after[field]);
}

export async function loadCollection(file) {
  const limit = 128 * 1024;
  // Check the final name first, then verify the descriptor opened the same
  // file. POSIX flags also reject a swapped final symlink or FIFO.
  let before, handle;
  try {
    before = await lstat(file, { bigint: true });
    if (!before.isFile()) throw new TypeError('Collection path must be a regular file');
    handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) |
      (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error instanceof TypeError && !error.code) throw error;
    throw new Error('Cannot open collection regular file');
  }
  let raw;
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino) {
      throw new TypeError('Collection path must be the same regular file');
    }
    if (info.size > limit) throw new RangeError('Collection file exceeds 128 KiB');
    // Read at most limit + 1 bytes even if the file grows after stat().
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > limit) throw new RangeError('Collection file exceeds 128 KiB');
    const after = await handle.stat({ bigint: true });
    const current = await lstat(file, { bigint: true });
    if (!unchangedDuringRead(info, after) || BigInt(length) !== info.size ||
        !current.isFile() || current.dev !== after.dev || current.ino !== after.ino) {
      throw new Error('Collection changed during reading; retry with a stable file');
    }
    raw = buffer.subarray(0, length);
  } catch (error) {
    if (error.code) throw new Error('Cannot read collection file');
    throw error;
  } finally {
    await handle.close();
  }
  let parsed, text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError('Collection file must contain valid JSON encoded as UTF-8');
  }
  rejectDuplicateKeys(text);
  validateCollection(parsed);
  return parsed;
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let counts = false;
  let validateOnly = false;
  let listCases = false;
  let summarize = false;
  try {
    const options = parseOptions(argv);
    counts = options.format === 'counts';
    validateOnly = options.validateOnly === true;
    listCases = options.listCases === true;
    summarize = options.summarize === true;
    if (options.help) {
      stdout.write(HELP + '\n');
      return 0;
    }
    const collection = await loadCollection(options.file);
    if (summarize) {
      // Use normalized settings, including inherited defaults.
      const { cases } = validateCollection(collection);
      const summary = { total: cases.length, methods: { GET: 0, HEAD: 0 },
        expectedStatuses: {}, casesWithRetries: 0, assertions: 0 };
      for (const item of cases) {
        summary.methods[item.method]++;
        summary.expectedStatuses[item.expectedStatus] = (summary.expectedStatuses[item.expectedStatus] ?? 0) + 1;
        if (item.retries > 0) summary.casesWithRetries++;
        summary.assertions += item.assertions.length;
      }
      stdout.write(JSON.stringify(summary) + '\n');
      return 0;
    }
    if (listCases) {
      stdout.write(JSON.stringify({ total: collection.cases.length, ids: collection.cases.map(item => item.id) }).replace(/[\u007f-\u009f\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')) + '\n');
      return 0;
    }
    if (validateOnly) {
      stdout.write(JSON.stringify({ valid: true, total: collection.cases.length }) + '\n');
      return 0;
    }
    if (options.output) {
      // Fail before making requests when a report already exists. The final
      // exclusive creation is still required for competing writers.
      try {
        await lstat(options.output);
        throw new Error('Output already exists; choose a new report path');
      } catch (error) {
        if (error.code !== 'ENOENT') {
          if (error.code) throw new Error('Cannot inspect report destination');
          throw error;
        }
      }
      // A missing/non-directory parent is an invalid destination, not a
      // reason to contact endpoints before discovering the report cannot fit.
      try {
        if (!(await stat(dirname(options.output))).isDirectory()) throw new Error();
      } catch {
        throw new Error('Report destination requires an existing directory');
      }
    }
    const selected = options.caseId === undefined ? collection : {
      ...collection, cases: collection.cases.filter(item => item.id === options.caseId),
    };
    if (selected.cases.length === 0) throw new TypeError('Selected case ID not found');
    const result = await runCollection(selected, { concurrency: options.concurrency });
    const report = formatReport(result, options.format);
    if (options.output) {
      try {
        // Write the complete report in a private sibling directory first.
        // A hard link publishes it exclusively, never exposing partial bytes
        // at the requested path or replacing another writer's report.
        const temporary = await mkdtemp(join(dirname(options.output), '.api-test-studio-'));
        try {
          const staged = join(temporary, 'report');
          await writeFile(staged, report, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
          await link(staged, options.output);
        } finally {
          try {
            await rm(temporary, { recursive: true, force: true });
          } catch {
            stderr.write('Warning: temporary report cleanup failed.\n');
          }
        }
      } catch (error) {
        if (error.code === 'EEXIST') {
          throw new Error('Output already exists; choose a new report path');
        }
        throw new Error('Cannot write report file');
      }
      stderr.write(counts ? 'Report written.\n' : 'Report written to ' + options.output + '\n');
    } else {
      stdout.write(report);
    }
    return result.success ? 0 : 1;
  } catch (error) {
    stderr.write(summarize ? 'Error: collection summary refused.\n' : listCases ? 'Error: collection listing refused.\n' : validateOnly ? 'Error: collection validation refused.\n' :
      counts ? 'Error: collection or report operation refused.\n' : 'Error: ' + error.message + '\n');
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await runCli(process.argv.slice(2));
}
