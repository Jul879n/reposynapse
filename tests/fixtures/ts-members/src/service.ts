import { UserRepo, Logger } from './repo';

const log = new Logger();

export class Service {
  private repo: UserRepo;
  constructor(repo: UserRepo) {
    this.repo = repo;
  }
  load(id: string): string {
    log.info('load');
    return this.repo.find(id);
  }
  build(): UserRepo {
    return UserRepo.create();
  }
}

export function typedParam(r: UserRepo, id: string): string {
  return r.find(id);
}

export function viaNew(id: string): string {
  const local = new UserRepo();
  return local.find(id);
}

export function ambiguous(s: Shared): number {
  return s.run();
}

export function unknownMethod(r: UserRepo): void {
  r.nope();
}
