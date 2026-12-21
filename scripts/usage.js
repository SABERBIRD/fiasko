// The shared free limit (docs/architecture.md, «The shared free limit»):
// reads how many Worker requests the whole Cloudflare account used today and
// writes that one number into D1, where the site shows it as a bar on the
// home page and warns teachers before they open a class. Runs every 15
// minutes from GitHub Actions (.github/workflows/usage.yml), so reading it
// costs nothing from the limit itself. No names, no devices: one number.
const { CLOUDFLARE_ACCOUNT_ID: account } = process.env;
// A token that may read analytics; the deploy token is tried when no
// separate one is set.
const token =
  process.env.CLOUDFLARE_ANALYTICS_TOKEN || process.env.CLOUDFLARE_API_TOKEN;
const database = "fiasko-production";
if (!account || !token) throw Error("Missing Cloudflare secrets");
const auth = { Authorization: "Bearer " + token };
async function api(path, body) {
  const res = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" + account + path,
    {
      method: body ? "POST" : "GET",
      headers: body ? { ...auth, "Content-Type": "application/json" } : auth,
      body: body && JSON.stringify(body),
      redirect: "error",
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success)
    throw Error(path + " failed (HTTP " + res.status + ")");
  return data.result;
}
const now = new Date();
const day = now.toISOString().slice(0, 10);
const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  redirect: "error",
  body: JSON.stringify({
    query:
      "query($a:string!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:10000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}}}}}",
    variables: {
      a: account,
      from: day + "T00:00:00Z",
      to: now.toISOString(),
    },
  }),
});
const data = await res.json().catch(() => ({}));
const rows = data?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
if (!res.ok || data.errors?.length || !Array.isArray(rows)) {
  // Most likely the token may not read analytics. The site then says that
  // the numbers are still being collected and never stops a class.
  console.log(
    "::warning::Cloudflare analytics not readable: add Account Analytics Read to the token (" +
      (data.errors?.[0]?.message ?? "HTTP " + res.status) +
      ")",
  );
  process.exit(0);
}
const requests = rows.reduce((n, r) => n + (r.sum?.requests ?? 0), 0);
const db = (await api("/d1/database?name=" + database)).find(
  (d) => d.name === database,
);
if (!db) throw Error("Production database missing");
await api("/d1/database/" + db.uuid + "/query", {
  sql: "INSERT INTO usage(id,day,requests,read_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET day=excluded.day,requests=excluded.requests,read_at=excluded.read_at",
  params: [day, requests, now.getTime()],
});
// Use and error counts are kept for 90 days (docs/architecture.md, «Use,
// errors and feedback»); feedback stays until the owner deletes it.
const oldest = new Date(now.getTime() - 90 * 86400000)
  .toISOString()
  .slice(0, 10);
for (const table of ["stats", "errors"])
  await api("/d1/database/" + db.uuid + "/query", {
    sql: "DELETE FROM " + table + " WHERE day<?",
    params: [oldest],
  });
console.log("Worker requests today:", requests);
