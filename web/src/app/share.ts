import type { SharedDesign } from '../files/controller';
import { LANGS, type Lang } from '../files/project';

const HASH_KEY = 'code=';
const LANG_KEY = '&lang=';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const source = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(source).arrayBuffer());
}

export async function encodeSource(source: string): Promise<string> {
  const compressed = await pipe(new TextEncoder().encode(source), new CompressionStream('deflate'));
  return toBase64Url(compressed);
}

export async function decodeSource(encoded: string): Promise<string> {
  const bytes = await pipe(fromBase64Url(encoded), new DecompressionStream('deflate'));
  return new TextDecoder().decode(bytes);
}

export async function shareUrl(source: string, lang: Lang): Promise<string> {
  const url = new URL(window.location.href);
  url.hash = HASH_KEY + (await encodeSource(source)) + (lang === 'phdl' ? '' : LANG_KEY + lang);
  return url.toString();
}

export async function sharedFromHash(hash: string): Promise<SharedDesign | null> {
  const raw = hash.replace(/^#/, '');
  if (!raw.startsWith(HASH_KEY)) return null;
  const [code, langPart] = raw.slice(HASH_KEY.length).split(LANG_KEY);
  const lang = LANGS.find((candidate) => candidate === langPart) ?? 'phdl';
  try {
    return { source: await decodeSource(code), lang };
  } catch {
    return null;
  }
}
