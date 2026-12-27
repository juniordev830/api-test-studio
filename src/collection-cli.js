import { constants } from 'node:fs';
import { lstat, stat, open, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCollection, validateCollection } from './collection.js';
import { formatReport } from './report.js';

export const HELP = [
  'API Test Studio — collection runner (Node.js 22)',
  'Usage: node src/collection-cli.js --file collection.json [options]',
  '',
  'Options:',
  '  --file PATH          JSON collection (required)',
  '  --validate-only      Validate locally without HTTP or report files',
  '  --format FORMAT      json | markdown | junit | counts (default json)',
  '  --output PATH        Create a new report file (never overwrite)',
  '  --concurrency N      Concurrent cases, 1 to 8 (default 2)',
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
        help: { type: 'boolean' },
        'validate-only': { type: 'boolean' },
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
  if (values['validate-only']) {
    if (values.output !== undefined || values.format !== undefined || values.concurrency !== undefined) {
      throw new TypeError('--validate-only cannot be combined with --output, --format or --concurrency');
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
  return { file, format, output, concurrency };
}

// JSON.parse intentionally accepts duplicate members (last wins). Scan only
// syntactically valid, bounded input, tracking keys within each object. Decode
// key escapes so "name" and "\u006eame" cannot silently override each other.
function rejectDuplicateKeys(text) {
  const stack = [];
  const colon = /\s*:/y;
  for (const token of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    const value = token[0];
    if (value === '{') stack.push(new Set());
    else if (value === '[') stack.push(null);
    else if (value === '}' || value === ']') stack.pop();
    else {
      colon.lastIndex = token.index + value.length;
      if (stack.at(-1) && colon.test(text)) {
        const key = JSON.parse(value);
        const keys = stack.at(-1);
        if (keys.has(key)) throw new TypeError('Duplicate JSON object key');
        keys.add(key);
      }
    }
  }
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
  try {
    const options = parseOptions(argv);
    counts = options.format === 'counts';
    validateOnly = options.validateOnly === true;
    if (options.help) {
      stdout.write(HELP + '\n');
      return 0;
    }
    const collection = await loadCollection(options.file);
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
    const result = await runCollection(collection, { concurrency: options.concurrency });
    const report = formatReport(result, options.format);
    if (options.output) {
      try {
        // Exclusive creation also rejects aliases to input and concurrent writers.
        await writeFile(options.output, report, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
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
    stderr.write(validateOnly ? 'Error: collection validation refused.\n' :
      counts ? 'Error: collection or report operation refused.\n' : 'Error: ' + error.message + '\n');
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await runCli(process.argv.slice(2));
}
