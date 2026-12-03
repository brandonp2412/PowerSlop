import test from "node:test";
import assert from "node:assert/strict";
import {
  switchingPeriod,
  switchingURL,
  parseSwitchingRows,
} from "./switching-audit.mjs";

const row = (code, name, g = "7", l = "11", n = "-4") => [
  "01/11/2025",
  "31/10/2026",
  "2",
  "Auckland",
  code,
  name,
  "All combined",
  g,
  l,
  n,
  "0.00",
  "0.00",
  "0.00",
];

test("annual switching period uses calendar months including leap years", () => {
  assert.deepEqual(switchingPeriod("2026-10-31"), {
    Start: "2025-11-01",
    End: "2026-10-31",
  });
  assert.deepEqual(switchingPeriod("2024-02-29"), {
    Start: "2023-03-01",
    End: "2024-02-29",
  });
  assert.throws(() => switchingPeriod("2026-10-15"));
  assert.match(switchingURL("2026-10-31"), /RetailEntity=Trader/);
});

test("gross gains and losses retained; missing trader not inferred as zero", () => {
  const r = parseSwitchingRows(
    [
      row("GIVE", "Paua to the People"),
      row("TTTL", "Tensor NZ", "0", "1", "-1"),
    ],
    "2026-10-31",
  );
  assert.deepEqual(r.Traders[0], {
    Code: "GIVE",
    Retailer: "Paua to the People",
    Gains: 7,
    Losses: 11,
  });
  assert.equal(
    r.Traders.find((x) => x.Code === "ORSL"),
    undefined,
  );
  assert.throws(() =>
    parseSwitchingRows(
      [row("GIVE", "Paua to the People"), row("GIVE", "Paua to the People")],
      "2026-10-31",
    ),
  );
  assert.throws(() =>
    parseSwitchingRows(
      [
        row("GIVE", "Paua to the People", "7", "11", "0"),
        row("TTTL", "Tensor NZ", "0", "1", "-1"),
      ],
      "2026-10-31",
    ),
  );
});
