import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

const maxSize = 128 * 1024 * 1024;
const excluded = new Set(['.git', '.github', 'node_modules', '.cache', '.vite', '.parcel-cache', '.idea', '.vscode', 'coverage', 'test-results', 'playwright-report', 'dist', 'dist-firefox', 'thumbs.db', '.ds_store', '.npmrc', '.netrc', '.gitignore', '.gitattributes']);
const secretName = /^(?:\.env(?:\.|$)|id_(?:ed25519|rsa)(?:\.|$)|credentials(?:\.|$)|service[-_]?account(?:\.|$))|\.(?:pem|key|p12|pfx|jks|keystore|kdbx)$/i;
const privateKey = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;

export function versionParts(version) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/.test(version)) {
    throw new Error('Use one to four numeric manifest version components without leading zeros.');
  }
  const parts = version.split('.').map(Number);
  if (!parts.some(Boolean) || parts.some(part => part > 65535)) throw new Error('Manifest version is out of range.');
  return parts;
}

export function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < 4; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

function safeName(name) {
  return typeof name === 'string' && name.length > 0 && !/[\u0000-\u001f\u007f\\:]/.test(name) &&
    name.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part));
}

function validateName(name) {
  if (!safeName(name) || name.split('/').some(part => secretName.test(part) || part.toLowerCase() === '.git')) {
    throw new Error('Package contains an unsafe or private path.');
  }
}

export function validateManifest(source, fileNames) {
  const manifest = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim() || ![2, 3].includes(manifest.manifest_version)) {
    throw new Error('Manifest requires a name and manifest_version 2 or 3.');
  }
  const kind = manifest.theme && typeof manifest.theme === 'object' ? 'theme' : 'extension';
  if (kind === 'extension' && manifest.manifest_version !== 3) throw new Error('Chrome extensions require Manifest V3.');
  versionParts(manifest.version);
  const assets = [manifest.options_page, manifest.options_ui?.page, manifest.devtools_page, manifest.background?.page,
    manifest.background?.service_worker, ...(manifest.background?.scripts ?? []), ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.chrome_url_overrides ?? {})];
  for (const action of [manifest.action, manifest.browser_action, manifest.page_action]) {
    assets.push(action?.default_popup, ...(typeof action?.default_icon === 'string' ? [action.default_icon] : Object.values(action?.default_icon ?? {})));
  }
  for (const script of manifest.content_scripts ?? []) assets.push(...(script.js ?? []), ...(script.css ?? []));
  for (const image of Object.values(manifest.theme?.images ?? {})) assets.push(...[image].flat(Infinity));
  if (manifest.default_locale) assets.push('_locales/' + manifest.default_locale + '/messages.json');
  for (const rule of manifest.declarative_net_request?.rule_resources ?? []) assets.push(rule.path);
  for (const resource of manifest.web_accessible_resources ?? []) {
    for (const asset of typeof resource === 'string' ? [resource] : resource.resources ?? []) {
      if (typeof asset !== 'string' || !safeName(asset.replace(/^\/+/, ''))) throw new Error('Invalid web-accessible resource path.');
      if (!asset.includes('*')) assets.push(asset);
    }
  }
  for (const raw of assets.filter(asset => asset !== undefined)) {
    if (typeof raw !== 'string') throw new Error('Manifest assets must be file paths.');
    const asset = raw.replace(/^\/+/, '');
    validateName(asset);
    if (!fileNames.has(asset)) throw new Error('Missing manifest asset: ' + asset);
  }
  return { name: manifest.name, version: manifest.version, manifestVersion: manifest.manifest_version, kind };
}

function makeZip(files) {
  const local = [];
  const directory = [];
  let offset = 0;
  for (const [name, bytes] of files) {
    const nameBytes = Buffer.from(name);
    if (nameBytes.length > 65535) throw new Error('ZIP path is too long.');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    local.push(header, nameBytes, bytes);
    directory.push(central, nameBytes);
    offset += header.length + nameBytes.length + bytes.length;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, entries, end]);
}

