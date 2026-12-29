export function hexDigits(width: number): number {
  return Math.max(1, Math.ceil(width / 4));
}

export function maskFor(width: number): bigint {
  return (1n << BigInt(width)) - 1n;
}

export function parseHex(value: string | undefined): bigint {
  if (!value) return 0n;
  const clean = value.trim().toLowerCase().replace(/^0x/, '').replace(/_/g, '');
  if (clean === '' || !/^[0-9a-f]+$/.test(clean)) return 0n;
  return BigInt('0x' + clean);
}

export function formatHex(value: bigint, width: number): string {
  const masked = value & maskFor(width);
  return '0x' + masked.toString(16).padStart(hexDigits(width), '0');
}

export function decimalDigits(width: number): number {
  return maskFor(width).toString().length;
}

export const MAX_SHOWN_DIGITS = 20;

export function formatDecimal(value: bigint): string {
  const digits = value.toString();
  return digits.length > MAX_SHOWN_DIGITS ? `${digits.slice(0, 9)}…${digits.slice(-9)}` : digits;
}

export function bitAt(value: bigint, index: number): boolean {
  return ((value >> BigInt(index)) & 1n) === 1n;
}

export function toggleBit(value: bigint, index: number): bigint {
  return value ^ (1n << BigInt(index));
}

export function isHigh(value: string | undefined): boolean {
  return parseHex(value) !== 0n;
}

export function parseUserNumber(text: string, width: number): bigint | null {
  const clean = text.trim().toLowerCase().replace(/_/g, '');
  const parsed = parseLiteral(clean);
  if (parsed === null || parsed < 0n) return null;
  return parsed & maskFor(width);
}

function parseLiteral(clean: string): bigint | null {
  try {
    if (/^0x[0-9a-f]+$/.test(clean)) return BigInt(clean);
    if (/^0b[01]+$/.test(clean)) return BigInt(clean);
    if (/^0o[0-7]+$/.test(clean)) return BigInt(clean);
    if (/^[0-9]+$/.test(clean)) return BigInt(clean);
    if (/^[0-9a-f]+$/.test(clean)) return BigInt('0x' + clean);
  } catch {
    return null;
  }
  return null;
}

export function shortHex(value: string | undefined): string {
  if (!value) return '–';
  const digits = value.replace(/^0x/, '');
  return digits.length > 10 ? digits.slice(0, 4) + '…' + digits.slice(-4) : digits;
}

export function splitU64(value: bigint): { lo: number; hi: number } {
  return { lo: Number(value & 0xffffffffn), hi: Number((value >> 32n) & 0xffffffffn) };
}
