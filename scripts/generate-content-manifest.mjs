import { fileURLToPath } from "node:url";
import { generateContentManifest, scanSources } from "@ya-admin-you-know/content-manifest";
import { portHeavenFields } from "./admin-content.config.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);

if (!args.length) {
  generateContentManifest({ root, fields: await portHeavenFields(root) });
} else if (args.length === 1 && args[0] === "--audit") {
  console.log(JSON.stringify(scanSources({ root }), null, 2));
} else {
  throw new Error("Usage: node scripts/generate-content-manifest.mjs [--audit]");
}
