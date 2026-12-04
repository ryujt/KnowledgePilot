import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const children = ["index.js", "worker.js"].map((name) =>
  spawn(process.execPath, [fileURLToPath(new URL(name, import.meta.url))], {
    stdio: "inherit",
  }),
);
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children)
    if (child.exitCode === null) child.kill("SIGTERM");
}
for (const child of children) {
  child.once("error", () => stop(1));
  child.once("exit", (code) => stop(code ?? 1));
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));
