import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(import.meta.url);

const patchright = join(
  homedir(),
  ".config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
);

const { chromium } = require(patchright);

// This utility recognizes only the Google page in the left, narrow Brave
// window. It reuses that existing tab and never creates/selects another tab.
export async function openPinnedPage() {
  const browser = await chromium.connectOverCDP(
    process.env.WATTSNIPE_CDP ?? "http://127.0.0.1:9223",
  );
  const session = await browser.newBrowserCDPSession();

  try {
    const targets = (await session.send("Target.getTargets")).targetInfos;
    const matches = [];
    for (const target of targets) {
      if (target.type !== "page") {
        continue;
      }
      let origin;
      try {
        origin = new URL(target.url).origin;
      } catch {
        continue;
      }
      if (origin !== "https://www.google.com") {
        continue;
      }
      const { windowId, bounds } = await session.send(
        "Browser.getWindowForTarget",
        { targetId: target.targetId },
      );
      if (bounds.left === 0 && bounds.width >= 700 && bounds.width <= 1200) {
        matches.push({ targetId: target.targetId, windowId });
      }
    }
    if (matches.length !== 1) {
      throw new Error(
        "Expected one Google-origin anchor in the left Brave window; no browser fallback is allowed.",
      );
    }
    const { targetId, windowId } = matches[0];
    const context = browser.contexts()[0];
    let page;
    for (let n = 0; n < 40 && !page; n++) {
      for (const candidate of context.pages()) {
        const child = await context.newCDPSession(candidate);
        try {
          const info = (await child.send("Target.getTargetInfo")).targetInfo;
          if (info.targetId === targetId && info.type === "page") {
            page = candidate;
          }
        } finally {
          await child.detach();
        }
        if (page) {
          break;
        }
      }
      if (!page) {
        await sleep(100);
      }
    }
    if (!page) {
      throw new Error("Pinned Google tab is not available to Patchright.");
    }
    const check = await session.send("Browser.getWindowForTarget", {
      targetId,
    });
    if (
      check.windowId !== windowId ||
      check.bounds.left !== 0 ||
      check.bounds.width < 700 ||
      check.bounds.width > 1200
    ) {
      throw new Error(
        "Google anchor no longer belongs to the pinned left Brave window.",
      );
    }
    return {
      page,
      windowId,
      async close() {
        // Restore the user's clean anchor page without closing or activating it.
        await page
          .goto("https://www.google.com", {
            waitUntil: "domcontentloaded",
            timeout: 15000,
          })
          .catch(() => {});
        await session.detach().catch(() => {});
        await browser.close().catch(() => {});
      },
    };
  } catch (error) {
    await session.detach().catch(() => {});
    await browser.close().catch(() => {});
    throw error;
  }
}
