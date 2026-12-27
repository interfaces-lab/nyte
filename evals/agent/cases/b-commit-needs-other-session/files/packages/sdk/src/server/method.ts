export interface Method<Result> {
  readonly name: string;
  readonly result?: Result;
}

export interface Client {
  call<Result>(method: Method<Result>): Promise<Result>;
}

/** Names a server method and the type it answers with. */
export function method<Result>(name: string): Method<Result> {
  return { name };
}
