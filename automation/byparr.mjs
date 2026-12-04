// Public, text-only fallback. Never pass ICPs, login details or cookies.
const endpoint = "http://127.0.0.1:8191/v1";

const staticSources = new Set([
  "deep",
  "plus",
  "paua",
  "simply",
  "switch",
  "poweredge-export",
  "poweredge-fees",
  "lodestone",
  "hanergy-bundle",
  "powerhub",
  "aotea",
]);

export function canUseByparr(source) {
  return (
    !source.snapshot_only &&
    (staticSources.has(source.id) || source.scope === "public-terms")
  );
}

export async function publicHtml(source, fetcher = fetch) {
  if (!canUseByparr(source)) {
    throw Error("Unsupported public fallback");
  }
  const url = new URL(source.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw Error("Non-public fallback URL");
  }
  const response = await fetcher(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cmd: "request.get",
      url: url.href,
      maxTimeout: 30000,
    }),
    signal: AbortSignal.timeout(38000),
    redirect: "error",
  });
  if (!response.ok) {
    throw Error("Fallback unavailable");
  }
  const data = await response.json();
  const solution = data.solution;
  if (
    data.status !== "ok" ||
    !solution ||
    solution.status !== 200 ||
    typeof solution.response !== "string" ||
    solution.response.length > 4000000
  ) {
    throw Error("Invalid fallback response");
  }
  const finalURL = new URL(solution.url);
  if (
    finalURL.protocol !== "https:" ||
    finalURL.hostname.replace(/^www\./, "") !==
      url.hostname.replace(/^www\./, "") ||
    finalURL.username ||
    finalURL.password
  ) {
    throw Error("Unexpected fallback destination");
  }
  return solution.response;
}
