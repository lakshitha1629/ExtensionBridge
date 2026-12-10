import { posix } from 'node:path';
import { z } from 'zod';
import { versionParts } from '../packaging/package.mjs';

export const safePath = z.string().max(240).refine(path => path === '.' || path.split('/').every(segment =>
  /^[\w.@-]+$/.test(segment) && segment !== '.' && segment !== '..' && !segment.endsWith('.')), 'Use a repository-relative path.');
export const gitBranch = z.string().min(1).max(200).regex(/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/)
  .refine(branch => !branch.includes('..') && !branch.endsWith('/') && !branch.endsWith('.') &&
    branch.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock')));
export const projectInput = z.object({
  manifest: safePath,
  kind: z.enum(['extension', 'theme']),
  manager: z.enum(['none', 'npm', 'pnpm', 'yarn']),
  buildDir: safePath,
  outputDir: safePath,
  buildScript: z.string().regex(/^[A-Za-z0-9:_-]{1,60}$/).default('build'),
  checks: z.array(z.enum(['lint', 'test', 'type-check'])).max(3).default([]),
});
export type Project = z.infer<typeof projectInput> & { framework: string; version: string; name: string };

type RepositoryFiles = { paths: string[]; read(path: string): Promise<string> };

export async function detectProjects({ paths, read }: RepositoryFiles): Promise<Project[]> {
  const files = new Set(paths);
  const manifests = paths.filter(path => /(^|\/)manifest\.json$/.test(path) &&
    safePath.safeParse(path).success && !/(^|\/)(dist[^/]*|node_modules|fixtures|examples|\.wxt|\.plasmo)(\/|$)/.test(path));
  if (manifests.length > 30) throw new Error('More than 30 manifests were found. Select a smaller repository.');
  return Promise.all(manifests.map(async manifestPath => {
    const manifest = JSON.parse((await read(manifestPath)).replace(/^\uFEFF/, ''));
    const source = posix.dirname(manifestPath);
    const kind = manifest.theme ? 'theme' : 'extension';
    versionParts(manifest.version);
    if (typeof manifest.name !== 'string' || ![2, 3].includes(manifest.manifest_version)) throw new Error('Invalid manifest: ' + manifestPath);
    const json: Record<string, unknown> = {};
    const packageDirs: string[] = [];
    for (let dir = source;; dir = posix.dirname(dir)) {
      packageDirs.push(dir);
      if (dir === '.') break;
    }
    const buildDir = packageDirs.find(dir => files.has(posix.join(dir, 'package.json'))) ?? source;
    const packagePath = posix.join(buildDir, 'package.json');
    if (kind === 'extension' && files.has(packagePath)) Object.assign(json, JSON.parse(await read(packagePath)));
    const scripts = z.record(z.string(), z.string()).safeParse(json.scripts).data ?? {};
    const deps = { ...(json.dependencies as object), ...(json.devDependencies as object) };
    const framework = 'wxt' in deps ? 'WXT' : 'plasmo' in deps ? 'Plasmo' : 'vite' in deps ? 'Vite'
      : 'webpack' in deps ? 'Webpack' : 'react' in deps ? 'React' : 'typescript' in deps ? 'TypeScript' : kind === 'theme' ? 'Chrome theme' : 'Vanilla extension';
    const packageManager = typeof json.packageManager === 'string' ? json.packageManager.split('@')[0] : '';
    const lockfiles = [...packageDirs.slice(packageDirs.indexOf(buildDir))].flatMap(dir =>
      ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock'].filter(file => files.has(posix.join(dir, file))));
    const manager = !scripts.build ? 'none' : packageManager === 'pnpm' || lockfiles.includes('pnpm-lock.yaml') ? 'pnpm'
      : packageManager === 'yarn' || lockfiles.includes('yarn.lock') ? 'yarn' : 'npm';
    const output = framework === 'WXT' ? '.output/chrome-mv3' : framework === 'Plasmo' ? 'build/chrome-mv3-prod' : 'dist';
    return {
      manifest: manifestPath, kind, manager, buildDir, outputDir: manager === 'none' ? source : posix.join(buildDir, output),
      framework, version: manifest.version, name: manifest.name, buildScript: 'build',
      checks: (['lint', 'test', 'type-check'] as const).filter(check => Object.hasOwn(scripts, check)),
    };
  }));
}
