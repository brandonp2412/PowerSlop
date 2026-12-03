export const captureEMI = () => {
  const t = [...document.querySelectorAll("table")].find((t) =>
    [...t.rows].some((r) => r.cells[0]?.innerText.trim() === "Auckland"),
  );
  if (
    !t ||
    document.querySelector("#MarketSegment")?.value !== "Res" ||
    document.querySelector("#ParentCompany")?.value !== "N"
  ) {
    throw Error("Wrong market report");
  }
  const h = [...t.rows[0].cells].map((c) => c.innerText.trim());
  const vals = [
    ...[...t.rows].find((r) => r.cells[0]?.innerText.trim() === "Auckland")
      .cells,
  ].map((c) => c.innerText.trim());
  const unique = new Map();

  for (let i = 2; i < h.length; i++) {
    const n = Number(vals[3 + (i - 2) * 2]?.replace(/,/g, ""));
    if (n > 0 && h[i] !== "Direct purchasers/generators") {
      if (unique.has(h[i]) && unique.get(h[i]) !== n) {
        throw Error("Conflicting trader count");
      }
      unique.set(h[i], n);
    }
  }

  if (unique.size < 10) {
    throw Error("Unexpectedly sparse coverage");
  }
  return {
    region: "Auckland",
    period:
      document.querySelector('input[value*="Oct 2026"]')?.value ??
      document.querySelector('input[id*="Date"]')?.value ??
      "",
    total: Number(vals[1].replace(/,/g, "")),
    traders: [...unique].map(([name, connections]) => ({ name, connections })),
  };
};
