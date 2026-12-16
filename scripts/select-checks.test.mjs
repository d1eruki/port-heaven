import assert from "node:assert/strict";
import test from "node:test";
import { compareRevisions, selectChecks } from "./select-checks.mjs";

const analytics = "src/js/libraries/yandex-metrika.js";
const gallery = "src/js/sections/Creatives.vue";
const manifest = "content-manifest.json";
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

test("admin labels skip deployment, but adding, modifying or removing overrides requires it", () => {
  for (const type of ["text", "image"]) {
    const content = (value, label) => ({
      schemaVersion: 1,
      fields: [{ type, key: "example", sourceValue: "original", value, label }],
    });
    const plan = selectChecks(
      [manifest, "scripts/admin-content.config.mjs"],
      pair(content("a", "old"), content("a", "new")),
    );
    assert.ok(plan.manifest && plan.lint);
    assert.ok(!plan.build && !plan.deploy && !plan.integrity);
    for (const [before, after] of [
      ["original", "a"],
      ["a", "b"],
      ["a", "original"],
    ]) {
      assert.ok(selectChecks([manifest], pair(content(before), content(after))).deploy);
    }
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
    selectChecks([manifest], () => ["{}", "broken"]),
  ]) {
    assert.ok(plan.lint && plan.integrity && plan.build && plan.deploy);
    assert.equal(plan.grep, ".*");
  }
});

test("duplicate editor keys cannot qualify for the metadata-only path", () => {
  const field = { key: "title", type: "text", value: "a", sourceValue: "a" };
  const bad = { schemaVersion: 1, fields: [field, field] };
  assert.equal(selectChecks([manifest], pair(bad, bad)).grep, ".*");
});
