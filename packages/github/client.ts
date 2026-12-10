import { createHash } from 'node:crypto';
import { Octokit } from '@octokit/rest';
import { z } from 'zod';
import { detectProjects } from '../core/projects.ts';
import { generateWorkflow, type WorkflowConfig } from '../core/workflow.ts';

export const selectionInput = z.object({
  installation: z.number().int().positive(),
  owner: z.string().regex(/^[A-Za-z0-9-]{1,100}$/),
  repo: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/).refine(name => name !== '.' && name !== '..'),
});
export type Selection = z.infer<typeof selectionInput>;

export function githubClient(token: string, request: typeof fetch = fetch) {
  return new Octokit({ auth: token, request: { timeout: 25_000, fetch: request },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  });
}
export type GitHub = ReturnType<typeof githubClient>;

export async function installations(client: GitHub) {
  const rows = await client.paginate(client.rest.apps.listInstallationsForAuthenticatedUser, { per_page: 100 });
  return rows.filter(row => !row.suspended_at).map(row => ({
    id: row.id, account: row.account && 'login' in row.account ? row.account.login : row.target_type,
  }));
}

export async function repositories(client: GitHub, installation: number) {
  const rows = await client.paginate(client.rest.apps.listInstallationReposForAuthenticatedUser, {
    installation_id: installation, per_page: 100,
  });
  return rows.map(row => ({
    owner: row.owner.login, repo: row.name, defaultBranch: row.default_branch, private: row.private, archived: row.archived,
  }));
}

export async function authorizeRepo(client: GitHub, selection: Selection) {
  const repo = (await repositories(client, selection.installation)).find(row =>
    row.owner.toLowerCase() === selection.owner.toLowerCase() && row.repo.toLowerCase() === selection.repo.toLowerCase());
  if (!repo) throw new Error('Select a repository authorized for this GitHub App installation.');
  return { owner: repo.owner, repo: repo.repo };
}

async function filesAt(client: GitHub, repo: { owner: string; repo: string }, branch: string) {
  const ref = await client.rest.repos.getBranch({ ...repo, branch });
  const sha = ref.data.commit.sha;
  const { data: commit } = await client.rest.git.getCommit({ ...repo, commit_sha: sha });
  const { data } = await client.rest.git.getTree({ ...repo, tree_sha: commit.tree.sha, recursive: '1' });
  if (data.truncated) throw new Error('GitHub returned a truncated repository tree.');
  return { ref: sha, tree: commit.tree.sha, entries: data.tree };
}

export async function inspectRepo(client: GitHub, selection: Selection, branch: string) {
  const repo = await authorizeRepo(client, selection);
  const tree = await filesAt(client, repo, branch);
  const blobs = new Map(tree.entries.flatMap(entry =>
    entry.type === 'blob' && entry.mode !== '120000' && entry.path && entry.sha && (entry.size ?? 0) <= 1_000_000
      ? [[entry.path, entry.sha] as const] : []));
  const paths = [...blobs.keys()];
  const projects = await detectProjects({ paths, read: async path => {
    const sha = blobs.get(path);
    if (!sha) throw new Error('Repository file is missing.');
    const { data } = await client.rest.git.getBlob({ ...repo, file_sha: sha });
    return Buffer.from(data.content, 'base64').toString('utf8');
  } });
  return { projects, workflows: paths.filter(path => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) };
}

