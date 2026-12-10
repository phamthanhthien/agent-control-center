export interface ServerContainer {
  now(): Date;
}

export function createContainer(): ServerContainer {
  return { now: () => new Date() };
}
