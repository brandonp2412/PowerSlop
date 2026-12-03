export const pulseSource = "https://signup.pulseenergy.co.nz/";

export function pulsePreviewStatus(body, icp) {
  if (
    body?.success === false &&
    /unable to find your rates/i.test(body.error?.message ?? "")
  ) {
    return "Public ICP price preview returned no rates";
  }
  if (body?.success !== true || body.data?.icpDetail?.ICP !== icp) {
    throw Error(
      "Pulse preview response could not be tied to the requested ICP",
    );
  }
  return "Exact ICP resolved. Price preview returned product metadata. Unit rates and daily charge remain unverified.";
}

// The first Get a Price step is a property lookup. Stop before the
// separate contact form and any request that could generate a lead.
export async function livePulsePreview(page, { ICP }) {
  await page.goto(pulseSource, {
    waitUntil: "domcontentloaded",
    timeout: 10000,
  });
  const toggle = page.getByText("Enter your ICP manually", { exact: true });
  await toggle.waitFor({ timeout: 6000 });
  await page.evaluate(() => {
    const control = [
      ...document.querySelectorAll("a,button,label,span"),
    ].findLast(
      (element) => element.innerText.trim() === "Enter your ICP manually",
    );
    if (!control) {
      throw Error("Pulse manual ICP option is unavailable");
    }
    control.click();
  });
  await page.locator("input[name=icp]:visible").fill(ICP, { timeout: 7000 });
  const response = page.waitForResponse(
    (r) => {
      if (
        r.url() !== pulseSource + "home/callPriceCalculator" ||
        !r.ok() ||
        r.request().method() !== "POST"
      ) {
        return false;
      }
      try {
        return r.request().postDataJSON()?.icp === ICP;
      } catch {
        return false;
      }
    },
    { timeout: 11000 },
  );
  const [preview] = await Promise.all([
    response,
    page.evaluate(() => {
      const button = [...document.querySelectorAll("button")].find(
        (element) =>
          element.innerText.trim().toLowerCase() === "get a price" &&
          element.getBoundingClientRect().width > 0,
      );
      if (!button || button.disabled) {
        throw Error("Pulse initial price lookup is unavailable");
      }
      button.click();
    }),
  ]);
  return {
    Retailer: "Pulse Energy Alliance",
    Source: pulseSource,
    Status: pulsePreviewStatus(await preview.json(), ICP),
  };
}
