import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// Compare only inputs consumed by the site. A failed comparison requires full coverage.
function comparable(path, json) {
  const value = JSON.parse(json);
  if (path === "content-manifest.json")
    return require("@d1eruki/content-manifest/overrides").contentOverrides(value);
  delete value.version;
  if (path === "package-lock.json") delete value.packages[""].version;
  return value;
}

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

function classify(path, readPair) {
  if (path === "README.md" || path === "scripts/select-checks.test.mjs") return ["metadata"];
  if (["package.json", "package-lock.json", "content-manifest.json"].includes(path)) {
    const [before, after] = readPair(path).map((data) => comparable(path, data));
    if (!isDeepStrictEqual(before, after)) return ["full"];
    return [path === "content-manifest.json" ? "manifest" : "metadata"];
  }
  if (path === "scripts/generate-content-manifest.mjs") return ["manifest"];

  if (path === "scripts/admin-content.config.mjs") return ["manifest"];
  if (/^tests\/integrity\/[^/]+\.mjs$/.test(path) || path === "scripts/check-lighthouse.test.mjs")
    return ["integrity"];
  if (path === "tests/e2e/smoke.spec.js") return ["browser"];
  return scopes.find(([pattern]) => pattern.test(path))?.[1] ?? ["full"];
}

export function selectChecks(paths, readPair) {
  const changes = new Set();
  try {
    for (const path of paths) for (const key of classify(path, readPair)) changes.add(key);
  } catch {
    return complete("Metadata unavailable");
  }
  if (changes.has("full")) return complete("Shared or unknown changes");
  return plan(changes, [...changes].join(", ") || "No changes");
}

function complete(reason) {
  return plan(new Set(["full"]), reason);
}

function plan(changes, reason) {
  const full = changes.has("full");
  const all = full || changes.has("browser");
  const tags = [...changes].filter(
    (key) => !["metadata", "manifest", "browser", "integrity", "full"].includes(key),
  );
  const deploy = full || tags.length > 0;
  const build = all || deploy;
  const manifest = full || changes.has("manifest");
  const integrity = build || changes.has("integrity");
  return {
    reason,
    format: true,
    lint: integrity || manifest,
    manifest,
    integrity,
    build,
    browsers: build,
    deploy,
    grep: all ? ".*" : "@(" + ["smoke", ...tags].join("|") + ")\\b",
  };
}
export function compareRevisions(base, head = "HEAD") {
  if (!base) return complete("No verified deployment or PR base");
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8_000_000 });
  try {
    const paths = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
      .split("\0")
      .filter(Boolean);
    return selectChecks(paths, (path) => [base, head].map((ref) => git("show", ref + ":" + path)));
  } catch {
    return complete("Revision comparison failed");
  }
}

if (import.meta.main) {
  const { GITHUB_EVENT_NAME, BASE_SHA, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, ALLOW_DEPLOY } =
    process.env;
  const result =
    GITHUB_EVENT_NAME === "workflow_dispatch"
      ? complete("Manual full check")
      : compareRevisions(BASE_SHA);
  result.deploy &&=
    GITHUB_EVENT_NAME === "push" ||
    (GITHUB_EVENT_NAME === "workflow_dispatch" && ALLOW_DEPLOY === "true");
  const { reason, ...steps } = result;
  const summary =
    [
      "### Checks — " + reason,
      "",
      ...Object.entries(steps).map(
        ([key, value]) =>
          "- " + key + " — " + (value === true ? "run" : value === false ? "skip" : value),
      ),
    ].join("\n") + "\n";
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary);
  if (GITHUB_OUTPUT)
    for (const [key, value] of Object.entries(steps))
      appendFileSync(GITHUB_OUTPUT, key + "=" + value + "\n");
}
