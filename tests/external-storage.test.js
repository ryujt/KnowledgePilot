import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

// Supply a dedicated empty PostgreSQL database. Each run uses a private database
// and object directory to exercise independent API/worker sessions.
test(
  "PostgreSQL catalog transactions and immutable objects",
  {
    skip: !process.env.TEST_POSTGRES_ADMIN_URL,
  },
  async () => {
    const admin = new pg.Client({
      connectionString: process.env.TEST_POSTGRES_ADMIN_URL,
    });
    await admin.connect();
    const name = "kp_test_" + crypto.randomUUID().replaceAll("-", "");
    const root = await mkdtemp(join(tmpdir(), "kp-storage-"));
    const url = new URL(process.env.TEST_POSTGRES_ADMIN_URL);
    url.pathname = "/" + name;
    const env = {
      ...process.env,
      CATALOG_DATABASE_URL: url.href,
      CATALOG_BACKEND: "postgres",
      OBJECT_STORE_DIR: root,
    };
    function session(body, expectedExit = 0) {
      const source = `import {openCatalog} from './server/storage/catalog.js';
      import assert from 'node:assert/strict';
      const db=openCatalog(process.env.OBJECT_STORE_DIR);
      const write=db.prepare('INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(w,k,id) DO UPDATE SET value=excluded.value');
      const read=db.prepare('SELECT value FROM records WHERE w=? AND k=? AND id=?');
      try { ${body} } finally { db.close(); }`;
      return new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--input-type=module", "-e", source],
          { env, stdio: ["ignore", "ignore", "pipe"] },
        );
        let stderr = "";
        child.stderr.on("data", (chunk) => (stderr += chunk));
        child.on("error", reject);
        child.on("exit", (code) =>
          code === expectedExit ? resolve() : reject(new Error(stderr)),
        );
      });
    }
    try {
      await admin.query("CREATE DATABASE " + name);
      await Promise.all(
        Array.from({ length: 3 }, () =>
          session(`
      for(let i=0;i<8;i++){
        db.exec('BEGIN IMMEDIATE');
        const old=read.get('w','counter','id');
        write.run('w','counter','id',JSON.stringify((old?JSON.parse(old.value):0)+1));
        db.exec('COMMIT');
      }`),
        ),
      );
      await session(`
      assert.equal(JSON.parse(read.get('w','counter','id').value),24);
      db.exec('BEGIN IMMEDIATE');
      write.run('w','version','1',JSON.stringify({text:'durable 한국어'}));
      db.prepare('INSERT INTO blobs(w,id,bytes) VALUES(?,?,?) ON CONFLICT(w,id) DO NOTHING').run('w','source',Buffer.from('original'));
      db.exec('COMMIT');
      db.exec('BEGIN IMMEDIATE');
      write.run('w','version','1',JSON.stringify({text:'rolled back'}));
      db.prepare('DELETE FROM blobs WHERE w=? AND id=?').run('w','source');
      db.exec('ROLLBACK');
    `);
      assert.equal((await readdir(root)).length, 3);
      await session(`
      assert.equal(JSON.parse(read.get('w','version','1').value).text,'durable 한국어');
      assert.equal(Buffer.from(db.prepare('SELECT bytes FROM blobs WHERE w=? AND id=?').get('w','source').bytes).toString(),'original');
      db.prepare('INSERT INTO events(w,user,operation_id,stage,at) VALUES(?,?,?,?,?)').run('w','alice','op','queued','now');
      assert.equal(db.prepare('SELECT seq FROM events WHERE w=? AND user=? AND seq>? ORDER BY seq LIMIT 100').get('w','alice',0).seq,1);
      write.run('w','op','job',JSON.stringify({status:'running',lease:123}));
      assert.ok(db.prepare("SELECT w,value FROM records WHERE k='op' AND json_extract(value,'$.lease')<? ORDER BY rowid LIMIT 1").get(124));
    `);
      assert.equal((await readdir(root)).length, 2);
      // Terminate the client with a source deletion and a new body still pending.
      await session(
        `
        db.exec('BEGIN IMMEDIATE');
        write.run('w','version','1',JSON.stringify({text:'uncommitted crash body'}));
        db.prepare('DELETE FROM blobs WHERE w=? AND id=?').run('w','source');
        process.exit(73);
      `,
        73,
      );
      await session(`
        assert.equal(JSON.parse(read.get('w','version','1').value).text,'durable 한국어');
        assert.equal(Buffer.from(db.prepare('SELECT bytes FROM blobs WHERE w=? AND id=?').get('w','source').bytes).toString(),'original');
      `);
      assert.equal((await readdir(root)).length, 2);
    } finally {
      await admin.query("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)");
      await admin.end();
      await rm(root, { recursive: true, force: true });
    }
  },
);