export function inspectZip(bytes) {
  if (bytes.length < 22 || bytes.length > maxSize) throw new Error('Invalid ZIP size.');
  let end = bytes.length - 22;
  const start = Math.max(0, end - 65535);
  while (end >= start && (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)) end -= 1;
  if (end < start || bytes.readUInt32LE(end + 4) !== 0) throw new Error('Invalid ZIP directory.');
  const count = bytes.readUInt16LE(end + 10);
  let entry = bytes.readUInt32LE(end + 16);
  if (count !== bytes.readUInt16LE(end + 8) || entry + bytes.readUInt32LE(end + 12) !== end) throw new Error('Invalid ZIP directory length.');
  const directoryStart = entry;
  const names = new Set();
  const canonicalNames = new Set();
  let manifest;
  let expandedSize = 0;
  for (let index = 0; index < count; index += 1) {
    if (entry + 46 > end || bytes.readUInt32LE(entry) !== 0x02014b50) throw new Error('Invalid ZIP entry.');
    const flags = bytes.readUInt16LE(entry + 8);
    const method = bytes.readUInt16LE(entry + 10);
    const checksum = bytes.readUInt32LE(entry + 16);
    const packed = bytes.readUInt32LE(entry + 20);
    const size = bytes.readUInt32LE(entry + 24);
    const nameSize = bytes.readUInt16LE(entry + 28);
    const mode = bytes.readUInt32LE(entry + 38) >>> 16;
    const local = bytes.readUInt32LE(entry + 42);
    const endName = entry + 46 + nameSize;
    const name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(entry + 46, endName));
    entry = endName + bytes.readUInt16LE(entry + 30) + bytes.readUInt16LE(entry + 32);
    const isDirectory = name.endsWith('/');
    const path = isDirectory ? name.slice(0, -1) : name;
    validateName(path);
    const canonical = path.normalize('NFC').toLowerCase();
    if (canonicalNames.has(canonical) || (mode & 0xf000) === 0xa000 || (flags & 1) || ![0, 8].includes(method)) throw new Error('ZIP has a duplicate or unsupported entry.');
    canonicalNames.add(canonical);
    expandedSize += size;
    if (entry > end || expandedSize > maxSize || local + 30 > directoryStart || bytes.readUInt32LE(local) !== 0x04034b50) throw new Error('Invalid or oversized ZIP entry.');
    const localNameSize = bytes.readUInt16LE(local + 26);
    const startData = local + 30 + localNameSize + bytes.readUInt16LE(local + 28);
    if (bytes.subarray(local + 30, local + 30 + localNameSize).toString('utf8') !== name || bytes.readUInt16LE(local + 8) !== method || startData + packed > directoryStart) throw new Error('Inconsistent ZIP entry.');
    const compressed = bytes.subarray(startData, startData + packed);
    const body = method === 8 ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, size) }) : compressed;
    if (body.length !== size || crc32(body) !== checksum || (isDirectory && size)) throw new Error('ZIP integrity check failed.');
    if (isDirectory) continue;
    if (privateKey.test(body.toString('latin1'))) throw new Error('A package file contains a private key.');
    names.add(name);
    if (name === 'manifest.json') manifest = body.toString('utf8');
  }
  if (entry !== end || !manifest) throw new Error('ZIP must contain one manifest.json at its root.');
  return { ...validateManifest(manifest, names), files: [...names].sort(), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function packageDirectory(inputPath, workspacePath = '.') {
  const root = resolve(inputPath);
  const workspace = await realpath(workspacePath);
  if (await realpath(root) !== root || !(root === workspace || root.startsWith(workspace + sep))) {
    throw new Error('The package directory must be inside the workspace without symlinks.');
  }
  const files = new Map();
  let size = 0;
  async function walk(dir) {
    const children = await readdir(dir);
    children.sort();
    for (const name of children) {
      const lower = name.toLowerCase();
      if (excluded.has(lower) || secretName.test(name) || /\.(?:zip|crx|map)$/i.test(name)) continue;
      const full = join(dir, name);
      const key = relative(root, full).split(sep).join('/');
      validateName(key);
      const stat = await lstat(full);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error('Unsupported file in package: ' + key);
      if (stat.isDirectory()) await walk(full);
      else {
        size += stat.size;
        if (size > maxSize || files.size >= 10000) throw new Error('Package exceeds the size or file-count limit.');
        files.set(key, await readFile(full));
      }
    }
  }
  await walk(root);
  const bytes = makeZip(files);
  return { bytes, inventory: inspectZip(bytes) };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [input, output] = process.argv.slice(2);
    if (!input || !output) throw new Error('Usage: node package.mjs <package-directory> <output.zip>');
    const { bytes, inventory } = await packageDirectory(input);
    await writeFile(output, bytes, { flag: 'wx' });
    await writeFile(output + '.sha256', inventory.sha256 + '  ' + output.split(/[\\/]/).pop() + '\n', { flag: 'wx' });
    await writeFile(output + '.json', JSON.stringify(inventory, null, 2) + '\n', { flag: 'wx' });
    console.log('Validated ' + inventory.files.length + ' files, version ' + inventory.version + '.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
