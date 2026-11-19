#!/usr/bin/env node
/*
 * Runs before `pnpm dev:api` / `pnpm start`. Stops leftover copies of THIS API
 * (e.g. a `tsx watch` orphaned when a terminal tab was closed) so the port is free.
 * It never kills an unrelated program: if something else owns the port it prints
 * what it is and exits with an error instead.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(apiDir, "../..");

function portFromEnvFile() {
  try {
    const match = readFileSync(resolve(repoRoot, ".env"), "utf8").match(/^\s*PORT\s*=\s*(\d+)/m);
    return match?.[1];
  } catch {
    return undefined;
  }
}
const port = Number(process.env.PORT ?? portFromEnvFile() ?? 8787);

if (process.platform === "win32") process.exit(0); // lsof/ps unavailable; server prints a clear error instead

function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** All processes as { pid, ppid, command }. */
function processes() {
  return run("ps", ["-axo", "pid=,ppid=,command="])
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }));
}

function cwdOf(pid) {
  const out = run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)]);
  return out.split("\n").find((l) => l.startsWith("n"))?.slice(1) ?? "";
}

/** True when the process runs this repo's API server or its tsx watcher. */
function belongsToThisApi(proc) {
  if (!/(src\/server\.ts|dist\/server\.js)/.test(proc.command)) return false;
  return proc.command.includes(repoRoot) || cwdOf(proc.pid) === apiDir || cwdOf(proc.pid) === repoRoot;
}

const all = processes();
const byPid = new Map(all.map((p) => [p.pid, p]));
const toStop = new Set();

// 1. Whatever is listening on the port.
const listeners = run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n").filter(Boolean).map(Number);
for (const pid of listeners) {
  const proc = byPid.get(pid);
  if (!proc) continue;
  if (!belongsToThisApi(proc)) {
    console.error(`\n✖ Port ${port} is used by another program (PID ${pid}):\n  ${proc.command}\n` +
      `  Stop it, or set PORT=<other port> in .env (and update the API URL in the extension settings).\n`);
    process.exit(1);
  }
  toStop.add(pid);
  const parent = byPid.get(proc.ppid);
  if (parent && /tsx.*watch/.test(parent.command) && belongsToThisApi(parent)) toStop.add(parent.pid);
}

// 2. Orphaned watchers (parent = 1) of this API: they would restart the server and grab the port again.
for (const proc of all) {
  if (proc.ppid === 1 && /tsx.*watch/.test(proc.command) && belongsToThisApi(proc)) {
    toStop.add(proc.pid);
    for (const child of all) if (child.ppid === proc.pid) toStop.add(child.pid);
  }
}
toStop.delete(process.pid);

if (toStop.size === 0) process.exit(0);

for (const pid of toStop) {
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
}
// Wait up to ~3 s for the port to be released, then force.
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (let i = 0; i < 30; i++) {
  if (!run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"])) break;
  sleep(100);
}
for (const pid of toStop) {
  try {
    process.kill(pid, 0);
    process.kill(pid, "SIGKILL");
  } catch {}
}
console.log(`↻ Stopped a previous API instance on port ${port} (PID ${[...toStop].join(", ")}).`);