export async function startDryRun(client: GitHub, selection: Selection, config: WorkflowConfig) {
  const repo = await authorizeRepo(client, selection);
  const { data: metadata } = await client.rest.repos.get(repo);
  const base = await filesAt(client, repo, config.branch);
  const defaultBranch = metadata.default_branch === config.branch ? base : await filesAt(client, repo, metadata.default_branch);
  const workflows = /^\.github\/workflows\/[^/]+\.ya?ml$/i;
  if ([...base.entries, ...defaultBranch.entries].some(entry => entry.path && workflows.test(entry.path))) {
    throw new Error('This repository has existing workflows that could run on branch creation. Use the configuration pull request path to review their triggers first.');
  }
  const fingerprint = createHash('sha256').update(base.ref).update(JSON.stringify({
    key: config.key, project: config.project,
  })).digest('hex').slice(0, 16);
  const branch = 'extensionbridge/dry-run-' + fingerprint;
  const generated = generateWorkflow({ ...config, mode: 'dry-run', trigger: 'push', branch });
  const { data: tree } = await client.rest.git.createTree({
    ...repo, base_tree: base.tree,
    tree: Object.entries(generated.files).map(([path, content]) => ({ path, content, mode: '100644', type: 'blob' })),
  });
  const { data: commit } = await client.rest.git.createCommit({
    ...repo, message: 'ci: run an isolated ExtensionBridge dry run', tree: tree.sha, parents: [base.ref],
  });
  const fullRef = 'refs/heads/' + branch;
  try {
    await client.rest.git.createRef({ ...repo, ref: fullRef, sha: base.ref });
  } catch (error) {
    if (!(error instanceof Error) || !('status' in error) || error.status !== 422) throw error;
    const { data: current } = await client.rest.git.getRef({ ...repo, ref: 'heads/' + branch });
    if (current.object.sha !== base.ref) {
      const { data: previous } = await client.rest.git.getCommit({ ...repo, commit_sha: current.object.sha });
      if (previous.tree.sha !== tree.sha || previous.parents[0]?.sha !== base.ref) throw error;
      return { branch, sha: previous.sha, workflow: generated.workflowPath };
    }
  }
  await client.rest.git.updateRef({ ...repo, ref: 'heads/' + branch, sha: commit.sha, force: false });
  return { branch, sha: commit.sha, workflow: generated.workflowPath };
}

export async function configurationPr(client: GitHub, selection: Selection, branch: string, files: Record<string, string>, verifiedCommit?: string) {
  const repo = await authorizeRepo(client, selection);
  const base = await filesAt(client, repo, branch);
  if (verifiedCommit && base.ref !== verifiedCommit) throw new Error('The branch changed. Run the dry-run workflow on its current commit.');
  if (base.entries.some(entry => entry.path && Object.hasOwn(files, entry.path))) {
    throw new Error('A generated path already exists on the deployment branch. Choose a unique pipeline key.');
  }
  const fingerprint = createHash('sha256').update(base.ref).update(JSON.stringify(files)).digest('hex').slice(0, 16);
  const head = 'extensionbridge/config-' + fingerprint;
  async function existingPr() {
    const { data } = await client.rest.pulls.list({ ...repo, state: 'open', head: repo.owner + ':' + head, base: branch });
    return data[0];
  }
  const existing = await existingPr();
  if (existing) return { url: existing.html_url, number: existing.number };

  const { data: tree } = await client.rest.git.createTree({
    ...repo, base_tree: base.tree, tree: Object.entries(files).map(([path, content]) => ({ path, content, mode: '100644', type: 'blob' })),
  });
  const { data: commit } = await client.rest.git.createCommit({
    ...repo, message: 'ci: configure ExtensionBridge pipeline', tree: tree.sha, parents: [base.ref],
  });
  try {
    await client.rest.git.createRef({ ...repo, ref: 'refs/heads/' + head, sha: commit.sha });
  } catch (error) {
    if (!(error instanceof Error) || !('status' in error) || error.status !== 422) throw error;
    const { data: existingRef } = await client.rest.git.getRef({ ...repo, ref: 'heads/' + head });
    const { data: existingCommit } = await client.rest.git.getCommit({ ...repo, commit_sha: existingRef.object.sha });
    if (existingCommit.tree.sha !== tree.sha || existingCommit.parents[0]?.sha !== base.ref) {
      throw new Error('The proposed configuration branch already belongs to another change.');
    }
  }
  try {
    const { data } = await client.rest.pulls.create({ ...repo, base: branch, head, draft: true,
      title: 'Set up ExtensionBridge pipeline',
      body: 'Review the workflow and package scope. Merge only after reviewing all GitHub Actions permissions and the selected deployment mode.',
    });
    return { url: data.html_url, number: data.number };
  } catch (error) {
    const concurrent = await existingPr();
    if (concurrent) return { url: concurrent.html_url, number: concurrent.number };
    throw error;
  }
}
