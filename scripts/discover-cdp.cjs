const { chromium } = require(
  process.env.HOME +
    "/.config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
);
const fs = require("node:fs"),
  path = require("node:path");

(async () => {
  const b = await chromium.connectOverCDP("http://127.0.0.1:9223");
  const c = b.contexts()[0];
  const candidates = c
    .pages()
    .filter((p) => p.url().startsWith("https://app.powershop.nz/dashboard"));
  console.log("candidate count", candidates.length);
  const p = candidates.at(-1);
  if (!p) {
    throw Error("No authenticated tab");
  }
  const s = await c.newCDPSession(p);
  await s.send("Network.enable", { maxPostDataSize: 1048576 });
  const ops = new Map();
  let n = 0;
  s.on("Network.requestWillBeSent", (e) => {
    if (e.request.url === "https://api.powershop.nz/v1/graphql/") {
      n++;
      try {
        let q = JSON.parse(e.request.postData || "null");
        if (!Array.isArray(q)) {
          q = [q];
        }
        for (const x of q) {
          if (
            !x ||
            typeof x.query !== "string" ||
            /\bmutation\b/i.test(x.query)
          ) {
            continue;
          }
          const op =
            x.operationName ||
            x.query.match(/\bquery\s+(\w+)/)?.[1] ||
            "anonymous";
          ops.set(op, {
            operation: op,
            query: x.query,
            variableNames: Object.keys(x.variables || {}),
          });
        }
      } catch {}
    }
  });
  await p.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
  await p.waitForTimeout(5000);
  console.log("network requests", n, "ops", Array.from(ops.keys()));
  const dir = path.join(process.env.HOME, "powerslop/data/powershop-discovery");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(dir, "dashboard-operations.json"),
    JSON.stringify([...ops.values()], null, 2),
    { mode: 0o600 },
  );
  await s.detach();
  process.exit();
})().catch((e) => {
  console.log("CDP probe:", e.message.split("\n")[0]);
  process.exit(1);
});
