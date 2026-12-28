import { readFileSync } from "node:fs";
import path from "node:path";

// Let Vite process the selected files as regular static imports, including responsive variants.
export function adminContentPlugin({ root }) {
  const file = path.join(root, "src/content/media.json");
  const moduleId = "virtual:admin-media";
  return {
    name: "port-heaven-admin-media",
    transformIndexHtml(html) {
      const { seo } = JSON.parse(readFileSync(path.join(root, "src/locales/ru.json"), "utf8"));
      return html.replace("{{seo.siteName}}", () =>
        seo.siteName
          .replaceAll("&", "&amp;")
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;"),
      );
    },
    resolveId(id) {
      return id === moduleId ? "\0" + moduleId : null;
    },
    load(id) {
      if (id !== "\0" + moduleId) return null;
      this.addWatchFile(file);
      const { assets } = JSON.parse(readFileSync(file, "utf8"));
      const imports = [];
      const fields = [];
      for (const [key, source] of Object.entries(assets)) {
        if (!/^src\/assets\/(?:[\w -]+\/)*[\w .-]+\.(?:avif|jpe?g|png|webp)$/i.test(source)) {
          this.error("Invalid image path for " + key);
        }
        const name = "image" + fields.length;
        const query = key.startsWith("image.project.") ? "?url" : "?responsive";
        imports.push("import " + name + " from " + JSON.stringify("/" + source + query) + ";");
        fields.push(JSON.stringify(key) + ": " + name);
      }
      return imports.join("\n") + "\nexport default {" + fields.join(",") + "};";
    },
  };
}
