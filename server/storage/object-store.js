import { createHash, randomUUID } from "node:crypto";
import { open, readFile, readdir, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Root must be shared by every API and worker using the same catalog.
export class ObjectStore {
  constructor(root) {
    this.root = root;
  }

  async initialize() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }

  async write(bytes) {
    const key = randomUUID();
    const file = await open(join(this.root, key), "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    const reference = { key, size: bytes.length, sha256: digest(bytes) };
    await this.read(reference);
    const directory = await open(this.root, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    return reference;
  }

  async read(reference) {
    if (!/^[a-f0-9-]{36}$/.test(reference.key))
      throw new Error("Invalid catalog object key");
    const bytes = await readFile(join(this.root, reference.key));
    if (
      bytes.length !== Number(reference.size) ||
      digest(bytes) !== reference.sha256
    )
      throw new Error("Catalog object integrity check failed");
    return bytes;
  }

  async collect(live) {
    for (const name of await readdir(this.root)) {
      if (/^[a-f0-9-]{36}$/.test(name) && !live.has(name))
        await unlink(join(this.root, name));
    }
  }
}
