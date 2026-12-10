import type { Id } from '../types';

export class BaseSvc {
  protected id: Id = 0;

  describe(): string {
    return `svc:${this.id}`;
  }

  reset() {
    this.id = 0;
  }
}
