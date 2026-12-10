import { pad } from './format';

export function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

export function table(xs: number[]) {
  return xs.map((x) => pad(String(x), 4)).join('|');
}
