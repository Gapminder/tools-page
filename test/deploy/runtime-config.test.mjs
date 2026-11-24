import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("../../docker/40-runtime-config.sh", import.meta.url));
const token = role => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ role })).toString("base64url"), "test"].join(".");

function generate(overrides, verify) {
  const dir = mkdtempSync(join(tmpdir(), "vizabi-config-"));
  const target = join(dir, "runtime-config.js");
  try {
    const result = spawnSync("sh", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: token("anon"),
        VIZABI_APP: "tools-page",
        TOOLS_SITE: "gapminder",
        VERKSTAD_URL: "http://localhost:8081/",
        RUNTIME_CONFIG_PATH: target,
        ...overrides
      }
    });
    verify(result, target);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("public runtime settings survive JavaScript-sensitive characters without executing code", () => {
  const site = 'demo"; window.injected = true; //\nsecond line';
  generate({ TOOLS_SITE: site, SUPABASE_SERVICE_ROLE_KEY: "must-not-be-exposed" }, (result, target) => {
    assert.equal(result.status, 0, result.stderr);
    const source = readFileSync(target, "utf8");
    const context = { window: {} };
    runInNewContext(source, context);
    assert.equal(context.window.VIZABI_CONFIG.site, site);
    assert.equal(context.window.injected, undefined);
    assert.equal(context.window.VIZABI_CONFIG.verkstad_url, "http://localhost:8081/");
    assert.equal(context.window.VIZABI_CONFIG.auth_redirect_path, "auth/");
    assert.ok(!source.includes("must-not-be-exposed"));
  });
});

test("Verkstad accepts a publishable key and receives only its own settings", () => {
  generate({ VIZABI_APP: "verkstad", SUPABASE_ANON_KEY: "sb_publishable_test" }, (result, target) => {
    assert.equal(result.status, 0, result.stderr);
    const context = { window: {} };
    runInNewContext(readFileSync(target, "utf8"), context);
    assert.equal(context.window.VIZABI_CONFIG.S_KEY, "sb_publishable_test");
    assert.equal(context.window.VIZABI_CONFIG.site, undefined);
    assert.equal(context.window.VIZABI_CONFIG.verkstad_url, undefined);
  });
});

for (const key of ["sb_secret_do-not-publish", token("service_role"), "invalid-key"]) {
  test("rejects a non-public key before creating a public file: " + (key.startsWith("ey") ? "service_role" : key), () => {
    generate({ SUPABASE_ANON_KEY: key }, (result, target) => {
      assert.notEqual(result.status, 0);
      assert.equal(existsSync(target), false);
    });
  });
}

test("missing connection settings fail at startup", () => {
  generate({ SUPABASE_URL: "" }, (result, target) => {
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(target), false);
  });
});
