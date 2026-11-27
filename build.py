"""Build the Firefox/Zen package into dist/."""
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
SHIP = ['manifest.json', 'background.js', 'README.md', 'content', 'icons', 'options', 'popup', 'utils']

version = json.loads((ROOT / 'manifest.json').read_text())['version']
(ROOT / 'dist').mkdir(exist_ok=True)
package = ROOT / 'dist' / f'iitg-autologin-nplus-{version}-firefox.xpi'
with zipfile.ZipFile(package, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in SHIP:
        source = ROOT / name
        for path in sorted(source.rglob('*')) if source.is_dir() else [source]:
            if path.is_file() and not path.name.startswith('.'):
                z.write(path, path.relative_to(ROOT).as_posix())
print(package.relative_to(ROOT))
