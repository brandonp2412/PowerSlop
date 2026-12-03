import test from "node:test";
import assert from "node:assert/strict";
import {
  parseHistory,
  historyURL,
  historyStart,
} from "./wholesale-history.mjs";

const header =
  "Node,ABC1234 - Test\nPoint of connection,Trading date,Trading period,$/MWh,Price status\n";

const rows = Array.from(
  { length: 48 },
  (_, i) => "ABC1234,29/11/2026," + (i + 1) + ",-2.5,Final",
).join("\n");

test("history rejects partial, duplicate, wrong-node and non-final records", () => {
  const parse = (s) => parseHistory(s, "ABC1234", "2026-11-29", "2026-11-29");
  assert.equal(parse(header + rows)[0].Prices.length, 48);
  assert.equal(parse(header + rows)[0].Prices[0].DollarsPerMegawattHour, -2.5);
  assert.throws(() => parse(header + rows.replace(/\n[^\n]+$/, "")));
  assert.throws(() => parse(header + rows + "\n" + rows.split("\n")[0]));
  assert.throws(() => parse(header + rows.replace("Final", "Interim")));
  assert.throws(() => parse(header + rows.replace("ABC1234,29", "DEF1234,29")));
});

test("history uses verified endpoint and two-year window", () => {
  assert.equal(historyStart("2026-11-29"), "2024-11-30");
  assert.ok(
    historyURL("ABC1234", "2026-11-29", "2026-11-29").includes(
      "POC=ABC1234&DateFrom=20261129&DateTo=20261129",
    ),
  );
});
