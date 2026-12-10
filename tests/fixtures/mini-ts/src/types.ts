export interface Saver {
  save(x: number): Promise<void>;
}

export type Id = string | number;

export interface Named {
  name: string;
}
