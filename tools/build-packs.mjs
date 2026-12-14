// Compiles packs-src/<name> (JSON) into packs/<name> (LevelDB) for every pack in module.json.
// Run with Foundry stopped: an open world locks the LevelDB files.
import { compilePack } from "@foundryvtt/foundryvtt-cli";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "module.json"), "utf8"));

for (const pack of manifest.packs ?? []) {
  const src = join(root, "packs-src", pack.name);
  const dest = join(root, pack.path);
  if (!existsSync(src)) throw new Error(`Missing pack source: packs-src/${pack.name}`);
  rmSync(dest, { recursive: true, force: true });
  await compilePack(src, dest, { log: false });
  console.log(`Compiled ${pack.name} -> ${pack.path}`);
}
