import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCredentials, credentialRoot } from "./credentials.mjs";

test("existing literal configuration remains unchanged", () => {
  const config = {
    accountHolder: "Example",
    accountNumber: "00-0000-0000000-00",
  };
  assert.equal(resolveCredentials(config), config);
});

test("cross-runtime resolver resolves named credentials privately and rejects unknown references", async () => {
  const root = await mkdtemp(join(tmpdir(), "powerslop-credentials-"));
  const old = process.env.POWERSLOP_SYNTHETIC_SECRET;
  try {
    await mkdir(join(root, "data"), { mode: 0o700 });
    await copyFile(
      join(credentialRoot, "credentials.py"),
      join(root, "credentials.py"),
    );
    await writeFile(
      join(root, "data", "credentials.json"),
      JSON.stringify({
        secrets: {
          demo: { provider: "env", name: "POWERSLOP_SYNTHETIC_SECRET" },
        },
      }),
      { mode: 0o600 },
    );
    process.env.POWERSLOP_SYNTHETIC_SECRET = "synthetic";
    assert.deepEqual(
      resolveCredentials({ field: { secretRef: "demo" } }, root),
      { field: "synthetic" },
    );
    assert.throws(
      () => resolveCredentials({ secretRef: "unknown" }, root),
      /Credential resolution failed/,
    );
  } finally {
    if (old === undefined) {
      delete process.env.POWERSLOP_SYNTHETIC_SECRET;
    } else {
      process.env.POWERSLOP_SYNTHETIC_SECRET = old;
    }
    await rm(root, { recursive: true, force: true });
  }
});
