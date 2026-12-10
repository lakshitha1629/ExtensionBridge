import { useState } from 'react';
import type { Project } from '../../packages/core/projects.ts';
import type { WorkflowConfig } from '../../packages/core/workflow.ts';
import { api, Field, Heading, saveFile, submit, type Controls } from './shared.tsx';

type Repo = { owner: string; repo: string; defaultBranch: string; archived: boolean };
type Installation = { id: number; account: string };
type Branch = { name: string; protected: boolean };
type Run = { id: number; status: string; conclusion: string | null; url: string; time: string };
type Preview = { path: string; content: string; files: Record<string, string> };
export type Pipeline = { url: string; owner: string; repo: string; branch: string; workflow: string; mode: string };
const manual: Project = { manifest: 'manifest.json', kind: 'extension', manager: 'none', buildDir: '.', outputDir: '.',
  buildScript: 'build', checks: [], framework: 'Manual', name: 'Manual configuration', version: '' };

export function PipelinePage({ connected, waiting, perform, refresh }: Controls & { connected: boolean; refresh: () => Promise<void> }) {
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [installation, setInstallation] = useState(0);
  const [repositories, setRepositories] = useState<Repo[]>([]);
  const [repo, setRepo] = useState<Repo>();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branch, setBranch] = useState('main');
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState(manual);
  const [workflowCount, setWorkflowCount] = useState(0);
  const [key, setKey] = useState('extension');
  const [trigger, setTrigger] = useState<WorkflowConfig['trigger']>('manual');
  const [mode, setMode] = useState<WorkflowConfig['mode']>('dry-run');
  const [action, setAction] = useState('');
  const [environment, setEnvironment] = useState('chrome-web-store');
  const [auth, setAuth] = useState<WorkflowConfig['auth']>('wif');
  const [preview, setPreview] = useState<{ data: Preview; config: WorkflowConfig }>();
  const [approval, setApproval] = useState(false);
  const [pr, setPr] = useState('');
  const [dryRun, setDryRun] = useState('');
  const selected = repo ? { installation, owner: repo.owner, repo: repo.repo } : undefined;
  const config: WorkflowConfig = { key, branch, project, trigger, mode, auth, ...(mode !== 'dry-run' ? { action, environment } : {}) };
  const matches = preview && JSON.stringify(preview.config) === JSON.stringify(config);
  function resetProject() { setProjects([]); setProject(manual); setWorkflowCount(0); setPreview(undefined); setApproval(false); setPr(''); setDryRun(''); }
  return <>
    <Heading title="Pipelines">Detect your project, review the workflow, and open a draft configuration pull request.</Heading>
    <section className="panel"><h2>GitHub repository</h2>
      {!connected && <p>Connect GitHub to inspect a repository. You can preview a workflow with manual settings.</p>}
      <button disabled={waiting || !connected} className="secondary" onClick={() => void perform(async () => {
        setInstallations(await api<Installation[]>('github/installations'));
      })}>Load installations</button>
      {installations.length > 0 && <div className="grid three">
        <Field label="Installation"><select value={installation} disabled={waiting} onChange={event => {
          const id = Number(event.target.value); setInstallation(id); setRepo(undefined); resetProject(); setRepositories([]);
          if (id) void perform(async () => setRepositories(await api<Repo[]>('github/repositories?installation=' + id)));
        }}><option value={0}>Choose an installation</option>{installations.map(row => <option key={row.id} value={row.id}>{row.account}</option>)}</select></Field>
        <Field label="Repository"><select value={repo ? repo.owner + '/' + repo.repo : ''} disabled={!installation || waiting} onChange={event => {
          const next = repositories.find(row => row.owner + '/' + row.repo === event.target.value);
          resetProject(); setRepo(next); setBranches([]);
          if (next) {
            setBranch(next.defaultBranch);
            void perform(async () => setBranches(await api<Branch[]>('github/branches', { installation, owner: next.owner, repo: next.repo })));
          }
        }}><option value="">Choose a repository</option>{repositories.filter(row => !row.archived).map(row => <option key={row.owner + '/' + row.repo}>{row.owner + '/' + row.repo}</option>)}</select></Field>
        <Field label="Deployment branch"><select value={branch} disabled={!repo || waiting} onChange={event => {
          setBranch(event.target.value); resetProject();
        }}>{[...new Set([branch, ...branches.map(row => row.name)])].map(value => <option key={value}>{value}</option>)}</select></Field>
      </div>}
      {selected && <div className="actions"><button className="secondary" disabled={waiting} onClick={() => void perform(async () => {
        const result = await api<{ projects: Project[]; workflows: string[] }>('github/inspect', { ...selected, branch });
        resetProject(); setProjects(result.projects); setWorkflowCount(result.workflows.length);
        setProject(result.projects[0] ?? manual);
        if (!result.projects.length) throw new Error('No source manifest was detected. Enter the package settings below.');
      })}>Detect projects</button>{branches.find(row => row.name === branch)?.protected && <span className="tag">Protected branch</span>}</div>}
      {workflowCount > 0 && <p className="help">Existing workflows on this branch ({workflowCount})</p>}
    </section>
    <form className="panel" onSubmit={event => submit(event, () => void perform(async () => {
      setApproval(false); setPr(''); setDryRun(''); setPreview({ config, data: await api<Preview>('workflows/preview', config) });
    }))}>
      <h2>Build and release settings</h2>
      {projects.length > 0 && <Field label="Detected project"><select value={project.manifest} onChange={event => {
        const current = projects.find(row => row.manifest === event.target.value);
        if (current) setProject(current);
      }}>{projects.map(row => <option value={row.manifest} key={row.manifest}>{row.name} · {row.framework} · {row.manifest}</option>)}</select></Field>}
      <div className="grid three">
        <Field label="Pipeline key"><input required value={key} onChange={event => setKey(event.target.value)} /></Field>
        <Field label="Trigger"><select value={trigger} onChange={event => setTrigger(event.target.value as WorkflowConfig['trigger'])}>
          <option value="manual">Manual dispatch</option><option value="push">Push to deployment branch</option><option value="tag">Version tag</option><option value="release">GitHub release</option>
        </select></Field>
        {!repo && <Field label="Deployment branch"><input required value={branch} onChange={event => setBranch(event.target.value)} /></Field>}
        <Field label="Package directory"><input required value={project.outputDir} onChange={event => setProject({ ...project, outputDir: event.target.value })} /></Field>
        <Field label="Package manager"><select value={project.manager} onChange={event => setProject({ ...project, manager: event.target.value as Project['manager'] })}>
          <option value="none">None</option><option value="npm">npm</option><option value="pnpm">pnpm</option><option value="yarn">Yarn</option>
        </select></Field>
        {project.manager !== 'none' && <>
          <Field label="Build directory"><input required value={project.buildDir} onChange={event => setProject({ ...project, buildDir: event.target.value })} /></Field>
          <Field label="Build script"><input required value={project.buildScript} onChange={event => setProject({ ...project, buildScript: event.target.value })} /></Field>
          <Field label="Prebuild checks"><select multiple value={project.checks} onChange={event => setProject({
            ...project, checks: [...event.target.selectedOptions].map(option => option.value as Project['checks'][number]),
          })}><option value="lint">Lint</option><option value="test">Test</option><option value="type-check">Type check</option></select></Field>
        </>}
        <Field label="Mode"><select value={mode} onChange={event => setMode(event.target.value as WorkflowConfig['mode'])}>
          <option value="dry-run">Dry run</option><option value="upload">Upload only</option><option value="submit">Submit for review</option><option value="stage">Stage after review</option>
        </select></Field>
        {mode !== 'dry-run' && <>
          <Field label="GitHub environment"><input required value={environment} onChange={event => setEnvironment(event.target.value)} /></Field>
          <Field label="Publishing authentication"><select value={auth} onChange={event => setAuth(event.target.value as WorkflowConfig['auth'])}><option value="wif">Workload Identity Federation</option><option value="oauth">Google OAuth</option></select></Field>
          <Field label="Publisher action reference at a full commit SHA"><input required value={action} placeholder="owner/repo@SHA" onChange={event => setAction(event.target.value)} /></Field>
        </>}
      </div>
      <button disabled={waiting}>Preview workflow</button>
    </form>
    {preview && matches && <section className="panel"><h2>Workflow preview</h2>
      <p className="help">{preview.data.path}</p><pre>{preview.data.content}</pre>
      <div className="actions">{Object.entries(preview.data.files).map(([path, data]) => <button key={path} className="secondary" title={path} onClick={() => saveFile(path, data)}>Download {path.split('/').at(-1)}</button>)}</div>
      {selected && <><label className="check"><input type="checkbox" checked={approval} onChange={event => setApproval(event.target.checked)} /> I approve creating pipeline files on a new branch in {selected.owner}/{selected.repo}.</label>
        <div className="actions"><button disabled={!approval || waiting} onClick={() => void perform(async () => {
          const result = await api<{ url: string }>('workflows/pull-request', { selection: selected, config: preview.config, approved: approval });
          setPr(result.url); setApproval(false); await refresh();
        })}>Create configuration pull request</button>
        {mode === 'dry-run' && <button className="secondary" disabled={!approval || waiting} onClick={() => void perform(async () => {
          const result = await api<{ url: string }>('workflows/dry-run', { selection: selected, config: preview.config, approved: approval });
          setDryRun(result.url); setApproval(false); await refresh();
        })}>Run on isolated branch</button>}</div></>}
      {mode !== 'dry-run' && <p className="help">Use a distinct production pipeline key. The dashboard checks for a successful dry run on the current branch before proposing production files.</p>}
      {pr && <p><a href={pr} target="_blank" rel="noreferrer">Open draft pull request ↗</a></p>}
      {dryRun && <p><a href={dryRun} target="_blank" rel="noreferrer">Open GitHub Actions run list ↗</a></p>}
    </section>}
  </>;
}

