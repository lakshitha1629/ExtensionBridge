import { z } from 'zod';

export const cwsWriteScope = 'https://www.googleapis.com/auth/chromewebstore';
export const cwsReadScope = cwsWriteScope + '.readonly';
export const publisherId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const itemId = z.string().regex(/^[a-p]{32}$/);
export const itemInput = z.object({
  publisher: publisherId,
  item: itemId,
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['extension', 'theme']),
});
export type StoreItem = z.infer<typeof itemInput>;
const revision = z.object({
  state: z.string().optional(),
  distributionChannels: z.array(z.object({ crxVersion: z.string().optional() })).optional(),
});
const statusSchema = z.object({
  itemId, submittedItemRevisionStatus: revision.optional(), publishedItemRevisionStatus: revision.optional(),
  lastAsyncUploadState: z.string().optional(), takenDown: z.boolean().optional(), warned: z.boolean().optional(),
});
export type ItemStatus = z.infer<typeof statusSchema>;

export function parseItemReference(input: string) {
  const value = input.trim();
  if (itemId.safeParse(value).success) return { item: value };
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Enter an extension ID or Chrome Web Store URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !['chromewebstore.google.com', 'chrome.google.com'].includes(url.hostname)) throw new Error('Enter an official Chrome Web Store URL.');
  const segments = url.pathname.split('/').filter(Boolean);
  const dashboard = segments[0] === 'webstore' && segments[1] === 'devconsole';
  if (dashboard) return { publisher: publisherId.parse(segments[2]), item: itemId.parse(segments[3]) };
  if (!segments.includes('detail')) throw new Error('Enter an official Chrome Web Store item URL.');
  const item = [...segments].reverse().find(segment => itemId.safeParse(segment).success);
  return { item: itemId.parse(item) };
}

export function chromeStore(publisher: string, item: string, token: () => Promise<string>, request: typeof fetch = fetch) {
  const resource = '/v2/publishers/' + publisherId.parse(publisher) + '/items/' + itemId.parse(item);
  const origin = 'https://chromewebstore.googleapis.com';
  async function call(method: string, path: string, body?: BodyInit, contentType?: string) {
    const response = await request(origin + path, {
      method, body, headers: { Authorization: 'Bearer ' + await token(), ...(contentType ? { 'Content-Type': contentType } : {}) },
      redirect: 'error', signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? ' Verify the account, authorization and publisher permissions.' : '';
      throw new Error('Chrome Web Store ' + response.status + '.' + hint);
    }
    return response.json();
  }
  return {
    status: async () => statusSchema.parse(await call('GET', resource + ':fetchStatus')),
    upload: async (bytes: Buffer) => z.object({ uploadState: z.string() }).parse(await call(
      'POST', '/upload' + resource + ':upload', new Blob([new Uint8Array(bytes)]), 'application/zip',
    )),
    submit: async (stage: boolean) => z.object({ state: z.string() }).parse(await call(
      'POST', resource + ':publish', JSON.stringify({ publishType: stage ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH', blockOnWarnings: true }), 'application/json',
    )),
  };
}

export function knownVersions(status: ItemStatus) {
  return [status.publishedItemRevisionStatus, status.submittedItemRevisionStatus]
    .flatMap(revision => revision?.distributionChannels ?? []).flatMap(channel => channel.crxVersion ?? []);
}
