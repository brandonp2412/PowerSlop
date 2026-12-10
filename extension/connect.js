const site = "https://brandonp2412.github.io/WattSnipe/";
const shop = "https://app.powershop.nz/dashboard";
const $ = id => document.getElementById(id);
let tabId, payload;
const status = text => { $("status").textContent = text; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const busy = value => {
  $("find").disabled = value;
  $("read").disabled = value || !$("properties").value;
  $("properties").disabled = value || !$("properties").options.length;
  $("send").disabled = value || !payload;
  $("save").disabled = value || !payload;
};
async function request(action, extra = {}) {
  if (!tabId) throw Error("Find your connections first.");
  const result = await chrome.tabs.sendMessage(tabId, { action, ...extra });
  if (result?.error) throw Error(result.error);
  if (!result?.value) throw Error("No response. Reload the signed-in Powershop tab and retry.");
  return result.value;
}
$("open").onclick = () => chrome.tabs.create({ url: shop });
$("find").onclick = async () => {
  busy(true); payload = null; $("properties").replaceChildren(); status("Finding connections…");
  try {
    const tabs = await chrome.tabs.query({ url: "https://app.powershop.nz/*" });
    if (!tabs.length) throw Error("Open Powershop and sign in first.");
    let last;
    for (const tab of tabs) {
      tabId = tab.id;
      try {
        const properties = await request("properties");
        if (!properties.length) throw Error("No electricity connections found.");
        for (const icp of properties) $("properties").add(new Option(icp, icp));
        status("Select your connection, then retrieve usage."); return;
      } catch (error) { last = error; }
    }
    throw last;
  } catch (error) { status(error.message); }
  finally { busy(false); }
};
$("properties").onchange = () => { payload = null; busy(false); };
$("read").onclick = async () => {
  payload = null; busy(true); status("Downloading readings. Keep this tab open.");
  try {
    payload = await request("readings", { icp: $("properties").value });
    status(payload.readings.length.toLocaleString("en-NZ") + " half-hour readings downloaded.");
  } catch (error) { status(error.message); }
  finally { busy(false); }
};
$("send").onclick = async () => {
  busy(true); status("Opening WattSnipe…");
  try {
    const tab = await chrome.tabs.create({ url: "about:blank" });
    await chrome.tabs.update(tab.id, { url: site });
    let response;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        response = await chrome.tabs.sendMessage(tab.id, { action: "import-usage", payload });
        if (response?.ok) { status("Imported into WattSnipe."); return; }
        if (response?.error && response.error !== "WattSnipe is not ready. Try again.") throw Error(response.error);
      } catch (error) {
        if (response?.error && response.error !== "WattSnipe is not ready. Try again.") throw error;
      }
      await sleep(750);
    }
    throw Error("Could not import usage. Save the CSV or try again.");
  } catch (error) { status(error.message); }
  finally { busy(false); }
};
$("save").onclick = () => {
  const csv = "timestamp,kwh\n" + payload.readings.map(r => r.timestamp + "," + r.kwh).join("\n") + "\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = "wattsnipe-usage.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
