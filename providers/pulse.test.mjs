import assert from "node:assert/strict";
import test from "node:test";
import { pulsePreviewStatus } from "./pulse.mjs";

test("Pulse separates calculator errors from exact-ICP product metadata", () => {
  assert.equal(
    pulsePreviewStatus(
      {
        success: false,
        error: {
          message:
            "Sorry we are unable to find your rates. Please try again or request a call back.",
        },
      },
      "TEST",
    ),
    "Public ICP price preview returned no rates",
  );
  assert.match(
    pulsePreviewStatus(
      { success: true, data: { icpDetail: { ICP: "TEST" } } },
      "TEST",
    ),
    /Unit rates and daily charge remain unverified/,
  );
  assert.throws(
    () =>
      pulsePreviewStatus(
        { success: true, data: { icpDetail: { ICP: "OTHER" } } },
        "TEST",
      ),
    /requested ICP/,
  );
});
