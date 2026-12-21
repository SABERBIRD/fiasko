// How Cloudflare serves the site (docs/architecture.md, «Static files outside
// the daily limit»). Shared by the deploy script and the local copy (dev.js),
// so tests see the same routing as production.
// Files in dist/site are served by Cloudflare itself, free and not counted in
// the Worker's daily requests. These paths always go to the Worker instead.
export const workerFirst = ["/join", "/play", "/api/*"];
export const assetConfig = {
  html_handling: "auto-trailing-slash",
  not_found_handling: "none",
};
