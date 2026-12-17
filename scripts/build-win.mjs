// Construit la version portable Windows (x64) : dossier + archive .zip
// Aucune installation requise côté utilisateur : on dézippe et on lance BEK_ARCHITECT.exe
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import * as ResEdit from 'resedit';
import * as PELibrary from 'pe-library';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const electronVersion = require('electron/package.json').version;
const { downloadArtifact } = require('@electron/get');
const asar = require('@electron/asar');

const APP = 'BEK_ARCHITECT';
const dist = path.join(root, 'dist');
const out = path.join(dist, APP);
const staging = path.join(dist, 'app-staging');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

console.log(`Electron ${electronVersion} win32-x64…`);
const zip = await downloadArtifact({ version: electronVersion, platform: 'win32', arch: 'x64', artifactName: 'electron' });
execFileSync('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, out]);

// Langues : on ne garde que le français et l'anglais
for (const f of fs.readdirSync(path.join(out, 'locales'))) if (!/^(fr|en-US)\.pak$/.test(f)) fs.rmSync(path.join(out, 'locales', f));
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
fs.renameSync(path.join(out, 'electron.exe'), path.join(out, `${APP}.exe`));

// Code de l'application -> resources/app.asar
fs.mkdirSync(staging, { recursive: true });
for (const f of ['main.js', 'preload.js']) fs.copyFileSync(path.join(root, f), path.join(staging, f));
fs.cpSync(path.join(root, 'renderer'), path.join(staging, 'renderer'), { recursive: true });
fs.mkdirSync(path.join(staging, 'build'));
fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(staging, 'build', 'icon.png'));
const appPkg = { name: pkg.name, productName: pkg.productName, version: pkg.version, description: pkg.description, main: 'main.js', author: pkg.author };
fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify(appPkg, null, 2));
await asar.createPackage(staging, path.join(out, 'resources', 'app.asar'));
fs.rmSync(staging, { recursive: true, force: true });

// Icône et informations de version de l'exécutable (sans Wine)
const exePath = path.join(out, `${APP}.exe`);
const exe = PELibrary.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(exe);
const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(root, 'build', 'icon.ico')));
const iconGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const groupId = iconGroups.length ? iconGroups[0].id : 1;
const lang = iconGroups.length ? iconGroups[0].lang : 1033;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, iconFile.icons.map((i) => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
const [ma, mi, pa] = pkg.version.split('.').map(Number);
vi.setFileVersion(ma, mi, pa, 0, 1033);
vi.setProductVersion(ma, mi, pa, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  FileDescription: "BEK'_ARCHITECT",
  ProductName: "BEK'_ARCHITECT",
  CompanyName: "BEK'_ARCHITECT",
  InternalName: APP,
  OriginalFilename: `${APP}.exe`,
  LegalCopyright: `© ${new Date().getFullYear()}`,
});
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));

fs.copyFileSync(path.join(root, 'LISEZ-MOI.txt'), path.join(out, 'LISEZ-MOI.txt'));

// Archive zip
const zipName = `${APP}-${pkg.version}-portable-win64.zip`;
execFileSync('python3', ['-c', `
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
base = os.path.dirname(src)
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d, _, files in os.walk(src):
        for f in files:
            p = os.path.join(d, f)
            z.write(p, os.path.relpath(p, base))
`, out, path.join(dist, zipName)]);
console.log('OK ->', path.join(dist, zipName), (fs.statSync(path.join(dist, zipName)).size / 1e6).toFixed(1), 'Mo');
