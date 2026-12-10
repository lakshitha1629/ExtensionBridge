import type { FormEvent, ReactNode } from 'react';
export type Controls = { waiting: boolean; perform: (work: () => Promise<void>) => Promise<void> };
export type Connections = { enabled: { github: boolean; google: boolean }; github?: { login: string }; installUrl?: string; google: { id: string; email: string; write: boolean }[] };

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ExtensionBridge': '1' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error + (result.fields?.length ? ' Check ' + result.fields.join(', ') + '.' : ''));
  return result;
}
export function Heading({ title, children }: { title: string; children: ReactNode }) {
  return <header className="heading"><h1>{title}</h1><p>{children}</p></header>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function submit(event: FormEvent, work: () => void) { event.preventDefault(); work(); }
export function saveFile(path: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = path.split('/').at(-1) ?? 'workflow.yml';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
