import {
  Svc,
  Repo,
  coreHelper,
} from '@core';
import { format } from '@lib/format';
import { sum } from '@lib/math';

export async function main() {
  const total = sum([1, 2, 3]);
  await new Svc().save(total);
  console.log(format(coreHelper(total)));
  return new Repo().find(total);
}
