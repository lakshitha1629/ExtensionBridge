import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fastify from 'fastify';
import { z } from 'zod';
import { connectionManager } from '../../packages/authentication/connections.ts';
import { chromeStore, itemInput, parseItemReference } from '../../packages/chrome-webstore/client.ts';
import { gitBranch } from '../../packages/core/projects.ts';
import { generateWorkflow, workflowInput, type WorkflowConfig } from '../../packages/core/workflow.ts';
import { authorizeRepo, configurationPr, inspectRepo, installations, repositories, selectionInput, startDryRun } from '../../packages/github/client.ts';

const providers = z.enum(['github', 'google']);
const account = z.string().regex(/^\d{1,64}$/);
const itemKey = z.number().int().positive();
const branchRequest = selectionInput.extend({ branch: gitBranch });
const createRequest = z.object({ selection: selectionInput, config: workflowInput, approved: z.literal(true) });
const migrations = [
  'CREATE TABLE items (id INTEGER PRIMARY KEY, publisher TEXT NOT NULL, item TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, UNIQUE(publisher, item));',
  'CREATE TABLE pipelines (url TEXT PRIMARY KEY, installation INTEGER NOT NULL, owner TEXT NOT NULL, repo TEXT NOT NULL, branch TEXT NOT NULL, workflow TEXT NOT NULL, mode TEXT NOT NULL);',
  'ALTER TABLE pipelines ADD COLUMN build_signature TEXT;',
];

function buildSignature(config: WorkflowConfig) {
  const { manager, buildDir, outputDir, buildScript, checks } = config.project;
  return JSON.stringify({ manager, buildDir, outputDir, buildScript, checks: [...new Set(checks)].sort() });
}

