"""Create deterministic local CLI ZIP; no publishing or dependency download."""
import argparse
import hashlib
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PREFIX = 'api-test-studio-0.1.0/'
EXAMPLE_SHA = '6538f192ecceb624b71a927b5cd669b9aa90e15cf7ec3429fbfd10e2a86fae89'
FILES = (
    'package.json', 'src/assertions.js', 'src/cli.js',
    'src/collection-cli.js', 'src/collection.js', 'src/report-url.js',
    'src/report.js', 'src/test-api.js', 'examples/collection.json',
    'examples/demo.mjs', 'docs/USO_CANDIDATO.md',
)


def build(destination):
    entries = {}
    for name in FILES:
        source = ROOT / name
        if source.resolve(strict=True) != source or not source.is_file():
            raise ValueError('Non-regular package source')
        entries[name] = source.read_bytes()
        if name == 'examples/collection.json' and hashlib.sha256(entries[name]).hexdigest() != EXAMPLE_SHA:
            raise ValueError('Example must remain the approved synthetic fixture')
    entries['SHA256SUMS'] = ''.join(
        f'{hashlib.sha256(content).hexdigest()}  {name}\n'
        for name, content in sorted(entries.items())).encode()
    with destination.open('xb') as out:
        try:
            with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_STORED) as archive:
                for name, content in sorted(entries.items()):
                    info = zipfile.ZipInfo(PREFIX + name, (1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.external_attr = 0o100644 << 16
                    archive.writestr(info, content)
        except BaseException:
            destination.unlink()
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
