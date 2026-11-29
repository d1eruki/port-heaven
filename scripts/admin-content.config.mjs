import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, extname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { babelParse } from "vue/compiler-sfc";
import { scanSources } from "@ya-admin-you-know/content-manifest";
import { humanize, imageExtension } from "@ya-admin-you-know/content-manifest/scan-sources";

const sectionTitles = {
  hero: "Первый экран",
  about: "Обо мне",
  projects: "Проекты",
  designs: "Макеты",
  creatives: "Креативы",
  pricing: "Стоимость",
  reviews: "Отзывы",
  footer: "Подвал",
  shared: "Общие элементы",
};

const labels = {
  action: "Действие",
  alt: "Описание изображения",
  description: "Описание",
  hero: "Имя на первом экране",
  intro: "Вступление",
  logo: "Название в логотипе",
  price: "Цена",
  title: "Заголовок",
  text: "Текст",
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

  function add(key, section, group, label, type, sourceValue) {
    fields.push({ key, section: sectionTitles[section], group, label, type, sourceValue });
  }

  function collect(value, path, section, group) {
    if (typeof value === "string") {
      add(
        `ru.${path.join(".")}`,
        section,
        group,
        path
          .map((part) => labels[part] ?? humanize(part))
          .slice(-2)
          .join(" / "),
        "text",
        value,
      );
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value))
        collect(child, [...path, key], section, group);
    }
  }

  for (const [key, value] of Object.entries(locale)) {
    switch (key) {
      case "brand":
      case "heroClicker":
        collect(value, [key], "hero", "Тексты");
        break;
      case "menu":
        for (const [section, copy] of Object.entries(value)) {
          collect(
            copy,
            [key, section],
            sectionTitles[section] ? section : "shared",
            "Тексты раздела",
          );
        }
        break;
      case "projects":
      case "designs":
        for (const [id, entry] of Object.entries(value)) {
          collect(
            entry,
            [key, id],
            key,
            entry.title || (id === "buttons" ? "Кнопки карточек" : humanize(id)),
          );
        }
        break;
      case "pricing":
        for (const [id, entry] of Object.entries(value.plans)) {
          collect(entry, [key, "plans", id], key, entry.title || humanize(id));
        }
        for (const [id, entry] of Object.entries(value)) {
          if (id !== "plans") collect(entry, [key, id], key, "Общие тексты");
        }
        break;
      case "contacts":
        collect(value, [key], "footer", "Контакты");
        break;
      default:
        collect(
          value,
          [key],
          "shared",
          {
            buttons: "Кнопки",
            navigation: "Навигация",
            notices: "Уведомления",
            privacy: "Конфиденциальность",
            seo: "Поисковая выдача",
          }[key] ?? "Настройки отображения",
        );
    }
  }

  const [{ projects }, { createReviews }] = await loadSiteData(root);

  for (const { titleKey, cover } of projects) {
    if (!cover) continue;
    const [, id] = titleKey.split(".");
    add(
      `image.project.${id}.cover`,
      "projects",
      locale.projects[id].title,
      "Обложка",
      "image",
      cover.src,
    );
  }

  for (const { src, alt } of createReviews().sort((first, second) =>
    first.src.localeCompare(second.src, "en"),
  )) {
    const id = basename(src, extname(src));
    const group = alt.split(":")[0];
    add(`image.review.${id}`, "reviews", group, "Скриншот отзыва", "image", src);
    add(`text.review.${id}.alt`, "reviews", group, "Описание изображения", "text", alt);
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
    add(`image.creative.${id}`, "creatives", humanize(filename), "Изображение", "image", path);
  }
  return fields;
}
