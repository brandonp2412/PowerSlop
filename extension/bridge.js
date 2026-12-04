const site = "https://brandonp2412.github.io";
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL("connect.html") ||
      location.origin !== site || !["/PowerSlop/", "/PowerSlop/index.html"].includes(location.pathname) ||
      message?.action !== "import-usage") return;
  const id = crypto.randomUUID();
  const onMessage = event => {
    if (event.source !== window || event.origin !== site ||
        event.data?.type !== "powerslop:import-result" || event.data.id !== id) return;
    clearTimeout(timer);
    window.removeEventListener("message", onMessage);
    respond({ ok: event.data.ok === true, error: event.data.error });
  };
  window.addEventListener("message", onMessage);
  const timer = setTimeout(() => {
    window.removeEventListener("message", onMessage);
    respond({ ok: false, error: "PowerSlop is not ready. Try again." });
  }, 3000);
  window.postMessage({ type: "powerslop:import-usage", id, payload: message.payload }, site);
  return true;
});
