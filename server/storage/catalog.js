import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import {
  MessageChannel,
  Worker,
  receiveMessageOnPort,
} from "node:worker_threads";

const localSchema = `
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  PRAGMA secure_delete=ON;
  CREATE TABLE IF NOT EXISTS records(w TEXT,k TEXT,id TEXT,value TEXT,PRIMARY KEY(w,k,id));
  CREATE TABLE IF NOT EXISTS blobs(w TEXT,id TEXT,bytes BLOB,PRIMARY KEY(w,id));
  CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,w TEXT,user TEXT,operation_id TEXT,stage TEXT,at TEXT);
`;

// Existing catalog callbacks are synchronous. Keep each connection on a dedicated
// I/O thread so every statement in a callback uses the same PostgreSQL transaction.
class PostgresCatalog {
  isTransaction = false;

  constructor(directory) {
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.signal = new Int32Array(new SharedArrayBuffer(4));
    this.worker = new Worker(new URL("./postgres-worker.js", import.meta.url), {
      workerData: { port: port2, signal: this.signal, directory },
      transferList: [port2],
      execArgv: [],
    });
    this.worker.unref();
    this.port.unref();
    this.call("initialize");
  }

  call(method, sql, args = []) {
    if (this.closed) throw new Error("PostgreSQL catalog connection closed");
    Atomics.store(this.signal, 0, 0);
    this.port.postMessage({ method, sql, args });
    if (Atomics.wait(this.signal, 0, 0, 120000) === "timed-out") {
      this.close();
      throw new Error(
        "Catalog connection timed out; restart process to reconnect",
      );
    }
    const { value, error } = receiveMessageOnPort(this.port).message;
    if (error)
      throw Object.assign(new Error(error.message), { code: error.code });
    return value;
  }

  exec(sql) {
    this.call("exec", sql);
    this.isTransaction = sql === "BEGIN IMMEDIATE";
  }

  prepare(sql) {
    return Object.fromEntries(
      ["all", "get", "run"].map((method) => [
        method,
        (...args) => this.call(method, sql, args),
      ]),
    );
  }

  close() {
    this.closed = true;
    this.port.close();
    void this.worker.terminate();
  }
}

export function openCatalog(directory) {
  switch (process.env.CATALOG_BACKEND || "sqlite") {
    case "postgres":
      return new PostgresCatalog(directory);
    case "sqlite": {
      const db = new DatabaseSync(join(directory, "catalog.sqlite"));
      db.exec(localSchema);
      return db;
    }
    default:
      throw new Error("Unsupported CATALOG_BACKEND");
  }
}
