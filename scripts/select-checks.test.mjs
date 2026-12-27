import assert from "node:assert/strict";
import test from "node:test";
import { compareRevisions, selectChecks } from "./select-checks.mjs";

const analytics = "src/js/libraries/yandex-metrika.js";
const gallery = "src/js/sections/Creatives.vue";
const media = "src/content/media.json";
const pair = (before, after) => () => [JSON.stringify(before), JSON.stringify(after)];

test("documentation and version bumps alone require only formatting", () => {
  const metadata = (version) => ({ version, packages: { "": { version } } });
  const plan = selectChecks(["README.md", "package.json", "package-lock.json"], (path) =>
    path === "package.json"
      ? pair({ version: "1" }, { version: "2" })()
      : pair(metadata("1"), metadata("2"))(),
  );
  for (const key of ["lint", "manifest", "integrity", "build", "deploy"])
    assert.equal(plan[key], false);
});

test("a dependency change cannot hide behind a version bump", () => {
  const metadata = (version) => ({
    version,
    packages: { "": { version }, "node_modules/vue": { version } },
  });
  const plan = selectChecks([analytics, "package-lock.json"], pair(metadata("1"), metadata("2")));
  assert.equal(plan.grep, ".*");
  assert.equal(plan.deploy, true);
});

test("direct edits validate the sources and build the affected pages", () => {
  for (const path of [media, "src/locales/ru.json", "src/locales/en.json"]) {
    const plan = selectChecks([path]);
    assert.ok(plan.manifest && plan.lint && plan.build && plan.deploy && plan.integrity);
  }
});

test("feature checks include smoke and combine independent changes", () => {
  const single = selectChecks([analytics]);
  assert.ok(single.build && single.deploy && single.integrity);
  assert.doesNotMatch("@gallery", new RegExp(single.grep));
  assert.doesNotMatch("@analyticsExtra", new RegExp(single.grep));
  for (const files of [
    [gallery, analytics],
    [analytics, gallery],
  ]) {
    const filter = new RegExp(selectChecks(files).grep);
    for (const tag of ["@smoke", "@gallery", "@media", "@analytics"]) assert.match(tag, filter);
    assert.doesNotMatch("@projects", filter);
  }
});

test("test-only changes run the affected level without publication", () => {
  const unit = selectChecks(["tests/integrity/media.test.mjs"]);
  assert.ok(unit.integrity && !unit.build && !unit.deploy);
  const browser = selectChecks(["tests/e2e/smoke.spec.js"]);
  assert.ok(browser.build && !browser.deploy);
  assert.equal(browser.grep, ".*");
  assert.ok(selectChecks(["tests/e2e/smoke.spec.js", analytics]).deploy);
});

test("missing baseline, unknown paths and unreadable metadata default to full coverage", () => {
  for (const plan of [
    compareRevisions("", "HEAD"),
    selectChecks([gallery, "src/style.css"]),
    selectChecks(["new-file"]),
    selectChecks(["package.json"], () => ["{}", "broken"]),
  ]) {
    assert.ok(plan.lint && plan.integrity && plan.build && plan.deploy);
    assert.equal(plan.grep, ".*");
  }
});

test("only plain dictionary edits skip Lighthouse without changing deployment", () => {
  const ru = "src/locales/ru.json",
    en = "src/locales/en.json";
  const original = { home: { title: "Текст" } },
    updated = { home: { title: "Правка" } };
  const edit = (before, after, paths = [ru]) =>
    selectChecks(paths, (path) =>
      (path === ru && !paths.includes(ru) ? [original, original] : [before, after]).map((value) =>
        JSON.stringify(value),
      ),
    );
  const result = edit(original, updated);
  assert.equal(result.lighthouse, false);
  assert.equal(result.deploy, true);
  assert.equal(edit({}, { home: { title: "Text" } }, [en]).lighthouse, false);
  assert.equal(edit(original, updated, [ru, en]).lighthouse, false);
  for (const file of [
    "src/content/media.json",
    "src/assets/new.webp",
    "src/main.js",
    "index.html",
  ]) {
    assert.equal(edit(original, updated, [ru, file]).lighthouse, true, file);
  }
  for (const key of ["seo", "meta", "href", "imageAlt", "url", "link"]) {
    assert.equal(edit({ [key]: original }, { [key]: updated }).lighthouse, true, key);
  }
  for (const value of ["", "https://example.org", "<a>Link</a>", 42, null]) {
    assert.equal(edit(original, { home: { title: value } }).lighthouse, true);
  }
  assert.equal(edit(original, {}).lighthouse, true);
  assert.equal(edit({}, updated).lighthouse, true);
  assert.equal(edit({}, { unknown: "New" }, [en]).lighthouse, true);
  assert.equal(selectChecks([ru], () => ["{}", "bad"]).lighthouse, true);
  assert.equal(compareRevisions("").lighthouse, true);
});
