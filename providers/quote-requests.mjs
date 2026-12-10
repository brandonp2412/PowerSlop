// Asks retailers that only quote by request (a form, then an emailed offer) for
// this household's exact price. A request is not a switch, a credit check or a
// purchase, so it has its own capability and never needs terms authorisation.
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { requireCapability } from "./automation-policy.mjs";
import { stackOnboarding } from "./stack-onboarding.mjs";

const day = 86400000;

// Each entry needs prepare(page, customer) and submit(page).
export const quoteRequestProviders = Object.freeze([
  { id: "stack-energy", retailer: "Stack Energy", adapter: stackOnboarding },
]);

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") {
      return {};
    }
    throw e;
  }
}

async function writeState(path, state) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + ".tmp";
  const file = await open(temp, "w", 0o600);

  try {
    await file.writeFile(JSON.stringify(state, null, 2));
    await file.sync();
  } finally {
    await file.close();
  }

  await rename(temp, path);
}

// A request is due when none was made, or the last one is old enough that the
// retailer's offer will have expired. An unknown outcome is never retried.
export function quoteDue(record, now, repeatDays) {
  if (!record) {
    return true;
  }
  if (record.state === "attempting" || record.state === "unconfirmed") {
    return false;
  }
  return now - Date.parse(record.at) >= repeatDays * day;
}

export async function runQuoteRequests({
  policy,
  customer,
  newPage,
  statePath,
  now = Date.now(),
  repeatDays = 45,
  dryRun = false,
  only,
  providers = quoteRequestProviders,
  log = () => {},
}) {
  requireCapability(policy, "allowQuoteRequests");
  const results = [];

  for (const provider of providers) {
    if (only && only !== provider.id) {
      continue;
    }
    const state = await readState(statePath);
    if (!quoteDue(state[provider.id], now, repeatDays)) {
      results.push({ id: provider.id, outcome: "not due" });
      continue;
    }
    if (dryRun) {
      results.push({ id: provider.id, outcome: "due" });
      continue;
    }
    // Written before the form is sent: a crash leaves "attempting", which is
    // never retried automatically.
    state[provider.id] = {
      state: "attempting",
      at: new Date(now).toISOString(),
    };
    await writeState(statePath, state);
    const page = await newPage();
    try {
      try {
        await provider.adapter.prepare(page, customer);
      } catch (e) {
        // Nothing was sent, so a later run may try again.
        delete state[provider.id];
        log(provider.id + ": " + e.message);
        results.push({ id: provider.id, outcome: "failed", error: e.message });
        await writeState(statePath, state);
        continue;
      }
      try {
        const result = await provider.adapter.submit(page, customer);
        state[provider.id] = {
          state: result.state,
          at: new Date().toISOString(),
        };
        results.push({ id: provider.id, outcome: result.state });
      } catch (e) {
        state[provider.id] = {
          state: "unconfirmed",
          at: new Date().toISOString(),
        };
        log(provider.id + ": " + e.message);
        results.push({ id: provider.id, outcome: "unconfirmed" });
      }
    } finally {
      await page.close().catch(() => {});
    }
    await writeState(statePath, state);
  }

  return results;
}
