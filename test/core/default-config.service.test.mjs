import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Replace only the browser auth/database boundary; exercise the real save service.
const authURL = "data:text/javascript," + encodeURIComponent(`
  export let supabaseClient;
  export function setClient(client) { supabaseClient = client; }
`);
const auth = await import(authURL);
const serviceURL = new URL("../../src/app/core/default-config.service.js", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === serviceURL && specifier === "../auth/supabase.service") {
      return { url: authURL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});
let PreferentialConfigService;
try {
  ({ default: PreferentialConfigService } = await import(serviceURL));
} finally {
  hooks.deregister();
}

const essential = { model: { markers: { bubble: { data: { source: "test" } } } }, ui: {} };
const preferential = {
  model: { markers: { bubble: {
    data: { source: "test" },
    encoding: {
      x: { data: { concept: "income" } },
      y: { data: { concept: "life_expectancy" } },
      size: { data: { concept: "population" } }
    }
  } } },
  ui: { chart: { trails: true, opacity: 0.8 } }
};

async function setup({ existing = preferential, failSave = false } = {}) {
  const saved = [];
  let reloads = 0;
  let urlState = { model: {}, ui: {} };
  const defaultConfigs = {
    essential: new Map([["bubbles", structuredClone(essential)]]),
    preferential: new Map(existing ? [["bubbles", structuredClone(existing)]] : [])
  };
  auth.setClient({
    rpc: async () => ({ data: true }),
    from: () => ({ upsert: row => {
      saved.push(structuredClone(row));
      return { or: async () => ({ error: failSave ? "Save failed" : null }) };
    } })
  });
  const service = await PreferentialConfigService({
    state: {
      getTool: () => "bubbles",
      getURLI: () => urlState,
      setTool: () => { reloads++; urlState = { model: {}, ui: {} }; }
    },
    pageId: "page", site: "site", defaultConfigs
  });
  return { service, saved, defaultConfigs, getReloads: () => reloads, setURL: value => { urlState = value; } };
}

test("saving without edits preserves every preferential setting", async () => {
  const { service, saved, defaultConfigs, getReloads } = await setup();
  await service.setPreferentialConfig();
  assert.deepEqual(saved[0].config, preferential);
  assert.deepEqual(defaultConfigs.preferential.get("bubbles"), preferential);
  assert.equal(getReloads(), 1);
});

test("changing only X preserves Y, size and UI without mutating the old base", async () => {
  const { service, saved, defaultConfigs, setURL } = await setup();
  const oldBase = defaultConfigs.preferential.get("bubbles");
  setURL({ model: { markers: { bubble: { encoding: { x: { data: { concept: "new_income" } } } } } }, ui: {} });
  await service.setPreferentialConfig();
  const expected = structuredClone(preferential);
  expected.model.markers.bubble.encoding.x.data.concept = "new_income";
  assert.deepEqual(saved[0].config, expected);
  assert.deepEqual(oldBase, preferential);
  assert.deepEqual(defaultConfigs.essential.get("bubbles"), essential);
});

test("successive partial saves accumulate model and UI choices", async () => {
  const { service, saved, setURL } = await setup();
  setURL({ model: { markers: { bubble: { encoding: { x: { data: { concept: "new_income" } } } } } }, ui: {} });
  await service.setPreferentialConfig();
  setURL({ model: {}, ui: { chart: { opacity: 0.5 } } });
  await service.setPreferentialConfig();
  await service.setPreferentialConfig();
  const expected = structuredClone(preferential);
  expected.model.markers.bubble.encoding.x.data.concept = "new_income";
  expected.ui.chart.opacity = 0.5;
  assert.deepEqual(saved[1].config, expected);
  assert.deepEqual(saved[2].config, expected);
});

test("first save falls back to essential config", async () => {
  const { service, saved, setURL } = await setup({ existing: null });
  setURL({ model: {}, ui: { chart: { trails: true } } });
  await service.setPreferentialConfig();
  assert.deepEqual(saved[0].config, { model: essential.model, ui: { chart: { trails: true } } });
});

test("reset still discards preferential choices and restores essential config", async () => {
  const { service, saved, defaultConfigs } = await setup();
  await service.restorePreferentialConfig();
  assert.deepEqual(saved[0].config, essential);
  assert.deepEqual(defaultConfigs.preferential.get("bubbles"), essential);
});

test("a failed save preserves the old preferential base and does not reload", async () => {
  const { service, defaultConfigs, getReloads, setURL } = await setup({ failSave: true });
  setURL({ model: {}, ui: { chart: { trails: false } } });
  await service.setPreferentialConfig();
  assert.deepEqual(defaultConfigs.preferential.get("bubbles"), preferential);
  assert.equal(getReloads(), 0);
});
