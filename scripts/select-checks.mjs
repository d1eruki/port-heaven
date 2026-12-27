import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// Compare only inputs consumed by the site. A failed comparison requires full coverage.
function comparable(path, json) {
  const value = JSON.parse(json);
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
  [
    /^src\/locales\/(ru|en)\.json$/,
    ["manifest", "locale", "navigation", "projects", "gallery", "analytics"],
  ],
];

function classify(path, readPair) {
  if (path === "README.md" || path === "scripts/select-checks.test.mjs") return ["metadata"];
  if (["package.json", "package-lock.json"].includes(path)) {
    const [before, after] = readPair(path).map((data) => comparable(path, data));
    if (!isDeepStrictEqual(before, after)) return ["full"];
    return ["metadata"];
  }
  if (/^tests\/integrity\/[^/]+\.mjs$/.test(path) || path === "scripts/check-lighthouse.test.mjs")
    return ["integrity"];
  if (path === "tests/e2e/smoke.spec.js") return ["browser"];
  return scopes.find(([pattern]) => pattern.test(path))?.[1] ?? ["full"];
}

// For new EN translations, check the corresponding RU field.
function plainTextChange(before, after, ru) {
  if (isDeepStrictEqual(before, after)) return true;
  const source = before === undefined ? ru : before;
  if (typeof after === "string") {
    const markupOrUrl = /[<>]|https?:|mailto:|tel:|www\.|\/\/|^\s*[\/#]|\[[^\]]*\]\(/i;
    return (
      typeof source === "string" &&
      [source, after].every((value) => value.trim() && !markupOrUrl.test(value))
    );
  }
  if (
    !after ||
    typeof after !== "object" ||
    !source ||
    typeof source !== "object" ||
    Array.isArray(source) !== Array.isArray(after)
  )
    return false;
  if (before && Object.keys(before).some((key) => !Object.hasOwn(after, key))) return false;
  return (
    Object.keys(after).length > 0 &&
    Object.keys(after).every((key) => {
      if (isDeepStrictEqual(before?.[key], after[key])) return true;
      if (
        /^(seo|meta|metadata|canonical|src|alt)$|(?:url|href|link|html|[-_]alt)$|^meta[-_]?(title|description)$/i.test(
          key,
        ) ||
        key.endsWith("Alt")
      )
        return false;
      return plainTextChange(before?.[key], after[key], ru?.[key]);
    })
  );
}

function textOnly(paths, readPair) {
  const ru = "src/locales/ru.json",
    en = "src/locales/en.json";
  if (!paths.length || paths.some((path) => path !== ru && path !== en)) return false;
  try {
    let changed = false;
    for (const path of paths) {
      const [before, after] = readPair(path).map((value) => JSON.parse(value));
      if (!before || !after || typeof before !== "object" || typeof after !== "object")
        return false;
      const fallback = path === en ? JSON.parse(readPair(ru)[1]) : undefined;
      if (!plainTextChange(before, after, fallback)) return false;
      changed ||= !isDeepStrictEqual(before, after);
    }
    return changed;
  } catch {
    return false;
  }
}

export function selectChecks(paths, readPair) {
  const result = selectStages(paths, readPair);
  result.lighthouse = !textOnly(paths, readPair);
  return result;
}

function selectStages(paths, readPair) {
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
    lighthouse: true,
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
