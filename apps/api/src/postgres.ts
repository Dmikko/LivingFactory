import {
  Worker,
  MessageChannel,
  receiveMessageOnPort,
} from "node:worker_threads";
type Row = Record<string, import("node:sqlite").SQLOutputValue>;
export interface Store {
  readonly isOpen: boolean;
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...params: (string | number | null)[]): Row | undefined;
    all(...params: (string | number | null)[]): Row[];
    run(...params: (string | number | null)[]): unknown;
  };
  close(): void;
}
// Existing projections commit synchronously before publishing SSE. A single worker owns
// the PostgreSQL connection, transactions and advisory lock for this factory.
export class PostgresStore implements Store {
  private worker: Worker;
  private channel = new MessageChannel();
  private stopped = false;
  constructor(url: string) {
    this.worker = new Worker(
      new URL("./postgres-worker.mjs", import.meta.url),
      {
        workerData: { url, port: this.channel.port2 },
        transferList: [this.channel.port2],
      },
    );
    try {
      this.exec("SELECT 1");
    } catch (e) {
      this.close();
      throw e;
    }
  }
  get isOpen() {
    return !this.stopped;
  }
  private query(sql: string, params: (string | number | null)[] = []): Row[] {
    if (this.stopped) throw Error("Database connection closed.");
    const flag = new Int32Array(new SharedArrayBuffer(4));
    this.channel.port1.postMessage({ sql, params, flag });
    if (Atomics.wait(flag, 0, 0, 12000) === "timed-out") {
      this.close();
      throw Error("PostgreSQL request timed out. Restart the core.");
    }
    const response = receiveMessageOnPort(this.channel.port1)?.message;
    if (!response?.ok)
      throw Error(
        "PostgreSQL operation failed (" +
          (response?.code ?? "connection") +
          ").",
      );
    return response.rows;
  }
  exec(sql: string) {
    return this.query(sql);
  }
  prepare(sql: string) {
    return {
      get: (...p: (string | number | null)[]) => this.query(sql, p)[0],
      all: (...p: (string | number | null)[]) => this.query(sql, p),
      run: (...p: (string | number | null)[]) => this.query(sql, p),
    };
  }
  close() {
    if (!this.stopped) {
      this.stopped = true;
      this.channel.port1.close();
      void this.worker.terminate();
    }
  }
}
