import assert from "node:assert/strict";
import test from "node:test";
import * as api from "../../.github/scripts/publish-image.mjs";

const app = "tools-page";
  test(app + ": version tags must match the committed package version", () => {
    assert.equal(api.releaseVersion("4.0.1", "v4.0.1"), "4.0.1");
    assert.equal(api.releaseVersion("4.0.1-rc.1"), "4.0.1-rc.1");
    assert.throws(() => api.releaseVersion("4.0.1", "v4.0.0"));
    for (const version of ["latest", "../bad", "4.0.1+local", undefined]) {
      assert.throws(() => api.releaseVersion(version));
    }
  });
  test(app + ": only an authenticated manifest 404 permits a new release", async () => {
    for (const status of [200, 404, 401, 403, 429, 500]) {
      const calls = [];
      const options = {
        user: "fixture-user", token: "fixture-only",
        request: async (url, init) => {
          calls.push({ url, init });
          return calls.length === 1
            ? new Response(JSON.stringify({ token: "fixture-bearer" }), { status: 200 })
            : new Response(null, { status });
        },
      };
      if (status === 200 || status === 404) {
        assert.equal(await api.releaseExists("gapminder/example", "1.0.0", options), status === 200);
      } else {
        await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", options), /lookup failed/);
      }
      assert.equal(calls[1].init.method, "HEAD");
      assert.equal(calls[1].init.headers.Authorization, "Bearer fixture-bearer");
      assert.equal(calls[1].url, "https://ghcr.io/v2/gapminder/example/manifests/1.0.0");
    }
  });
  test(app + ": missing credentials and registry authentication failures stop lookup", async () => {
    let calls = 0;
    await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", {}), /required/);
    await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", {
      user: "fixture-user", token: "fixture-only",
      request: async () => { calls++; return new Response(null, { status: 403 }); },
    }), /authentication failed/);
    assert.equal(calls, 1);
  });

import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";

test("publisher never moves latest on an existing release or a failed build/check", () => {
  const dir = mkdtempSync(join(tmpdir(), "vizabi-ghcr-"));
  try {
    const app = join(dir, "app");
    mkdirSync(join(app, ".github/scripts"), { recursive: true });
    const script = join(app, ".github/scripts/publish-image.mjs");
    copyFileSync(fileURLToPath(new URL("../../.github/scripts/publish-image.mjs", import.meta.url)), script);
    writeFileSync(join(app, "package.json"), '{"version":"1.0.0"}');
    const git = (...args) => execFileSync("git", ["-C", app, ...args], { stdio: "pipe" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "fixture");
    const preload = join(dir, "fetch.mjs");
    writeFileSync(preload, `
      globalThis.fetch = async (url, init) => {
        if (init.method === 'HEAD') return new Response(null, {status: process.env.SCENARIO === 'exists' ? 200 : 404});
        return process.env.SCENARIO === 'auth' ? new Response(null, {status:403})
          : new Response(JSON.stringify({token:'fixture-bearer'}));
      };
    `);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "docker"), `#!/usr/bin/env node
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(args)+'\\n');
      if (args[0] === 'run' && process.env.SCENARIO === 'checkfail') process.exit(1);
      if (args[0] === 'buildx' && args[1] === 'build' && process.env.SCENARIO === 'buildfail') process.exit(1);
      if (args.includes('--format')) console.log(JSON.stringify({digest:'sha256:'+'a'.repeat(64)}));
    `, { mode: 0o755 });
    const log = join(dir, "calls");
    for (const scenario of ["exists", "auth", "buildfail", "checkfail", "new"]) {
      writeFileSync(log, "");
      const result = spawnSync(process.execPath, ["--import", preload, script, "tools-page"], {
        encoding: "utf8",
        env: { ...process.env, PATH: bin + ":" + process.env.PATH, GHCR_USER: "fixture",
          GHCR_TOKEN: "fixture-secret", GHCR_NAMESPACE: "gapminder", RELEASE_TAG: "",
          GITHUB_STEP_SUMMARY: "", SCENARIO: scenario, CALL_LOG: log },
      });
      const commands = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
      assert.equal(result.status, ["new", "exists"].includes(scenario) ? 0 : 1, result.stderr);
      if (["exists", "auth"].includes(scenario)) assert.equal(commands.length, 0);
      const promotions = commands.filter(args => args[1] === "imagetools" && args[2] === "create");
      assert.equal(promotions.length, scenario === "new" ? 1 : 0);
      if (scenario === "new") {
        const push = commands.findIndex(args => args.includes("--push"));
        const promote = commands.findIndex(args => args[2] === "create");
        assert(push >= 0 && promote > push);
        assert.equal(promotions[0].at(-1), "ghcr.io/gapminder/tools-page@sha256:" + "a".repeat(64));
      } else {
        assert(!commands.some(args => args.includes("--push")));
      }
      assert(!readFileSync(log, "utf8").includes("fixture-secret"));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
