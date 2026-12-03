import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile, rename, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const require = createRequire(import.meta.url);

const root = fileURLToPath(new URL(".", import.meta.url));

const output = join(root, "data", "powershop-ratecard.json");

const source = "https://www.powershop.co.nz/our-rates/";

let browser, session, dir;

try {
  let chromium;

  try {
    ({ chromium } = require("patchright"));
  } catch {
    ({ chromium } = require(
      join(
        homedir(),
        ".config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
      ),
    ));
  }

  browser = await chromium.connectOverCDP(
    process.env.POWERSLOP_CDP ?? "http://127.0.0.1:9223",
  );
  session = await browser.newBrowserCDPSession();
  const context = browser.contexts()[0];
  const response = await context.request.get(source, { timeout: 15000 });
  if (!response.ok()) {
    throw Error("Ratecard index HTTP " + response.status());
  }
  const html = await response.text();
  const matches = [
    ...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi),
  ].filter((m) =>
    /Auckland North (?:&amp;|&) West \(Vector network\)/i.test(
      m[2]
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
  const urls = [...new Set(matches.map((m) => new URL(m[1], source).href))];
  if (
    urls.length !== 1 ||
    !/^https:\/\/www\.powershop\.co\.nz\/public\/Ratecards\/[^?#]+\.pdf$/i.test(
      urls[0],
    )
  ) {
    throw Error("No unique trusted Auckland North & West ratecard");
  }
  const url = urls[0],
    pdf = await context.request.get(url, { timeout: 15000 });
  if (!pdf.ok() || pdf.url() !== url) {
    throw Error("Unexpected ratecard response");
  }
  const bytes = await pdf.body();
  if (bytes.length > 5_000_000 || bytes.subarray(0, 5).toString() !== "%PDF-") {
    throw Error("Invalid ratecard PDF");
  }
  dir = await mkdtemp(join(tmpdir(), "powerslop-ratecard-"));
  const file = join(dir, "ratecard.pdf");
  await writeFile(file, bytes, { mode: 0o600 });
  const raw = execFileSync(
    "uv",
    [
      "run",
      "--no-project",
      "--with",
      "pypdf==6.1.3",
      "python",
      join(root, "providers/powershop_ratecard.py"),
      file,
      url,
    ],
    { cwd: root, encoding: "utf8", timeout: 45000, maxBuffer: 1000000 },
  );
  const data = JSON.parse(raw);
  await writeFile(output + ".tmp", JSON.stringify(data, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(output + ".tmp", output);
  console.log(
    "Powershop ratecard: " +
      data.audit.invoiceMatched +
      " invoice segments matched",
  );
} catch (e) {
  // Never silently retain a model after a failed or changed source.
  await rm(output, { force: true });
  console.error(
    "Powershop ratecard unavailable: " + String(e.message).split("\n")[0],
  );
  process.exitCode = 1;
} finally {
  if (dir) {
    await rm(dir, { recursive: true, force: true });
  }
  if (session) {
    await session.detach().catch(() => {});
  }
}

process.exit(process.exitCode ?? 0);
