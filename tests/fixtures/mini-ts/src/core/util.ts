export function helper(n: number): number {
  return n * 2;
}

export function format(n: number): string {
  return `#${n}`;
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
