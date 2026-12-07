const HASH_KEY = 'code=';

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

export async function shareUrl(source: string): Promise<string> {
  const url = new URL(window.location.href);
  url.hash = HASH_KEY + (await encodeSource(source));
  return url.toString();
}

export async function sourceFromHash(hash: string): Promise<string | null> {
  const raw = hash.replace(/^#/, '');
  if (!raw.startsWith(HASH_KEY)) return null;
  try {
    return await decodeSource(raw.slice(HASH_KEY.length));
  } catch {
    return null;
  }
}