export function createServer(options: { port: number; database: string; env?: NodeJS.ProcessEnv; assets?: boolean }) {
  const { port, database, assets = true, env = process.env } = options;
  const host = '127.0.0.1:' + port;
  const origin = 'http://' + host;
  const app = fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: false });
  const connections = connectionManager(origin, env);
  const db = new DatabaseSync(database);
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
  if (version > migrations.length) throw new Error('Upgrade ExtensionBridge to open this database.');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let index = version; index < migrations.length; index += 1) db.exec(migrations[index]);
    db.exec('PRAGMA user_version = ' + migrations.length);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  app.addHook('onClose', async () => db.close());
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'Cache-Control': 'no-store',
    });
    if (request.headers.host !== host) return reply.code(421).send({ error: 'Use ' + origin + '.' });
    if (!request.url.startsWith('/api/')) return;
    const fetchSite = request.headers['sec-fetch-site'];
    if ((fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') ||
      (request.headers.origin && request.headers.origin !== origin) ||
      (request.method !== 'GET' && (request.headers.origin !== origin || request.headers['x-extensionbridge'] !== '1'))) {
      return reply.code(403).send({ error: 'Open the local ExtensionBridge dashboard to make this request.' });
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid configuration.', fields: error.issues.map(issue => issue.path.join('.')) });
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
    if (status >= 400 && status < 600) {
      return reply.code(422).send({ error: 'GitHub returned ' + status + '. Check installation permissions, repository access, and branch rules.' });
    }
    const safeError = error instanceof Error && error.constructor === Error ? error.message : 'The operation could not be completed.';
    return reply.code(400).send({ error: safeError });
  });

  app.get('/api/health', async () => ({ ready: true }));
  app.get('/api/connections', async () => connections.info());
  app.post('/api/connections/start', async (request, reply) => {
    const { provider, write } = z.object({ provider: providers, write: z.boolean().default(false) }).parse(request.body);
    const { state, url } = connections.start(provider, write);
    reply.header('Set-Cookie', 'bridge_' + provider + '=' + state + '; Path=/oauth/' + provider + '; HttpOnly; SameSite=Lax; Max-Age=300');
    return { url };
  });
  app.get('/oauth/:provider', async (request, reply) => {
    const provider = providers.parse((request.params as { provider: string }).provider);
    const cookieKey = 'bridge_' + provider + '=';
    const cookie = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieKey))?.slice(cookieKey.length) ?? '';
    reply.header('Set-Cookie', cookieKey + '; Path=/oauth/' + provider + '; HttpOnly; SameSite=Lax; Max-Age=0');
    try {
      const { state, code } = z.object({ state: z.string().regex(/^[\w-]{43}$/), code: z.string().min(1).max(2048) }).parse(request.query);
      await connections.complete(provider, state, cookie, code);
      return reply.redirect('/?connection=connected#connections');
    } catch {
      return reply.redirect('/?connection=failed#connections');
    }
  });
  app.post('/api/connections/disconnect', async request => {
    const { provider, id, revoke } = z.object({ provider: providers, id: account.optional(), revoke: z.boolean().default(false) }).parse(request.body);
    if (provider === 'google' && !id) throw new Error('Select a Google account.');
    await connections.disconnect(provider, id ?? '', revoke);
    return { ok: true };
  });

  app.get('/api/items', async () => db.prepare('SELECT id, publisher, item, name, kind FROM items ORDER BY name, id').all());
  app.post('/api/items/import', async request => parseItemReference(z.object({ reference: z.string().max(1000) }).parse(request.body).reference));
  app.post('/api/items', async (request, reply) => {
    const input = itemInput.parse(request.body);
    const result = db.prepare('INSERT INTO items(publisher, item, name, kind) VALUES(?,?,?,?) ON CONFLICT DO NOTHING')
      .run(input.publisher, input.item, input.name, input.kind);
    if (!result.changes) throw new Error('This Chrome Web Store item is already registered.');
    return reply.code(201).send({ ...input, id: Number(result.lastInsertRowid) });
  });
  app.post('/api/items/status', async request => {
    const { id, connection } = z.object({ id: itemKey, connection: account }).parse(request.body);
    const row = itemInput.safeParse(db.prepare('SELECT publisher, item, name, kind FROM items WHERE id=?').get(id));
    if (!row.success) throw new Error('Select a registered item.');
    const result = await chromeStore(row.data.publisher, row.data.item, () => connections.googleAccess(connection)).status();
    return result;
  });

  app.get('/api/github/installations', async () => installations(await connections.githubAccess()));
  app.get('/api/github/repositories', async request => {
    const { installation } = z.object({ installation: z.coerce.number().int().positive() }).parse(request.query);
    return repositories(await connections.githubAccess(), installation);
  });
  app.post('/api/github/branches', async request => {
    const selection = selectionInput.parse(request.body);
    const client = await connections.githubAccess();
    const repo = await authorizeRepo(client, selection);
    const results = await client.paginate(client.rest.repos.listBranches, { ...repo, per_page: 100 });
    return results.map(branch => ({ name: branch.name, protected: branch.protected }));
  });
  app.post('/api/github/inspect', async request => {
    const { branch, ...selection } = branchRequest.parse(request.body);
    return inspectRepo(await connections.githubAccess(), selection, branch);
  });
  app.post('/api/workflows/preview', async request => {
    const result = generateWorkflow(request.body);
    return { path: result.workflowPath, content: result.content, files: result.files };
  });
  app.post('/api/workflows/dry-run', async request => {
    const { selection, config } = createRequest.parse(request.body);
    if (config.mode !== 'dry-run') throw new Error('An isolated test branch can only run in dry-run mode.');
    const result = await startDryRun(await connections.githubAccess(), selection, config);
    const repository = 'https://github.com/' + selection.owner + '/' + selection.repo;
    const url = repository + '/actions?query=branch%3A' + encodeURIComponent(result.branch);
    db.prepare('INSERT OR IGNORE INTO pipelines(url, installation, owner, repo, branch, workflow, mode, build_signature) VALUES(?,?,?,?,?,?,?,?)').run(
      url, selection.installation, selection.owner, selection.repo, result.branch, result.workflow, config.mode, buildSignature(config),
    );
    return { ...result, url };
  });
  app.post('/api/workflows/pull-request', async request => {
    const { selection, config } = createRequest.parse(request.body);
    const generated = generateWorkflow(config);
    const client = await connections.githubAccess();
    const signature = buildSignature(config);
    let verifiedCommit: string | undefined;
    if (config.mode !== 'dry-run') {
      const repo = await authorizeRepo(client, selection);
      const dryRuns = db.prepare(
        "SELECT workflow FROM pipelines WHERE installation=? AND owner=? COLLATE NOCASE AND repo=? COLLATE NOCASE AND branch=? AND mode='dry-run' AND build_signature=?",
      ).all(selection.installation, repo.owner, repo.repo, config.branch, signature);
      if (!dryRuns.length) throw new Error('Create and complete a dry run with these build settings and branch before proposing production publication.');
      const { data: branch } = await client.rest.repos.getBranch({ ...repo, branch: config.branch });
      if (config.trigger === 'push' && !branch.protected) throw new Error('Protect the deployment branch before enabling publication on push.');
      for (const dryRun of dryRuns) {
        try {
          const { data } = await client.rest.actions.listWorkflowRuns({
            ...repo, workflow_id: String(dryRun.workflow).split('/').at(-1)!,
            branch: config.branch, head_sha: branch.commit.sha, status: 'success', per_page: 20,
          });
          if (data.workflow_runs.some(run => run.head_sha === branch.commit.sha && run.conclusion === 'success')) {
            verifiedCommit = branch.commit.sha;
            break;
          }
        } catch (error) {
          if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 404) throw error;
        }
      }
      if (!verifiedCommit) throw new Error('Complete a successful dry run on the current deployment branch commit.');
    }
    const result = await configurationPr(client, selection, config.branch, generated.files, verifiedCommit);
    db.prepare('INSERT OR IGNORE INTO pipelines(url, installation, owner, repo, branch, workflow, mode, build_signature) VALUES(?,?,?,?,?,?,?,?)').run(
      result.url, selection.installation, selection.owner, selection.repo, config.branch, generated.workflowPath, config.mode, signature,
    );
    return result;
  });
  app.get('/api/workflows', async () => db.prepare('SELECT url, owner, repo, branch, workflow, mode FROM pipelines ORDER BY rowid DESC').all());
  app.post('/api/workflows/runs', async request => {
    const { url } = z.object({ url: z.url() }).parse(request.body);
    const pipeline = db.prepare('SELECT * FROM pipelines WHERE url=?').get(url);
    if (!pipeline) throw new Error('Choose a saved pipeline.');
    const { branch, workflow } = z.object({ branch: gitBranch, workflow: z.string() }).parse(pipeline);
    const client = await connections.githubAccess();
    const repo = await authorizeRepo(client, selectionInput.parse(pipeline));
    try {
      const { data } = branch.startsWith('extensionbridge/dry-run-')
        ? await client.rest.actions.listWorkflowRunsForRepo({ ...repo, branch, event: 'push', per_page: 20 })
        : await client.rest.actions.listWorkflowRuns({ ...repo, workflow_id: workflow.split('/').at(-1)!, branch, per_page: 20 });
      return data.workflow_runs.map(run => ({ id: run.id, status: run.status, conclusion: run.conclusion, url: run.html_url, time: run.created_at }));
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 404) {
        throw new Error('GitHub has not found this workflow. Merge the configuration and verify Actions access.');
      }
      throw error;
    }
  });

  if (assets) {
    const root = fileURLToPath(new URL('../../dist', import.meta.url));
    const index = readFileSync(resolve(root, 'index.html'));
    app.get('/', (_request, reply) => reply.type('text/html; charset=utf-8').send(index));
    for (const entry of readdirSync(resolve(root, 'assets'), { withFileTypes: true })) {
      if (!entry.isFile() || !/^[\w-]+\.(?:js|css)$/.test(entry.name)) continue;
      const contents = readFileSync(resolve(root, 'assets', entry.name));
      const type = entry.name.endsWith('.css') ? 'text/css' : 'text/javascript';
      app.get('/assets/' + entry.name, (_request, reply) => reply.type(type + '; charset=utf-8').send(contents));
    }
  }
  return app;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = z.coerce.number().int().min(1024).max(65535).parse(process.env.PORT ?? 4317);
  const directory = resolve(process.env.EXTENSIONBRIDGE_DATA_DIR ?? 'data');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const server = createServer({ port, database: resolve(directory, 'extensionbridge.sqlite') });
  try {
    const address = await server.listen({ host: '127.0.0.1', port });
    console.log('ExtensionBridge is ready at ' + address);
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close(); });
  } catch {
    console.error('ExtensionBridge could not start. Build the UI first and check whether the local port is available.');
    process.exitCode = 1;
  }
}
