import { appendFile, readFile, stat } from 'node:fs/promises';
import { IdentityPoolClient, OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { chromeStore, cwsWriteScope, itemId, publisherId } from '../chrome-webstore/client.ts';
import { deploy } from './deploy.ts';

const env = process.env;
const modeInput = z.enum(['dry-run', 'verify', 'upload', 'submit', 'stage']);
const workload = z.string().regex(/^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/);
const service = z.email().regex(/\.iam\.gserviceaccount\.com$/);
function mask(value: string) { console.log('::add-mask::' + value.replaceAll('%', '%25').replaceAll('\n', '%0A').replaceAll('\r', '%0D')); }

function makeStore() {
  const publisher = publisherId.parse(env.BRIDGE_PUBLISHER);
  const item = itemId.parse(env.BRIDGE_ITEM);
  let client: OAuth2Client | IdentityPoolClient;
  if (env.BRIDGE_IDENTITY_PROVIDER || env.BRIDGE_SERVICE_ACCOUNT) {
    if (env.BRIDGE_CLIENT_ID || env.BRIDGE_CLIENT_SECRET || env.BRIDGE_REFRESH_TOKEN) throw new Error('Choose one publishing authentication method.');
    const provider = workload.parse(env.BRIDGE_IDENTITY_PROVIDER);
    const account = service.parse(env.BRIDGE_SERVICE_ACCOUNT);
    if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw new Error('Enable id-token: write for the publishing job.');
    const source = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
    if (source.protocol !== 'https:') throw new Error('Expected an HTTPS GitHub identity endpoint.');
    source.searchParams.set('audience', provider);
    client = new IdentityPoolClient({
      audience: '//iam.googleapis.com/' + provider,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      credential_source: {
        url: source.toString(), headers: { Authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
        format: { type: 'json', subject_token_field_name: 'value' },
      },
      service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + account + ':generateAccessToken',
      scopes: [cwsWriteScope],
    });
  } else {
    if (!env.BRIDGE_CLIENT_ID || !env.BRIDGE_CLIENT_SECRET || !env.BRIDGE_REFRESH_TOKEN) throw new Error('Provide OAuth credentials or Workload Identity Federation settings.');
    mask(env.BRIDGE_CLIENT_SECRET);
    mask(env.BRIDGE_REFRESH_TOKEN);
    client = new OAuth2Client(env.BRIDGE_CLIENT_ID, env.BRIDGE_CLIENT_SECRET);
    client.setCredentials({ refresh_token: env.BRIDGE_REFRESH_TOKEN });
  }
  return chromeStore(publisher, item, async () => {
    try {
      const { token } = await client.getAccessToken();
      if (token) { mask(token); return token; }
    } catch {}
    throw new Error('Google authentication failed. Check publishing credentials and permissions.');
  });
}

try {
  const mode = modeInput.parse(env.BRIDGE_MODE);
  if (env.BRIDGE_PACKAGE && (await stat(env.BRIDGE_PACKAGE)).size > 128 * 1024 * 1024) throw new Error('Package exceeds the 128 MiB action limit.');
  const bytes = env.BRIDGE_PACKAGE ? await readFile(env.BRIDGE_PACKAGE) : undefined;
  const { state, archive } = await deploy(mode, bytes, makeStore);
  if (!/^[A-Z0-9_]+$/.test(state)) throw new Error('Unexpected deployment state.');
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, 'state=' + state + '\nversion=' + (archive?.version ?? '') + '\nsha256=' + (archive?.sha256 ?? '') + '\n');
  console.log('Chrome Web Store state: ' + state);
} catch (error) {
  const message = error instanceof Error && error.constructor === Error ? error.message : 'Publishing failed. Check the supplied inputs and the Developer Dashboard.';
  console.error(message.replace(/[\r\n]/g, ' '));
  process.exitCode = 1;
}
