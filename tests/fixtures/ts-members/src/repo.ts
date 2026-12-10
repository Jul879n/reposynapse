export class UserRepo {
  find(id: string): string {
    return id;
  }
  static create(): UserRepo {
    return new UserRepo();
  }
}

export class Logger {
  info(msg: string): void {}
}
