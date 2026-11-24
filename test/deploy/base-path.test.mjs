import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { getPageSlug, resolvePublicUrl } from "../../src/app/core/utilsForAssetPaths.js";

const script = fileURLToPath(new URL("../../docker/45-base-path.sh", import.meta.url));

test("one built HTML file can be configured repeatedly for root, subfolder and relative bases", () => {
  const dir = mkdtempSync(join(tmpdir(), "vizabi-base-"));
  try {
    const template = join(dir, "template.html");
    const output = join(dir, "index.html");
    const nginx = join(dir, "rewrite.conf");
    writeFileSync(template, '<html><head><base href="/"></head></html>');
    for (const base of ["/", "/tools/", "./", "/client.v2/charts/", "/"]) {
      const result = spawnSync("sh", [script], { encoding: "utf8", env: {
        ...process.env, VIZABI_APP: "tools-page", TOOLS_BASE: base,
        INDEX_TEMPLATE_PATH: template, INDEX_OUTPUT_PATH: output, NGINX_BASE_CONFIG_PATH: nginx
      } });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(readFileSync(output, "utf8").includes('<base href="' + base + '">'));
      const rewrite = readFileSync(nginx, "utf8");
      assert.equal(rewrite.includes("rewrite"), base !== "/" && base !== "./");
      if (base === "/client.v2/charts/") assert.ok(rewrite.includes("client\\.v2"));
    }
    for (const base of ["/tools", "//example.com/", "/../", '/bad"/']) {
      const result = spawnSync("sh", [script], { encoding: "utf8", env: {
        ...process.env, VIZABI_APP: "tools-page", TOOLS_BASE: base,
        INDEX_TEMPLATE_PATH: template, INDEX_OUTPUT_PATH: output, NGINX_BASE_CONFIG_PATH: nginx
      } });
      assert.notEqual(result.status, 0, "Invalid base accepted: " + base);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("slugs are the first folder after the installation base and assets stay at that base", () => {
  const oldDocument = globalThis.document;
  const oldLocation = globalThis.location;
  try {
    for (const [base, pathname, slug] of [
      ["/", "/", null],
      ["/", "/healthatlas/", "healthatlas"],
      ["/tools/", "/tools/", null],
      ["/tools/", "/tools/index.html", null],
      ["/tools/", "/tools/healthatlas/", "healthatlas"],
      ["/tools/", "/tools/healthatlas/extra/", "healthatlas"],
      ["/tools/", "/tools/ols/", "ols"],
      ["./", "/client/", null]
    ]) {
      const page = new URL(pathname, "https://example.com");
      const resolvedBase = new URL(base, page).href;
      globalThis.document = { querySelector: () => ({ href: resolvedBase }), baseURI: resolvedBase };
      globalThis.location = { pathname };
      assert.equal(getPageSlug(), slug, base + " at " + pathname);
      assert.equal(resolvePublicUrl("config/client/fallback.json"), new URL("config/client/fallback.json", resolvedBase).href);
    }
  } finally {
    globalThis.document = oldDocument;
    globalThis.location = oldLocation;
  }
});
