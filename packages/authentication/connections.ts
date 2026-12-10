import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { cwsReadScope, cwsWriteScope } from '../chrome-webstore/client.ts';
import { githubClient } from '../github/client.ts';

const tokenResponse = z.object({
  access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number().optional(),
});
type Provider = 'github' | 'google';
type Pending = { provider: Provider; verifier: string; expires: number; write: boolean };
type GitHubConnection = { login: string; token: string; refresh?: string; expires: number };
type GoogleConnection = { email: string; client: OAuth2Client; write: boolean };

export function connectionManager(origin: string, env: NodeJS.ProcessEnv) {
  const pending = new Map<string, Pending>();
  let github: GitHubConnection | undefined;
  let refreshing: Promise<void> | undefined;
  const google = new Map<string, GoogleConnection>();
  const callback = (provider: Provider) => origin + '/oauth/' + provider;
  const googleClient = () => new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, callback('google'));
  const enabled = {
    github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  };

  async function githubExchange(fields: Record<string, string>) {
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(25_000),
      body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID!, client_secret: env.GITHUB_CLIENT_SECRET!, ...fields }),
    });
    if (!response.ok) throw new Error('GitHub authorization failed.');
    const parsed = tokenResponse.safeParse(await response.json());
    if (!parsed.success) throw new Error('GitHub authorization expired or was denied. Connect again.');
    return parsed.data;
  }

  function start(provider: Provider, write: boolean) {
    if (!enabled[provider]) throw new Error('Add your ' + provider + ' application credentials to the local environment.');
    for (const [key, entry] of pending) if (entry.expires <= Date.now()) pending.delete(key);
    if (pending.size >= 100) throw new Error('Too many pending sign-in requests.');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    pending.set(state, { provider, verifier, expires: Date.now() + 300_000, write });
    const fields = {
      client_id: (provider === 'github' ? env.GITHUB_CLIENT_ID : env.GOOGLE_CLIENT_ID)!,
      redirect_uri: callback(provider), state, code_challenge: challenge, code_challenge_method: 'S256',
    };
    const url = provider === 'github'
      ? 'https://github.com/login/oauth/authorize?' + new URLSearchParams(fields)
      : 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          ...fields, response_type: 'code', access_type: 'offline', prompt: 'consent select_account',
          scope: 'openid email ' + (write ? cwsWriteScope : cwsReadScope),
        });
    return { state, url };
  }

  async function complete(provider: Provider, state: string, cookie: string, code: string) {
    const flow = pending.get(state);
    if (!flow || flow.provider !== provider || flow.expires <= Date.now() || !state || state.length !== cookie.length ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(cookie))) throw new Error('The sign-in request expired or does not match this browser.');
    pending.delete(state);
    if (provider === 'github') {
      const next = await githubExchange({ code, redirect_uri: callback(provider), code_verifier: flow.verifier });
      const { data } = await githubClient(next.access_token).rest.users.getAuthenticated();
      github = { login: data.login, token: next.access_token, refresh: next.refresh_token, expires: expiry(next.expires_in) };
    } else {
      const client = googleClient();
      const { tokens } = await client.getToken({ code, codeVerifier: flow.verifier });
      const requiredScope = flow.write ? cwsWriteScope : cwsReadScope;
      if (!tokens.id_token || !tokens.scope?.split(' ').includes(requiredScope)) throw new Error('Chrome Web Store authorization was not granted.');
      const verify = await client.verifyIdToken({ idToken: tokens.id_token, audience: env.GOOGLE_CLIENT_ID });
      const identity = verify.getPayload();
      if (!identity?.email || !identity.email_verified) throw new Error('Google did not return a verified account.');
      client.setCredentials(tokens);
      google.set(identity.sub, { email: identity.email, client, write: flow.write });
    }
  }

  async function githubAccess() {
    if (!github) throw new Error('Connect GitHub first.');
    if (github.expires <= Date.now() + 30_000) {
      if (!github.refresh) throw new Error('GitHub access has expired. Connect again.');
      const current = github;
      refreshing ??= githubExchange({ grant_type: 'refresh_token', refresh_token: github.refresh }).then(next => {
        if (github === current) github = { ...current, token: next.access_token, refresh: next.refresh_token, expires: expiry(next.expires_in) };
      }).finally(() => { refreshing = undefined; });
      await refreshing;
    }
    if (!github) throw new Error('Connect GitHub first.');
    return githubClient(github.token);
  }

  return {
    info: () => ({
      enabled, github: github ? { login: github.login } : undefined,
      installUrl: env.GITHUB_APP_SLUG && /^[a-z0-9-]+$/.test(env.GITHUB_APP_SLUG) ? 'https://github.com/apps/' + env.GITHUB_APP_SLUG + '/installations/new' : undefined,
      google: [...google].map(([id, connection]) => ({ id, email: connection.email, write: connection.write })),
    }),
    start, complete, githubAccess,
    googleAccess: async (id: string) => {
      const connection = google.get(id);
      if (!connection) throw new Error('Select a connected Google account.');
      try {
        const { token } = await connection.client.getAccessToken();
        if (token) return token;
      } catch {}
      throw new Error('Google authorization expired or was revoked. Connect the account again.');
    },
    disconnect: async (provider: Provider, id: string, revoke: boolean) => {
      if (provider === 'github') { github = undefined; return; }
      const connection = google.get(id);
      if (revoke && connection) {
        try { await connection.client.revokeCredentials(); }
        catch { throw new Error('Google could not revoke the connection. Try again or revoke it in your Google account.'); }
      }
      google.delete(id);
    },
  };
}

function expiry(expiresIn?: number) {
  return expiresIn === undefined ? Infinity : Date.now() + expiresIn * 1000;
}
