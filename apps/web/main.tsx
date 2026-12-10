import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, Heading, type Connections } from './shared.tsx';
import { ConnectionPage, ItemPage, type Item } from './providers.tsx';
import { PipelinePage, Deployments, type Pipeline } from './pipelines.tsx';
import './style.css';

const pages = [
  { id: 'overview', label: 'Overview', icon: '▦' }, { id: 'connections', label: 'Connections', icon: '⇄' },
  { id: 'items', label: 'Extensions & themes', icon: '◈' }, { id: 'pipelines', label: 'Pipelines', icon: '⌘' },
  { id: 'deployments', label: 'Deployments', icon: '↗' },
] as const;
function currentPage() { return pages.find(page => page.id === location.hash.slice(1))?.id ?? 'overview'; }

function App() {
  const [page, setPage] = useState(currentPage);
  const [connections, setConnections] = useState<Connections>({ enabled: { github: false, google: false }, google: [] });
  const [items, setItems] = useState<Item[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [message, setMessage] = useState(() => new URLSearchParams(location.search).get('connection') === 'failed'
    ? 'Sign-in was declined or expired. Check your application configuration and try again.' : '');
  const [waiting, setWaiting] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('bridge-theme') === 'dark');

  useEffect(() => {
    const navigate = () => { setPage(currentPage()); setMessage(''); };
    window.addEventListener('hashchange', navigate);
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('bridge-theme', dark ? 'dark' : 'light');
  }, [dark]);
  async function refresh() {
    const [next, stores, workflows] = await Promise.all([
      api<Connections>('connections'), api<Item[]>('items'), api<Pipeline[]>('workflows'),
    ]);
    setConnections(next); setItems(stores); setPipelines(workflows);
  }
  useEffect(() => { void refresh().catch(error => setMessage(error.message)); }, []);
  async function perform(work: () => Promise<void>) {
    setWaiting(true); setMessage('');
    try { await work(); } catch (error) { setMessage(error instanceof Error ? error.message : 'The operation failed.'); }
    finally { setWaiting(false); }
  }
  const shared = { perform, waiting };
  const overview = [
    { label: 'Provider connections', count: Number(Boolean(connections.github)) + connections.google.length, page: 'connections', action: 'Connect GitHub', detail: 'Install your GitHub App on the repositories you want to use.' },
    { label: 'Store items', count: items.length, page: 'items', action: 'Verify a store item', detail: 'Connect Google and check the status of an existing extension or theme.' },
    { label: 'Saved pipelines', count: pipelines.length, page: 'pipelines', action: 'Configure a dry run', detail: 'Detect your project and review the build, ZIP package, and checks.' },
  ];
  const activePage = pages.find(entry => entry.id === page);
  return <div className="layout">
    <aside className="sidebar">
      <a href="#overview" className="brand"><span className="mark" aria-hidden="true">⇄</span><strong>ExtensionBridge</strong></a>
      <nav aria-label="Workspace">{pages.map(entry => <a key={entry.id} href={'#' + entry.id} aria-current={page === entry.id ? 'page' : undefined}>
        <span aria-hidden="true">{entry.icon}</span>{entry.label}
      </a>)}</nav>
      <div className="sidebar-footer"><span className="dot" /> Local workspace<button className="theme" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setDark(!dark)}>{dark ? '☀' : '☾'}</button></div>
    </aside>
    <main>
      <div className="top"><span>Workspace</span><span aria-hidden="true">/</span><strong>{activePage?.label}</strong></div>
      <div className="content">
        {message && <p role="alert" className="error">{message}</p>}
        {waiting && <p role="status" className="busy">Working…</p>}
        {page === 'overview' && <>
          <section className="overview-hero">
            <Heading title="Deployment workspace">Build Chrome extensions and themes on GitHub Actions. Start with a dry run to check the package before publishing.</Heading>
            <div className="actions hero-actions">
              <a className="button" href={connections.github ? '#pipelines' : '#connections'}>{connections.github ? 'Configure pipeline' : 'Connect GitHub'}</a>
              <a className="hero-link" href="#deployments">View workflow runs <span aria-hidden="true">↗</span></a>
            </div>
          </section>
          <div className="metrics">{overview.map(row => <a className="metric" href={'#' + row.page} key={row.page}><span>{row.label}</span><strong>{row.count}</strong><span className="metric-arrow" aria-hidden="true">↗</span></a>)}</div>
          <div className="grid two overview-grid">
            <section className="panel"><h2>Set up your workspace</h2>{overview.map(row => <div className="next-step" key={row.page}>
              <div><a href={'#' + row.page}>{row.action}</a><p>{row.detail}</p></div>
            </div>)}</section>
            <section className="panel"><h2>Recent pipelines</h2>
              {pipelines.length === 0 ? <div className="workspace-empty"><p>Saved pipelines appear here after you run a test or open a configuration pull request.</p><a href="#pipelines">Preview a workflow <span aria-hidden="true">↗</span></a></div> :
                pipelines.slice(0, 4).map(row => <div className="provider" key={row.url}>
                  <div><strong>{row.owner}/{row.repo}</strong><small>{row.branch}</small></div>
                  <a href={row.url} className="tag" target="_blank" rel="noreferrer">{row.mode} <span aria-hidden="true">↗</span></a>
                </div>)}
            </section>
          </div>
        </>}
        {page === 'connections' && <ConnectionPage {...shared} data={connections} refresh={refresh} />}
        {page === 'items' && <ItemPage {...shared} accounts={connections.google} items={items} refresh={refresh} />}
        {page === 'pipelines' && <PipelinePage {...shared} connected={Boolean(connections.github)} refresh={refresh} />}
        {page === 'deployments' && <Deployments {...shared} pipelines={pipelines} />}
      </div>
    </main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
