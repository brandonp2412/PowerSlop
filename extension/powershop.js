const allowed = new Set(["properties", "readings"]);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL("connect.html") ||
      !allowed.has(message?.action)) return;
  (async () => {
    const { endpoint, PowershopProvider } = await import(chrome.runtime.getURL("powershop.mjs"));
    const { listProperties, readYear } = await import(chrome.runtime.getURL("meter-import.mjs"));
    const provider = new PowershopProvider(async (query, variables) => {
      const key = Object.keys(localStorage).find(k => k.startsWith("firebase:authUser:"));
      const user = key && JSON.parse(localStorage.getItem(key));
      const token = user?.stsTokenManager?.accessToken;
      if (!token || user.stsTokenManager.expirationTime <= Date.now())
        throw Error("Sign in to Powershop, then retry.");
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify({ query, variables }),
      });
      if (!response.ok) throw Error("Powershop request failed (" + response.status + ").");
      const result = await response.json();
      if (result.errors?.length) throw Error("Powershop rejected the read-only query.");
      return result.data;
    });
    if (message.action === "properties") return listProperties(provider);
    return readYear(provider, message.icp, { pause: () => new Promise(r => setTimeout(r, 250)) });
  })().then(value => respond({ value }), error => respond({ error: error.message }));
  return true;
});
