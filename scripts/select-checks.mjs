import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// Each rule adds coverage. An unclassified file always requests the full suite.
const scopes = [
  [/^src\/js\/libraries\/yandex-metrika\.js$/, ["analytics"]],
  [
    /^src\/js\/(sections\/Projects\.vue|components\/ProjectCard\.vue|data\/projects\.js)$/,
    ["projects", "navigation"],
  ],
  [
    /^src\/js\/(sections\/Creatives\.vue|components\/(Image|Video)Creative\.vue|data\/(creative-assets\.js|creative-layout\.json|creatives\.js)|utils\/creative-cloud-layout\.js|features\/(effects\/creative-parallax|navigation\/creative-heading-pin)\.js)$/,
    ["gallery", "media", "navigation"],
  ],
  [/^src\/js\/features\/media\/video-playback\.js$/, ["media", "effects"]],
  [/^src\/assets\/creatives\//, ["media", "gallery"]],
  [/^src\/assets\/projects\//, ["media", "projects"]],
  [/^src\/locales\/(ru|en)\.json$/, ["locale", "navigation", "projects", "gallery", "analytics"]],
];

function comparable(path, value) {
  if (path === "content-manifest.json") {
    if (value.schemaVersion !== 1 || !Array.isArray(value.fields)) throw Error("Unknown manifest");
    // Only edited values are applied by adminContentPlugin. Preserve their order.
    return value.fields
      .filter(({ sourceValue, value }) => sourceValue !== value)
      .map(({ key, type, sourceValue, value }) => [key, type, sourceValue, value]);
  }
  delete value.version;
  if (path === "package-lock.json") delete value.packages[""].version;
  return value;
}

function full(reason) {
  return {
    lint: true,
    manifest: true,
    integrity: true,
    build: true,
    publish: true,
    grep: ".*",
    reason,
  };
}

export function selectChecks(paths, readPair) {
  const reasons = new Set();
  const tags = new Set(["smoke"]);
  let manifest = false,
    integrity = false,
    publish = false,
    all = false;
  for (const path of paths) {
    if (path === "README.md") {
      reasons.add("documentation");
      continue;
    }
    if (["package.json", "package-lock.json", "content-manifest.json"].includes(path)) {
      try {
        const [before, after] = readPair(path).map((data) => comparable(path, JSON.parse(data)));
        if (!isDeepStrictEqual(before, after))
          return full("Site content or package configuration changed");
      } catch {
        return full("Unable to compare metadata");
      }
      if (path !== "content-manifest.json") {
        reasons.add("version");
        continue;
      }
    }
    if (
      path === "content-manifest.json" ||
      path === "scripts/admin-content.config.mjs" ||
      path === "scripts/generate-content-manifest.mjs"
    ) {
      manifest = true;
      reasons.add("admin manifest");
      continue;
    }
    if (
      /^tests\/integrity\/[^/]+\.mjs$/.test(path) ||
      path === "scripts/check-lighthouse.test.mjs"
    ) {
      integrity = true;
      reasons.add("integrity tests");
      continue;
    }
    if (path === "tests/e2e/smoke.spec.js") {
      all = true;
      continue;
    }
    const scope = scopes.find(([pattern]) => pattern.test(path));
    if (!scope) return full("Shared or unclassified change");
    for (const tag of scope[1]) tags.add(tag);
    publish = true;
  }
  const build = publish || all;
  if (build) reasons.add(all ? "all browser tests" : [...tags].join(", "));
  return {
    lint: manifest || build || integrity,
    manifest,
    integrity: integrity || build,
    build,
    publish,
    grep: all ? ".*" : "@(" + [...tags].join("|") + ")\\b",
    reason: [...reasons].join(", ") || "No changes",
  };
}

export function compareRevisions(base, head) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8_000_000 });
  if (!base) return full("No verified baseline");
  try {
    const paths = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
      .split("\0")
      .filter(Boolean);
    return selectChecks(paths, (path) => [base, head].map((ref) => git("show", ref + ":" + path)));
  } catch {
    return full("Unable to compare revisions");
  }
}

if (import.meta.main) {
  const { BASE_SHA, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GITHUB_EVENT_NAME } = process.env;
  const plan =
    GITHUB_EVENT_NAME === "workflow_dispatch"
      ? full("Manual full run")
      : compareRevisions(BASE_SHA, "HEAD");
  plan.publish &&= GITHUB_EVENT_NAME === "push";
  const summary =
    "### Checks — " +
    plan.reason +
    "\n\n" +
    Object.entries({
      format: true,
      lint: plan.lint,
      manifest: plan.manifest,
      integrity: plan.integrity,
      build: plan.build,
      browsers: plan.build,
      deploy: plan.publish,
    })
      .map(([name, enabled]) => "- [" + (enabled ? "x" : " ") + "] " + name)
      .join("\n") +
    "\n";
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary);
  if (GITHUB_OUTPUT)
    for (const [key, value] of Object.entries(plan))
      appendFileSync(GITHUB_OUTPUT, key + "=" + value + "\n");
}
