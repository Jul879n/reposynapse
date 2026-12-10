import {
  helper,
  clamp,
} from './util';
import { BaseSvc } from './base';
import { Repo } from './repo';
import type { Saver } from '../types';

export class Svc extends BaseSvc implements Saver {
  private repo = new Repo();

  async save(x: number) {
    const v = clamp(helper(x), 0, 100);
    await this.repo.save(v);
  }

  load(x: number) {
    return this.repo.find(x);
  }
}
