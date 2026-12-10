import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = fileURLToPath(new URL(".", import.meta.url));

const target = path.join(root, "dist");

await rm(target, { recursive: true, force: true });

await mkdir(target, { recursive: true });

for (const name of [
  "manifest.json",
  "background.js",
  "powershop.js",
  "meter-import.mjs",
  "bridge.js",
  "connect.html",
  "connect.css",
  "connect.js",
]) {
  await cp(path.join(root, name), path.join(target, name));
}

await cp(
  path.join(root, "../providers/powershop.mjs"),
  path.join(target, "powershop.mjs"),
);

const archive = path.join(root, "../site/dist/wattsnipe-extension.zip");

await mkdir(path.dirname(archive), { recursive: true });

await rm(archive, { force: true });

execFileSync("zip", ["-q", "-r", archive, "."], { cwd: target });
