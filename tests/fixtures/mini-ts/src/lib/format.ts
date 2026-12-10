export function format(n: number): string {
  return n.toFixed(2);
}

export function pad(s: string, w: number) {
  return s.padStart(w, ' ');
}
