export interface ZipEntry {
  name: string;
  text: string;
}

const CRC_TABLE = Array.from({ length: 256 }, (_entry, seed) => {
  let value = seed;
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date: Date): { time: number; day: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function header(signature: number, fields: number[], sizes: number[]): Uint8Array {
  const bytes = new Uint8Array(4 + sizes.reduce((sum, size) => sum + size, 0));
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  let offset = 4;
  fields.forEach((field, i) => {
    if (sizes[i] === 2) view.setUint16(offset, field, true);
    else view.setUint32(offset, field, true);
    offset += sizes[i];
  });
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const LOCAL_SIZES = [2, 2, 2, 2, 2, 4, 4, 4, 2, 2];
const CENTRAL_SIZES = [2, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2, 2, 2, 2, 4, 4];
const END_SIZES = [2, 2, 2, 2, 4, 4, 2];

export function zipStore(entries: ZipEntry[], date: Date): Uint8Array {
  const encoder = new TextEncoder();
  const { time, day } = dosTime(date);
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = encoder.encode(entry.text);
    const crc = crc32(data);
    const local = concat([header(0x04034b50, [20, 0x0800, 0, time, day, crc, data.length, data.length, name.length, 0], LOCAL_SIZES), name, data]);
    centrals.push(concat([header(0x02014b50, [20, 20, 0x0800, 0, time, day, crc, data.length, data.length, name.length, 0, 0, 0, 0, 0, offset], CENTRAL_SIZES), name]));
    locals.push(local);
    offset += local.length;
  }
  const central = concat(centrals);
  const end = header(0x06054b50, [0, 0, entries.length, entries.length, central.length, offset, 0], END_SIZES);
  return concat([...locals, central, end]);
}
