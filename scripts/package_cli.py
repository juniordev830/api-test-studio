"""Create deterministic local CLI ZIP; no publishing or dependency download."""
import argparse
import hashlib
import os
import stat
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PREFIX = 'api-test-studio-0.1.0/'
MAX_SOURCE_BYTES = 2 * 1024 * 1024
EXAMPLE_SHA = '6538f192ecceb624b71a927b5cd669b9aa90e15cf7ec3429fbfd10e2a86fae89'
FILES = (
    'package.json', 'src/assertions.js', 'src/cli.js',
    'src/collection-cli.js', 'src/collection.js', 'src/report-url.js',
    'src/report.js', 'src/test-api.js', 'examples/collection.json',
    'examples/demo.mjs', 'docs/USO_CANDIDATO.md',
)


def read_source(source):
    before = source.lstat()
    if (source.resolve(strict=True) != source or not stat.S_ISREG(before.st_mode)
            or before.st_nlink != 1):
        raise ValueError('Non-regular or aliased package source')
    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0)
    flags |= getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(source, flags), 'rb') as stream:
        opened = os.fstat(stream.fileno())
        if (not stat.S_ISREG(opened.st_mode) or opened.st_nlink != 1
                or not os.path.samestat(before, opened)):
            raise ValueError('Package source changed while opening')
        if opened.st_size > MAX_SOURCE_BYTES:
            raise ValueError('Package source exceeds 2 MiB')
        content = stream.read(MAX_SOURCE_BYTES + 1)
        if len(content) > MAX_SOURCE_BYTES:
            raise ValueError('Package source exceeds 2 MiB')
    return content


def build(destination):
    entries = {}
    for name in FILES:
        source = ROOT / name
        entries[name] = read_source(source)
        if name == 'examples/collection.json' and hashlib.sha256(entries[name]).hexdigest() != EXAMPLE_SHA:
            raise ValueError('Example must remain the approved synthetic fixture')
    entries['SHA256SUMS'] = ''.join(
        f'{hashlib.sha256(content).hexdigest()}  {name}\n'
        for name, content in sorted(entries.items())).encode()
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0)
    with os.fdopen(os.open(destination, flags, 0o600), 'wb') as out:
        created = os.fstat(out.fileno())
        try:
            with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_STORED) as archive:
                for name, content in sorted(entries.items()):
                    info = zipfile.ZipInfo(PREFIX + name, (1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.external_attr = 0o100644 << 16
                    archive.writestr(info, content)
            out.flush()
        except BaseException:
            # Only remove our own partial file, not a replacement from another
            # writer. This check is best effort, not an atomic compare/unlink.
            try:
                current = destination.lstat()
                if stat.S_ISREG(current.st_mode) and os.path.samestat(created, current):
                    destination.unlink()
            except OSError:
                pass  # Preserve the original write error.
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    try:
        build(args.destination)
    except (OSError, ValueError):
        parser.exit(2, 'Package refused; check source and exclusive destination.\n')


if __name__ == '__main__':
    main()
