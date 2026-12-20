declare module 'node:sqlite' {
  export interface StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export class StatementSync {
    run(...anonymousParameters: Array<string | number | bigint | Uint8Array | null>): StatementResultingChanges;
    get(...anonymousParameters: Array<string | number | bigint | Uint8Array | null>): Record<string, unknown> | undefined;
    all(...anonymousParameters: Array<string | number | bigint | Uint8Array | null>): Array<Record<string, unknown>>;
  }

  export class DatabaseSync {
    constructor(location: string, options?: { open?: boolean; readOnly?: boolean; allowExtension?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
