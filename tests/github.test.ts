import { describe, expect, it, vi } from 'vitest';
import { authorizeRepo, configurationPr, githubClient, installations, repositories, startDryRun } from '../packages/github/client.ts';
import { workflowInput } from '../packages/core/workflow.ts';

const selected = { installation: 17, owner: 'fixture', repo: 'private-extension' };
const publicRepo = { owner: { login: 'fixture' }, name: 'public-theme', default_branch: 'main', private: false, archived: false };
const privateRepo = { ...publicRepo, name: 'private-extension', private: true };
const approvedRepos = { total_count: 2, repositories: [publicRepo, privateRepo] };
const files = { '.github/workflows/extensionbridge-demo.yml': 'name: Example\n', '.github/extensionbridge/demo/package.mjs': '' };

function mockClient(fetcher: typeof fetch) {
  return githubClient('fixture-token', async (url, options) => {
    const response = await fetcher(url, options);
    Object.defineProperty(response, 'url', { value: String(url) });
    return response;
  });
}

describe('GitHub App repository authorization', () => {
  it('lists public and private repositories from one authorized installation', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      total_count: 1, installations: [{ id: 17, account: { login: 'fixture' }, suspended_at: null }],
    })).mockImplementation(async () => Response.json(approvedRepos));
    const client = mockClient(fetcher);
    expect(await installations(client)).toEqual([{ id: 17, account: 'fixture' }]);
    expect(await repositories(client, 17)).toMatchObject([{ repo: 'public-theme', private: false }, { repo: 'private-extension', private: true }]);
    expect(await authorizeRepo(client, selected)).toEqual({ owner: 'fixture', repo: 'private-extension' });
    expect(await authorizeRepo(client, { ...selected, repo: 'public-theme' })).toEqual({ owner: 'fixture', repo: 'public-theme' });
    await expect(authorizeRepo(client, { ...selected, repo: 'unapproved' })).rejects.toThrow('authorized');
    expect(fetcher.mock.calls.every(([, options]) => new Headers(options?.headers).has('Authorization'))).toBe(true);
  });

  it('creates one configuration commit on a feature ref and opens a draft PR', async () => {
    const requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, options) => {
      const path = new URL(String(url)).pathname;
      const method = options?.method ?? 'GET';
      const body = options?.body ? JSON.parse(String(options.body)) : {};
      requests.push({ path, method, body });
      if (path.endsWith('/installations/17/repositories')) return Response.json(approvedRepos);
      if (path.endsWith('/branches/main')) return Response.json({ commit: { sha: 'base-commit' } });
      if (path.endsWith('/git/commits/base-commit')) return Response.json({ tree: { sha: 'base-tree' } });
      if (path.endsWith('/git/trees/base-tree')) return Response.json({ tree: [], truncated: false });
      if (path.endsWith('/pulls') && method === 'GET') return Response.json([]);
      if (path.endsWith('/git/trees')) return Response.json({ sha: 'new-tree' });
      if (path.endsWith('/git/commits')) return Response.json({ sha: 'new-commit' });
      if (path.endsWith('/git/refs')) return Response.json({});
      if (path.endsWith('/pulls') && method === 'POST') return Response.json({ html_url: 'https://github.com/fixture/private-extension/pull/1', number: 1 });
      throw new Error('Unexpected GitHub request');
    });
    const result = await configurationPr(mockClient(fetcher), selected, 'main', files);
    expect(result.number).toBe(1);
    expect(requests.filter(request => request.method === 'POST').map(request => request.path.split('/').at(-1)))
      .toEqual(['trees', 'commits', 'refs', 'pulls']);
    expect(requests.find(request => request.path.endsWith('/git/refs'))?.body.ref).toMatch(/^refs\/heads\/extensionbridge\/config-/);
    expect(requests.at(-1)?.body).toMatchObject({ base: 'main', draft: true });
  });

  it('preserves an existing workflow without creating branches or commits', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(approvedRepos))
      .mockResolvedValueOnce(Response.json({ commit: { sha: 'base' } }))
      .mockResolvedValueOnce(Response.json({ tree: { sha: 'tree' } }))
      .mockResolvedValueOnce(Response.json({ tree: [{ path: Object.keys(files)[0] }], truncated: false }));
    await expect(configurationPr(mockClient(fetcher), selected, 'main', files)).rejects.toThrow('already exists');
    expect(fetcher.mock.calls).toHaveLength(4);
    expect(fetcher.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });

  it('fast-forwards only the isolated test branch to trigger the dry-run workflow', async () => {
    const project = { manifest: 'manifest.json', kind: 'extension', manager: 'none', buildDir: '.', outputDir: '.' };
    const config = workflowInput.parse({ branch: 'main', key: 'fixture', trigger: 'manual', project });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(approvedRepos))
      .mockResolvedValueOnce(Response.json({ default_branch: 'main' }))
      .mockResolvedValueOnce(Response.json({ commit: { sha: 'base' } }))
      .mockResolvedValueOnce(Response.json({ tree: { sha: 'tree' } }))
      .mockResolvedValueOnce(Response.json({ tree: [], truncated: false }))
      .mockResolvedValueOnce(Response.json({ sha: 'new-tree' }))
      .mockResolvedValueOnce(Response.json({ sha: 'new-commit' }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}));
    const run = await startDryRun(mockClient(fetcher), selected, config);
    expect(run.branch).toMatch(/^extensionbridge\/dry-run-/);
    const created = JSON.parse(String(fetcher.mock.calls[7][1]?.body));
    expect(created).toEqual({ ref: 'refs/heads/' + run.branch, sha: 'base' });
    const [updateUrl, update] = fetcher.mock.calls[8];
    expect(decodeURIComponent(new URL(String(updateUrl)).pathname)).toContain('/git/refs/heads/' + run.branch);
    expect(update?.method).toBe('PATCH');
    expect(JSON.parse(String(update?.body))).toEqual({ sha: 'new-commit', force: false });
    expect(String(fetcher.mock.calls[5][1]?.body)).not.toContain('secrets.');
  });
});
