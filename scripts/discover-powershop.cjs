const { chromium } = require(
  process.env.HOME +
    "/.config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
);
const fs = require("node:fs");
const path = require("node:path");

(async () => {
  const b = await chromium.connectOverCDP("http://127.0.0.1:9223");
  const p = b
    .contexts()[0]
    .pages()
    .find((p) =>
      p.url().startsWith("https://app.powershop.nz/dashboard/usage/trends"),
    );
  if (!p) {
    throw Error("Research tab not found");
  }
  const base = "https://app.powershop.nz";
  const out = path.join(
    process.env.HOME,
    "wattsnipe",
    "data",
    "powershop-discovery",
  );
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  const ops = new Map();
  const pending = new Set();
  function shape(x, d = 0) {
    if (d > 7) {
      return typeof x;
    }
    if (x === null) {
      return "null";
    }
    if (Array.isArray(x)) {
      return x.length ? [shape(x[0], d + 1)] : [];
    }
    if (typeof x === "object") {
      return Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, shape(v, d + 1)]),
      );
    }
    return typeof x;
  }
  function safeQuery(q) {
    return typeof q === "string" && !/\bmutation\b/i.test(q);
  }
  p.on("response", (r) => {
    const task = (async () => {
      try {
        if (
          r.url() !== "https://api.powershop.nz/v1/graphql/" ||
          r.request().method() !== "POST"
        ) {
          return;
        }
        let q = r.request().postDataJSON();
        let j = await r.json();
        if (!Array.isArray(q)) {
          q = [q];
        }
        if (!Array.isArray(j)) {
          j = [j];
        }
        for (let i = 0; i < q.length; i++) {
          const x = q[i],
            y = j[i] || {};
          if (!safeQuery(x.query)) {
            continue;
          }
          const op =
            x.operationName ||
            x.query.match(/\bquery\s+(\w+)/)?.[1] ||
            "anonymous";
          ops.set(op, {
            operation: op,
            query: x.query,
            variables: Object.keys(x.variables || {}),
            response: shape(y.data),
            status: r.status(),
            errors:
              y.errors?.map((e) => e.extensions?.code || "GraphQL error") || [],
          });
        }
      } catch {}
    })();
    pending.add(task);
    task.finally(() => pending.delete(task));
  });
  for (const route of [
    "/dashboard/usage/trends?usagePeriod=DAY_INTERVAL&startOn=2026-11-01&endOn=2026-11-30",
    "/dashboard/usage/usage-pattern",
    "/dashboard/usage/meter-readings",
    "/dashboard/activity",
    "/dashboard/payments",
    "/dashboard/properties",
    "/dashboard",
  ]) {
    try {
      await p.goto(base + route, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
      await p.waitForTimeout(2200);
      console.log(
        "view",
        route.split("?")[0],
        "actual",
        p.url().split("?")[0],
        "operations",
        ops.size,
      );
    } catch {
      console.log("view unavailable", route.split("?")[0]);
    }
  }
  await Promise.allSettled([...pending]);
  fs.writeFileSync(
    path.join(out, "operations.json"),
    JSON.stringify([...ops.values()], null, 2),
    { mode: 0o600 },
  );
  console.log("Operations:", [...ops.keys()].join(", "));
  process.exit();
})().catch((e) => {
  console.log("Discovery failed:", e.message.split("\n")[0]);
  process.exit(1);
});
