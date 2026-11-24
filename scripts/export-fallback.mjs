import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync } from "node:fs";
import { resolve, join } from "node:path";
import { parseArgs, parseEnv } from "node:util";

const { values } = parseArgs({ options: {
  site: { type: "string" }, slugs: { type: "string", default: "__home__" },
  locales: { type: "string" }, output: { type: "string" }
} });
const envFile = new URL("../.env", import.meta.url);
const settings = { ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {}), ...process.env };
const site = values.site || settings.TOOLS_SITE;
const slugs = values.slugs.split(",").map(slug => slug.trim()).filter(Boolean);
if (!site || !/^[A-Za-z0-9_-]+$/.test(site) || !slugs.length || slugs.some(slug => !/^[A-Za-z0-9_-]+$/.test(slug))) {
  throw new Error("Supply a site and comma-separated slugs containing only letters, numbers, underscores, and hyphens.");
}
const key = settings.SUPABASE_ANON_KEY || "";
let publicKey = key.startsWith("sb_publishable_");
try {
  publicKey ||= JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "anon";
} catch { /* Non-JWT keys are checked above. */ }
if (!publicKey) throw new Error("Fallback export requires a public anon/publishable key, never a service-role key.");
if (!settings.SUPABASE_URL) throw new Error("SUPABASE_URL is required.");
const endpoint = settings.SUPABASE_URL.replace(/\/*$/, "/");
if (!values.output) throw new Error("--output is required; select a directory for public configuration snapshots.");
const output = resolve(values.output);

async function rpc(name, args, { single = false, optional = false } = {}) {
  const response = await fetch(new URL("rest/v1/rpc/" + name, endpoint), {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Accept: single ? "application/vnd.pgrst.object+json" : "application/json"
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20000)
  });
  if (optional && response.status === 406) return null;
  if (!response.ok) throw new Error(name + " returned HTTP " + response.status);
  return response.json();
}

const pageFields = ["id", "toolset", "datasources", "related", "menu_items", "footer_links", "footer_logos",
  "theme_components", "theme_meta", "theme_layout", "theme_fonts", "theme_style", "theme_variables",
  "locales", "concept_mapping", "entityset_mapping"];

for (const slug of slugs) {
  const source = await rpc("get_known_page", { _site: site, _slug: slug }, { single: true });
  if (!source?.id || !source.toolset?.length) throw new Error("No configured page for " + site + "/" + slug);
  const page = Object.fromEntries(pageFields.filter(field => source[field] !== undefined).map(field => [field, source[field]]));
  const configs = (await rpc("get_known_deepconfigs", { _page_id: page.id }))
    .filter(config => ["essential", "preferential"].includes(config.type))
    .map(({ tool_id, config, type }) => ({ tool_id, config, type }));
  const locales = values.locales ? values.locales.split(",").map(locale => locale.trim()).filter(Boolean) : (page.locales?.length ? page.locales : ["en"]);
  if (!locales.length) throw new Error("At least one fallback locale is required.");
  page.locales = locales;
  const translations = { page: {}, vizabi: {} };
  for (const locale of locales) {
    for (const scope of ["page", "vizabi"]) {
      const translation = await rpc("get_known_translation", { _page_id: page.id, _scope: scope, _locale: locale }, { single: true, optional: true });
      if (translation?.spec) translations[scope][locale] = translation.spec;
    }
  }
  const snapshot = { formatVersion: 1, site, slug, exportedAt: new Date().toISOString(), page, configs, translations };
  const folder = join(output, site + (slug === "__home__" ? "" : "--" + slug));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "fallback.json");
  writeFileSync(file + ".tmp", JSON.stringify(snapshot, null, 2) + "\n");
  renameSync(file + ".tmp", file);
  console.log("Exported public configuration for " + site + "/" + slug + " to " + file);
}
