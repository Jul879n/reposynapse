import { main } from './main';
import { Svc } from '../core/service';
import { table } from '../lib/math';

export class Runner {
  constructor(private svc: Svc = new Svc()) {}

  async run() {
    await main();
    return this.svc.load(1);
  }

  show() {
    return table([1, 2]);
  }
}
