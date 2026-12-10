import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { quoteDue, runQuoteRequests } from "./quote-requests.mjs";

const policy = { allowQuoteRequests: true };

const page = { close: async () => {} };

function provider(submit) {
  const calls = [];
  return {
    calls,
    id: "p",
    retailer: "P",
    adapter: {
      prepare: async () => calls.push("prepare"),
      submit: async () => {
        calls.push("submit");
        return submit();
      },
    },
  };
}

async function statePath() {
  return join(await mkdtemp(join(tmpdir(), "quote-")), "state.json");
}

test("quote requests need their own capability", async () => {
  await assert.rejects(
    runQuoteRequests({
      policy: { allowSwitch: true },
      providers: [],
      statePath: await statePath(),
    }),
  );
});

test("a request is sent once, then not again until it is old", async () => {
  const path = await statePath();
  const p = provider(() => ({ state: "quote-requested" }));
  const run = (now) =>
    runQuoteRequests({
      policy,
      customer: {},
      newPage: async () => page,
      statePath: path,
      providers: [p],
      now,
    });
  const t0 = Date.parse("2026-12-10T00:00:00Z");
  assert.deepEqual(await run(t0), [{ id: "p", outcome: "quote-requested" }]);
  assert.deepEqual(await run(t0 + 86400000), [{ id: "p", outcome: "not due" }]);
  assert.equal((await run(t0 + 46 * 86400000))[0].outcome, "quote-requested");
});

test("a failure after sending is never retried", async () => {
  const path = await statePath();
  const p = provider(() => {
    throw Error("network dropped");
  });
  const run = () =>
    runQuoteRequests({
      policy,
      customer: {},
      newPage: async () => page,
      statePath: path,
      providers: [p],
    });
  assert.equal((await run())[0].outcome, "unconfirmed");
  assert.equal((await run())[0].outcome, "not due");
  assert.equal(JSON.parse(await readFile(path, "utf8")).p.state, "unconfirmed");
});

test("a form failure before sending can be retried", async () => {
  const path = await statePath();
  const p = provider(() => ({ state: "quote-requested" }));
  p.adapter.prepare = async () => {
    throw Error("form changed");
  };
  const run = () =>
    runQuoteRequests({
      policy,
      customer: {},
      newPage: async () => page,
      statePath: path,
      providers: [p],
    });
  assert.equal((await run())[0].outcome, "failed");
  assert.equal((await run())[0].outcome, "failed");
});

test("dry runs send nothing and record nothing", async () => {
  const path = await statePath();
  const p = provider(() => ({ state: "quote-requested" }));
  const out = await runQuoteRequests({
    policy,
    dryRun: true,
    newPage: async () => page,
    statePath: path,
    providers: [p],
  });
  assert.deepEqual(out, [{ id: "p", outcome: "due" }]);
  assert.deepEqual(p.calls, []);
  assert.equal(quoteDue(undefined, 0, 45), true);
});
