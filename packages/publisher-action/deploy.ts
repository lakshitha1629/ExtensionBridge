import { setTimeout as sleep } from 'node:timers/promises';
import { compareVersions, inspectZip } from '../packaging/package.mjs';
import { knownVersions, type chromeStore } from '../chrome-webstore/client.ts';

type Store = ReturnType<typeof chromeStore>;
export type Mode = 'dry-run' | 'verify' | 'upload' | 'submit' | 'stage';

export async function deploy(mode: Mode, bytes: Buffer | undefined, store: () => Store, wait = () => sleep(5000)) {
  const archive = bytes ? inspectZip(bytes) : undefined;
  if (mode === 'dry-run' && archive) return { state: 'PACKAGE_READY', archive };
  if (mode !== 'verify' && (!bytes || !archive)) throw new Error('A validated ZIP package is required.');
  const client = store();
  const current = await client.status();
  if (mode === 'verify' || !archive || !bytes) return { state: 'ACCESS_VERIFIED' };

  if (current.takenDown) throw new Error('The item was taken down. Review the Developer Dashboard before deploying.');
  if (current.lastAsyncUploadState === 'IN_PROGRESS') throw new Error('An upload is already in progress.');
  const activeSubmission = current.submittedItemRevisionStatus?.state;
  if (activeSubmission && !['REJECTED', 'CANCELLED', 'ITEM_STATE_UNSPECIFIED'].includes(activeSubmission)) {
    throw new Error('A submitted revision already exists (' + activeSubmission + '). Review it in the Developer Dashboard.');
  }
  if (knownVersions(current).some(version => compareVersions(archive.version, version) <= 0)) {
    return { state: 'VERSION_NOT_NEWER', archive };
  }
  let upload = (await client.upload(bytes)).uploadState;
  for (let attempt = 0; upload === 'IN_PROGRESS' && attempt < 24; attempt += 1) {
    await wait();
    upload = (await client.status()).lastAsyncUploadState ?? 'IN_PROGRESS';
  }
  if (upload !== 'SUCCEEDED') throw new Error('Upload was not confirmed. Check the Developer Dashboard before retrying.');
  if (mode === 'upload') return { state: 'UPLOADED', archive };
  const submitted = await client.submit(mode === 'stage');
  return { state: submitted.state, archive };
}
