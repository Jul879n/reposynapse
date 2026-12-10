import { helper } from './util';

export class Repo {
  private items: number[] = [];

  async save(x: number) {
    this.items.push(helper(x));
  }

  find(x: number) {
    return this.items.indexOf(x);
  }
}
