import assert from "node:assert/strict";

async function read(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  return response;
}

for (const [base, expectedBase] of [
  ["http://localhost:18080/tools/", "/tools/"],
  ["http://localhost:18083/mounted/", "./"]
]) {
  const html = await (await read(base)).text();
  assert.ok(html.includes('<base href="' + expectedBase + '">'));
  const configResponse = await read(new URL("runtime-config.js", base));
  assert.equal(configResponse.headers.get("cache-control"), "no-store");
  await read(new URL("toolspage.js", base));
  await read(new URL("vendor/supabase.js", base));
  const callbackUrl = new URL("auth/", base);
  const callback = await (await read(callbackUrl)).text();
  for (const match of callback.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    await read(new URL(match[1], callbackUrl));
  }
  assert.equal((await fetch(new URL("missing-asset.js", base))).status, 404);
  console.log("Hosting, runtime config, assets, and callback paths passed at " + base);
}
const variant = await (await read("http://localhost:18080/tools/variant/")).text();
assert.ok(variant.includes('<base href="/tools/">'));
const snapshot = await (await read("http://localhost:18080/tools/installation-config/gapminder--variant/fallback.json")).json();
assert.equal(snapshot.site, "gapminder");
assert.equal(snapshot.slug, "variant");
assert.equal(snapshot.page.theme_meta.title, "Local fallback variant");
console.log("Distinct snapshot is available for the variant under /tools/");
