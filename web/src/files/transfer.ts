import type { ImportedFile } from './import-groups';

const ACCEPTED = /\.(phdl|hdl|tst|cmp|vhdl?|txt)$/i;
const MAX_BYTES = 2_000_000;

export function isImportable(file: File): boolean {
  return ACCEPTED.test(file.name) && file.size <= MAX_BYTES;
}

export async function readFiles(files: Iterable<File>): Promise<{ imported: ImportedFile[]; rejected: string[] }> {
  const list = [...files];
  const accepted = list.filter(isImportable);
  const imported = await Promise.all(accepted.map(async (file) => ({ name: file.name, source: await file.text() })));
  return { imported, rejected: list.filter((file) => !isImportable(file)).map((file) => file.name) };
}

export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.phdl,.hdl,.tst,.cmp,.vhd,.vhdl,.txt,text/plain';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

export function downloadText(name: string, text: string): void {
  downloadBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function hasDraggedFiles(event: DragEvent): boolean {
  return [...(event.dataTransfer?.types ?? [])].includes('Files');
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.round((now - timestamp) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
