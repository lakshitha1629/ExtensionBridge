export interface Inventory {
  name: string;
  version: string;
  manifestVersion: number;
  kind: 'extension' | 'theme';
  files: string[];
  size: number;
  sha256: string;
}
export function versionParts(version: string): number[];
export function compareVersions(left: string, right: string): number;
export function validateManifest(source: string, fileNames: Set<string>): Pick<Inventory, 'name' | 'version' | 'manifestVersion' | 'kind'>;
export function inspectZip(bytes: Buffer): Inventory;
export function packageDirectory(input: string, workspace?: string): Promise<{ bytes: Buffer; inventory: Inventory }>;
