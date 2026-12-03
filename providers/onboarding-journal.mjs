import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function onboardingJournal(directory) {
  const path = (id) => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
      throw Error("Invalid application ID");
    }
    return join(directory, id + ".json");
  };
  return {
    async reserve(id, providerId) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      let file;
      try {
        file = await open(path(id), "wx", 0o600);
      } catch (e) {
        if (e.code === "EEXIST") {
          throw Error(
            "Application already attempted; reconcile rather than retry",
          );
        }
        throw e;
      }
      try {
        await file.writeFile(
          JSON.stringify({
            providerId,
            state: "attempting",
            attemptedAt: new Date().toISOString(),
          }),
        );
        await file.sync();
      } finally {
        await file.close();
      }
      const dir = await open(directory, "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    },
    async record(id, state) {
      const dest = path(id),
        previous = JSON.parse(await readFile(dest, "utf8"));
      const temp = dest + ".tmp";
      await writeFile(
        temp,
        JSON.stringify({
          ...previous,
          state,
          updatedAt: new Date().toISOString(),
        }),
        { mode: 0o600 },
      );
      const file = await open(temp, "r");
      try {
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, dest);
      const dir = await open(directory, "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    },
  };
}
