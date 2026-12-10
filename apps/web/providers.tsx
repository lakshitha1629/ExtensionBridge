import { useState } from 'react';
import type { ItemStatus, StoreItem } from '../../packages/chrome-webstore/client.ts';
import { api, Field, Heading, submit, type Connections, type Controls } from './shared.tsx';

export type Item = StoreItem & { id: number };
export function ConnectionPage({ data, waiting, perform, refresh }: Controls & { data: Connections; refresh: () => Promise<void> }) {
  const callback = location.origin + '/oauth/github';
  const setup = 'https://github.com/settings/apps/new?' + new URLSearchParams({
    name: 'ExtensionBridge', url: location.origin, 'callback_urls[]': callback,
    public: 'false', webhook_active: 'false', contents: 'write', workflows: 'write',
    pull_requests: 'write', actions: 'read',
  });
  function connect(provider: 'github' | 'google') {
    void perform(async () => location.assign((await api<{ url: string }>('connections/start', { provider })).url));
  }
  function disconnect(provider: 'github' | 'google', id?: string) {
    void perform(async () => { await api('connections/disconnect', { provider, id }); await refresh(); });
  }
  return <>
    <Heading title="Connections">Authorize your own GitHub App and Google developer accounts for this local session.</Heading>
    <div className="grid two">
      <section className="panel"><h2>GitHub</h2>
        <p className={data.github ? 'connection-status' : undefined}>{data.github ? 'Connected as ' + data.github.login : 'Install a GitHub App to access selected public or private repositories.'}</p>
        {!data.enabled.github && <div className="setup-instructions">
          <ol><li>Register a GitHub App in the account or organization that owns your repositories.</li>
            <li>Set the callback URL to <code>{callback}</code>.</li>
            <li>Copy the app’s client ID, client secret, and slug into <code>.env</code> and restart ExtensionBridge.</li></ol>
          <a href={setup} target="_blank" rel="noreferrer">Open GitHub App registration ↗</a>
        </div>}
        <div className="actions">
          <button disabled={waiting || !data.enabled.github} onClick={() => connect('github')}>{data.github ? 'Reconnect' : 'Connect GitHub'}</button>
          {data.installUrl && <a className="button secondary" href={data.installUrl} target="_blank" rel="noreferrer">Install App ↗</a>}
          {data.github && <button className="secondary" disabled={waiting} onClick={() => disconnect('github')}>Disconnect</button>}
        </div>
      </section>
      <section className="panel"><h2>Google</h2><p>Connect the Google accounts you use to check Chrome Web Store items. A GitHub dry run works without Google.</p>
        {!data.enabled.google && <p className="help">Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your local .env file and restart.</p>}
        {data.google.map(row => <div className="provider" key={row.id}><div><strong>{row.email}</strong><small>Read-only scope</small></div>
          <button disabled={waiting} className="secondary" onClick={() => disconnect('google', row.id)}>Disconnect</button></div>)}
        <button disabled={waiting || !data.enabled.google} onClick={() => connect('google')}>Connect Google</button>
      </section>
    </div>
  </>;
}

export function ItemPage({ accounts, items, waiting, perform, refresh }: Controls & { accounts: Connections['google']; items: Item[]; refresh: () => Promise<void> }) {
  const [reference, setReference] = useState('');
  const [publisher, setPublisher] = useState('');
  const [item, setItem] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<StoreItem['kind']>('extension');
  const [connection, setConnection] = useState('');
  const active = connection || accounts[0]?.id || '';
  const [statuses, setStatuses] = useState<Record<number, ItemStatus>>({});
  return <>
    <Heading title="Extensions & themes">Register an existing Chrome Web Store item to check its live status.</Heading>
    <div className="grid two">
      <section className="panel"><h2>Register an item</h2>
        <div className="input-action"><Field label="Developer Dashboard URL, listing URL, or item ID"><input value={reference} onChange={event => setReference(event.target.value)} /></Field>
          <button className="secondary" disabled={!reference.trim() || waiting} onClick={() => void perform(async () => {
            const result = await api<{ item: string; publisher?: string }>('items/import', { reference });
            setItem(result.item); if (result.publisher) setPublisher(result.publisher);
          })}>Import</button></div>
        <form onSubmit={event => submit(event, () => void perform(async () => {
          await api('items', { publisher, item, name, kind }); await refresh();
          setPublisher(''); setItem(''); setName(''); setReference('');
        }))}>
          <Field label="Display name"><input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></Field>
          <Field label="Publisher ID"><input required value={publisher} onChange={event => setPublisher(event.target.value)} /></Field>
          <Field label="Item ID"><input required pattern="[a-p]{32}" value={item} onChange={event => setItem(event.target.value)} /></Field>
          <Field label="Item type"><select value={kind} onChange={event => setKind(event.target.value as StoreItem['kind'])}><option value="extension">Extension</option><option value="theme">Theme</option></select></Field>
          <button disabled={waiting}>Register item</button>
        </form>
      </section>
      <section className="panel"><h2>Registered items</h2>
        {accounts.length > 0 && <Field label="Google account"><select value={active} onChange={event => setConnection(event.target.value)}>
          {accounts.map(row => <option key={row.id} value={row.id}>{row.email}</option>)}</select></Field>}
        {!items.length && <p>No items yet. Find the publisher and item IDs in the Developer Dashboard.</p>}
        {items.map(row => <div className="provider item-row" key={row.id}><div><strong>{row.name}</strong><small>{row.kind} · {row.item}</small>
          {statuses[row.id] && <StatusDetails status={statuses[row.id]} />}</div>
          <button className="secondary" disabled={!active || waiting} onClick={() => void perform(async () => {
            const status = await api<ItemStatus>('items/status', { connection: active, id: row.id });
            setStatuses(current => ({ ...current, [row.id]: status }));
          })}>Check status</button></div>)}
      </section>
    </div>
  </>;
}
function StatusDetails({ status }: { status: ItemStatus }) {
  const revision = (row: ItemStatus['publishedItemRevisionStatus']) =>
    [row?.state, ...new Set(row?.distributionChannels?.map(channel => channel.crxVersion) ?? [])].filter(Boolean).join(' · ');
  return <div className="revision"><div>Published revision — {revision(status.publishedItemRevisionStatus) || 'Unavailable'}</div>
    <div>Submitted revision — {revision(status.submittedItemRevisionStatus) || 'Unavailable'}</div>
    {status.lastAsyncUploadState && <div>Last upload — {status.lastAsyncUploadState}</div>}
    {status.takenDown && <div>Item taken down</div>}{status.warned && <div>Policy warning</div>}</div>;
}
