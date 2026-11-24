import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { runInNewContext } from "node:vm";

const envPath = new URL("../.env", import.meta.url);
const settings = { ...(existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {}), ...process.env };
const toolsBase = settings.TOOLS_BASE && settings.TOOLS_BASE !== "./" ? settings.TOOLS_BASE : "/";
const bases = {
  "tools-page": settings.TOOLS_PAGE_URL || "http://localhost:" + (settings.TOOLS_PAGE_PORT || "8080") + toolsBase,
  verkstad: settings.VERKSTAD_CHECK_URL || "http://localhost:" + (settings.VERKSTAD_PORT || "8081") + "/"
};
const configs = {};
const assetBases = {};

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  assert.ok(response.ok, url + " returned HTTP " + response.status);
  return response;
}

for (const [app, base] of Object.entries(bases)) {
  await request(new URL("healthz", base));
  const index = await (await request(base)).text();
  const configIndex = index.indexOf('src="./runtime-config.js"');
  assert.ok(configIndex >= 0 && configIndex < index.indexOf('type="module"'), app + " must configure before starting");
  const baseHref = index.match(/<base href="([^"]+)"/);
  const assetBase = new URL(baseHref?.[1] || "./", base);
  assetBases[app] = assetBase;

  const response = await request(new URL("runtime-config.js", assetBase));
  assert.equal(response.headers.get("cache-control"), "no-store");
  const context = { window: {} };
  runInNewContext(await response.text(), context);
  configs[app] = context.window.VIZABI_CONFIG;
  assert.ok(configs[app].S_URL);
  assert.ok(configs[app].S_KEY);

  const metadata = await (await request(new URL("version.json", assetBase))).json();
  assert.ok(metadata.version && metadata.dependencies["@supabase/supabase-js"]);
  assert.equal(metadata.application, app === "verkstad" ? "vizabi-verkstad" : "tools-page");

  const callbackUrl = new URL(configs[app].auth_redirect_path, assetBase);
  const callback = await (await request(callbackUrl)).text();
  assert.ok(callback.includes('id="status"'));
  for (const match of callback.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    await request(new URL(match[1], callbackUrl));
  }
  const missing = await fetch(new URL("missing-asset.js", assetBase));
  assert.equal(missing.status, 404, "Missing assets must not return the SPA HTML");
  console.log(app + " " + metadata.version + ": health, runtime config, metadata, auth assets, and asset 404 passed");
}

assert.equal(configs["tools-page"].site, settings.TOOLS_SITE || "gapminder");
assert.equal(configs["tools-page"].S_URL, configs.verkstad.S_URL);
assert.equal(configs["tools-page"].S_KEY, configs.verkstad.S_KEY);
if (settings.TOOLS_BASE !== "./") {
  await request(new URL("deployment-slug-check/", assetBases["tools-page"]));
  console.log("CMS slug routing passed");
}

if (process.argv.includes("--fallback")) {
  const config = configs["tools-page"];
  const path = (config.fallback_path || "config/").replace(/\/*$/, "/") + config.site + "/fallback.json";
  const snapshot = await (await request(new URL(path, assetBases["tools-page"]))).json();
  assert.equal(snapshot.formatVersion, 1);
  assert.equal(snapshot.site, config.site);
  assert.equal(snapshot.slug, "__home__");
  assert.ok(snapshot.page.toolset?.length && Array.isArray(snapshot.configs));
  console.log("Installation fallback snapshot passed for " + config.site);
}

if (process.argv.includes("--external")) {
  const config = configs["tools-page"];
  const page = await (await request(new URL("rest/v1/rpc/get_known_page", config.S_URL), {
    method: "POST",
    headers: {
      apikey: config.S_KEY,
      Authorization: "Bearer " + config.S_KEY,
      "Content-Type": "application/json",
      Accept: "application/vnd.pgrst.object+json"
    },
    body: JSON.stringify({ _site: config.site, _slug: "__home__" })
  })).json();
  assert.ok(page.id && page.toolset?.length, "The selected CMS page must exist and contain tools");
  console.log("External Supabase: CMS page for " + config.site + " loaded");

  const servers = new Set((page.datasources || [])
    .filter(source => source.reader === "ddfbw")
    .map(source => source.reader_properties?.url)
    .filter(Boolean));
  assert.ok(servers.size, "The selected CMS page must configure a Waffle server");
  for (const server of servers) {
    const status = await (await request(new URL("status", server.replace(/\/*$/, "/")))).json();
    assert.ok(status && typeof status === "object");
    console.log("External Waffle: " + new URL(server).host + " status responded");
  }
}
