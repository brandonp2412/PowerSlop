import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const credentialRoot = fileURLToPath(new URL("../", import.meta.url));

export const wattsnipeBinary =
  process.env.WATTSNIPE_BINARY ?? join(credentialRoot, "bin", "wattsnipe");

export function resolveCredentials(value, root = credentialRoot) {
  // Avoid launching a process for unchanged legacy configuration.
  function hasRef(x) {
    return (
      x &&
      typeof x === "object" &&
      (Object.hasOwn(x, "secretRef") || Object.values(x).some(hasRef))
    );
  }

  if (!hasRef(value)) {
    return value;
  }

  try {
    return JSON.parse(
      execFileSync(
        wattsnipeBinary,
        ["credentials", "resolve", "--root", root],
        {
          input: JSON.stringify(value),
          encoding: "utf8",
          timeout: 60000,
          stdio: ["pipe", "pipe", "ignore"],
        },
      ),
    );
  } catch {
    throw Error(
      "Credential resolution failed; check private settings and unlocked manager",
    );
  }
}
