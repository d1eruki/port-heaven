import { createI18n } from "vue-i18n";
import { watch } from "vue";
import ru from "../../locales/ru.json";
import en from "../../locales/en.json";
import { useValidatedStorage } from "../features/preferences/storage";

const DEFAULT_LOCALE = "ru";
const LOCALE_STORAGE_KEY = "locale";
const localeMessages = { ru, en };
// Editor copy is literal. Only the two template slots supplied by components
// support interpolation, even when a translation contains @, | or braces.
function siteMessages(value, path = "") {
  if (Array.isArray(value)) return value.map((item) => siteMessages(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        siteMessages(item, path ? path + "." + key : key),
      ]),
    );
  }
  if (typeof value !== "string") return value;
  const slot =
    path === "pricing.includes" ? "plan" : path === "buttons.openCreative" ? "image" : null;
  return slot ? ({ named }) => value.replaceAll("{" + slot + "}", () => named(slot)) : () => value;
}

const localizedMetaTags = [
  ['meta[property="og:site_name"]', "siteName"],
  ['meta[name="description"]', "description"],
  ['meta[property="og:title"]', "title"],
  ['meta[property="og:description"]', "description"],
  ['meta[property="og:image:alt"]', "imageAlt"],
];

const isSupportedLocale = (locale) => locale === "ru" || locale === "en";
const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
const browserLocale = languages
  .map((language) => language.toLowerCase().split("-")[0])
  .find(isSupportedLocale);
const savedLocale = useValidatedStorage({
  key: LOCALE_STORAGE_KEY,
  fallback: browserLocale ?? DEFAULT_LOCALE,
  isValid: isSupportedLocale,
});

export const applyDocumentLocale = (locale) => {
  const normalizedLocale = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  const metadata = { ...ru.seo, ...localeMessages[normalizedLocale].seo };

  document.documentElement.lang = normalizedLocale;
  document.title = metadata.title;

  localizedMetaTags.forEach(([selector, key]) => {
    document.querySelector(selector)?.setAttribute("content", metadata[key]);
  });
};

const initialLocale = savedLocale.value;

applyDocumentLocale(initialLocale);

const siteMessagesForLocales = { ru: siteMessages(ru), en: siteMessages(en) };
const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: initialLocale,
  fallbackLocale: "ru",
  messages: siteMessagesForLocales,
});

watch(savedLocale, (locale) => {
  if (i18n.global.locale.value !== locale) i18n.global.locale.value = locale;
  applyDocumentLocale(locale);
});

watch(
  i18n.global.locale,
  (locale) => {
    const normalizedLocale = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
    if (savedLocale.value !== normalizedLocale) savedLocale.value = normalizedLocale;
    applyDocumentLocale(normalizedLocale);
  },
  { flush: "sync" },
);

export default i18n;
export const t = (key, ...args) => {
  // ALT is optional per language. Vue I18n may resolve even te() through the fallback locale.
  if (key.endsWith(".alt")) {
    const messages = localeMessages[i18n.global.locale.value];
    return key.split(".").reduce((value, part) => value?.[part], messages) ?? "";
  }
  return i18n.global.t(key, ...args);
};
