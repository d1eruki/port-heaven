import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, extname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { babelParse } from "vue/compiler-sfc";
import { scanSources } from "@d1eruki/content-manifest";
import { imageExtension } from "@d1eruki/content-manifest/scan-sources";

const sectionTitles = {
  hero: "Первый экран",
  about: "Обо мне",
  projects: "Проекты",
  designs: "Макеты",
  creatives: "Креативы",
  reviews: "Отзывы",
  pricing: "Стоимость",
  buttons: "Кнопки",
  privacy: "Конфиденциальность",
  seo: "Поисковая выдача",
};

async function loadSiteData(root) {
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      const asset = new URL(url);
      if (asset.protocol !== "file:" || !imageExtension.test(asset.pathname)) {
        return nextLoad(url, context);
      }
      const path = fileURLToPath(asset);
      if (!existsSync(path)) throw new Error(`Missing image: ${path}`);
      const source = relative(root, path).split(sep).join("/");
      return {
        shortCircuit: true,
        format: "module",
        source: `export default ${JSON.stringify({ src: source })};`,
      };
    },
  });
  try {
    return await Promise.all([
      import("../src/js/data/projects.js"),
      import("../src/js/data/reviews.js"),
    ]);
  } finally {
    hooks.deregister();
  }
}

function readCreativeAliases(source) {
  const { program } = babelParse(source, { sourceType: "module" });
  const alias = program.body
    .filter((node) => node.type === "VariableDeclaration")
    .flatMap((node) => node.declarations)
    .find((node) => node.id.type === "Identifier" && node.id.name === "creativeIdByFilename");
  if (alias?.init?.type !== "ObjectExpression") {
    throw new Error("Expected a static creativeIdByFilename object");
  }
  return new Map(
    alias.init.properties.map((property) => {
      if (
        property.type !== "ObjectProperty" ||
        property.computed ||
        !["Identifier", "StringLiteral"].includes(property.key.type) ||
        property.value.type !== "StringLiteral"
      ) {
        throw new Error("Expected a literal creative filename and ID");
      }
      return [property.key.name ?? property.key.value, property.value.value];
    }),
  );
}

export async function portHeavenFields(root) {
  const fields = [];
  const locale = JSON.parse(
    readFileSync(new URL("../src/locales/ru.json", import.meta.url), "utf8"),
  );

  function add(key, block, type, sourceValue, imageKey) {
    const field = { key, type, sourceValue, imageKey };
    if (block === "header" || block === "footer") {
      fields.push({
        ...field,
        landmark: block,
        section: block === "header" ? "Шапка" : "Подвал",
        group: "",
      });
      return;
    }
    if (!Object.hasOwn(sectionTitles, block)) throw new Error(`Unknown block for ${key}`);
    fields.push({ ...field, pagePath: "/", section: "Главная", group: sectionTitles[block] });
  }

  function blockFor([key, part]) {
    switch (key) {
      case "brand":
        return part === "logo" ? "footer" : "hero";
      case "heroClicker":
        return "hero";
      case "menu":
        return part;
      case "navigation":
      case "notices":
      case "lang-toggle":
      case "theme-toggle":
      case "effects-toggle":
      case "dev-mode-toggle":
        return "header";
      case "contacts":
        return "footer";
      case "buttons":
        if (part === "toTop") return "header";
        return part === "open" ? "buttons" : "creatives";
      default:
        return key;
    }
  }

  function collect(value, path) {
    if (typeof value === "string") {
      add(`ru.${path.join(".")}`, blockFor(path), "text", value);
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) collect(child, [...path, key]);
    }
  }
  collect(locale, []);

  const [{ projects }, { createReviews }] = await loadSiteData(root);

  for (const { titleKey, cover } of projects) {
    if (!cover) continue;
    const [, id] = titleKey.split(".");
    add(`image.project.${id}.cover`, "projects", "image", cover.src);
  }

  for (const { src, alt } of createReviews().sort((first, second) =>
    first.src.localeCompare(second.src, "en"),
  )) {
    const id = basename(src, extname(src));
    const imageKey = `image.review.${id}`;
    add(imageKey, "reviews", "image", src);
    add(`text.review.${id}.alt`, "reviews", "text", alt, imageKey);
  }

  const creativeAssetSource = "src/js/data/creative-assets.js";
  const creativeSource = readFileSync(
    new URL("../" + creativeAssetSource, import.meta.url),
    "utf8",
  );
  const creativeAliases = readCreativeAliases(creativeSource);
  const { candidates } = scanSources({ root, sources: [creativeAssetSource] });
  const paths = candidates
    .filter(
      ({ type, sourceValue }) =>
        type === "image" && /^src\/assets\/creatives\/priority-[123]\/[^/]+$/.test(sourceValue),
    )
    .map(({ sourceValue }) => sourceValue)
    .sort();
  for (const path of paths) {
    const filename = basename(path, extname(path));
    const id = creativeAliases.get(filename) ?? filename;
    add(`image.creative.${id}`, "creatives", "image", path);
  }
  const order = Object.values(sectionTitles);
  const rank = (field) => (field.landmark ? order.length : order.indexOf(field.group));
  return fields.sort((a, b) => rank(a) - rank(b));
}
