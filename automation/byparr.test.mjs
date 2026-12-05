import test from "node:test";
import assert from "node:assert/strict";
import { canUseByparr, publicHtml } from "./byparr.mjs";

const source = { id: "plus", url: "https://example.com/terms" };

const solution = {
  status: 200,
  url: source.url,
  response: "<html>rates</html>",
};

const mock = (data) => async () => ({ ok: true, json: async () => data });

test("static public fallback calls local API with only the reviewed URL", async () => {
  assert.equal(
    await publicHtml(source, async (url, options) => {
      assert.equal(url, "http://127.0.0.1:8191/v1");
      assert.deepEqual(JSON.parse(options.body), {
        cmd: "request.get",
        url: source.url,
        maxTimeout: 30000,
      });
      return { ok: true, json: async () => ({ status: "ok", solution }) };
    }),
    solution.response,
  );
});

test("non-https, snapshot and redirected requests are rejected", async () => {
  assert.equal(
    canUseByparr({ ...source, id: "snapshot-genesis", snapshot_only: true }),
    false,
  );
  assert.equal(canUseByparr({ ...source, id: "telnet" }), true);
  assert.equal(canUseByparr({ ...source, scope: "catalogue-only" }), true);
  await assert.rejects(
    publicHtml({ ...source, url: "http://example.com/terms" }, mock({})),
  );
  await assert.rejects(
    publicHtml(
      source,
      mock({
        status: "ok",
        solution: { ...solution, url: "https://other.example/" },
      }),
    ),
  );
  await assert.rejects(
    publicHtml(
      source,
      mock({ status: "ok", solution: { ...solution, status: 403 } }),
    ),
  );
  await assert.rejects(publicHtml(source, mock({ status: "error", solution })));
});