export function Deployments({ pipelines, perform, waiting }: Controls & { pipelines: Pipeline[] }) {
  const [runs, setRuns] = useState<Record<string, Run[]>>({});
  return <>
    <Heading title="Deployments">Check GitHub Actions runs for saved pipelines.</Heading>
    <section className="panel"><h2>Configured pipelines</h2>
      {!pipelines.length && <p>Open a configuration pull request from Pipelines to track its runs here.</p>}
      {pipelines.map(pipeline => <div key={pipeline.url}>
        <div className="provider"><div><strong>{pipeline.owner}/{pipeline.repo}</strong><small>{pipeline.branch} · {pipeline.mode}</small></div>
          <div className="actions"><a href={pipeline.url} target="_blank" rel="noreferrer">{pipeline.branch.startsWith('extensionbridge/dry-run-') ? 'Actions ↗' : 'Pull request ↗'}</a>
          <button className="secondary" disabled={waiting} onClick={() => void perform(async () => {
            const result = await api<Run[]>('workflows/runs', { url: pipeline.url });
            setRuns(current => ({ ...current, [pipeline.url]: result }));
          })}>Load runs</button></div>
        </div>
        {runs[pipeline.url]?.length === 0 && <p>No workflow runs found.</p>}
        {runs[pipeline.url]?.map(run => <div className="run" key={run.id}><a href={run.url} target="_blank" rel="noreferrer">Run {run.id} ↗</a><span className="tag">{run.conclusion ?? run.status}</span><time dateTime={run.time}>{new Date(run.time).toLocaleString()}</time></div>)}
      </div>)}
    </section>
  </>;
}
