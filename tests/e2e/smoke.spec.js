import { expect, test } from "@playwright/test";
import Typograf from "typograf";
import ru from "../../src/locales/ru.json" with { type: "json" };
import en from "../../src/locales/en.json" with { type: "json" };

test.use({ locale: "ru-RU" });

const typograf = new Typograf({ locale: ["ru", "en-US"] });
const englishSeo = Object.fromEntries(
  Object.entries(en.seo).map(([key, value]) => [key, typograf.execute(value)]),
);

const ANALYTICS_CONSENT_STORAGE_KEY = "analytics-consent";
const ANALYTICS_TEST_BYPASS_KEY = "test-analytics-consent";
const METRIKA_SCRIPT_URL = "https://mc.yandex.ru/metrika/tag.js";

const isIgnoredConsoleError = (text) =>
  text.startsWith("Button failed to load, iconName = ") && text.includes("layoutTraits = ");

const mockWebGl = async (page, mode) => {
  await page.addInitScript((webGlMode) => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (!["webgl2", "webgl", "experimental-webgl"].includes(type)) {
        return originalGetContext.call(this, type, ...args);
      }

      if (webGlMode === "unavailable") return null;

      return {
        getExtension(name) {
          if (name === "WEBGL_lose_context") return { loseContext() {} };
          return null;
        },
      };
    };
  }, mode);
};

const readHeroParallaxOffset = (page) =>
  page.locator("[data-hero-parallax]").evaluate((element) => {
    const imageBounds = element.getBoundingClientRect();
    const heroBounds = element.closest("#hero").getBoundingClientRect();

    return imageBounds.top - heroBounds.top;
  });

const expectHeroParallaxToRemainStatic = async (page) => {
  const heroOffset = await readHeroParallaxOffset(page);

  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(500);
  expect(await readHeroParallaxOffset(page)).toBeCloseTo(heroOffset, 0);
};

const trackMetrikaScriptRequests = (page) => {
  let requestCount = 0;

  page.on("request", (request) => {
    if (request.url() === METRIKA_SCRIPT_URL) requestCount += 1;
  });

  return () => requestCount;
};

const readRootLayoutWidths = (page) =>
  page.evaluate(() => {
    const roots = [
      document.querySelector("#app"),
      document.querySelector("main"),
      ...document.querySelectorAll("[data-section]"),
    ].filter(Boolean);

    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.clientWidth,
      elements: roots.map((element) => {
        const rect = element.getBoundingClientRect();

        return {
          label: element.id || element.tagName.toLowerCase(),
          left: rect.left,
          right: rect.right,
          width: rect.width,
        };
      }),
    };
  });

const expectRootLayoutFitsViewport = async (page) => {
  const layout = await readRootLayoutWidths(page);

  expect(layout.documentWidth).toBe(layout.viewportWidth);
  for (const element of layout.elements) {
    expect(element.left, `${element.label} left edge`).toBeGreaterThanOrEqual(-1);
    expect(element.right, `${element.label} right edge`).toBeLessThanOrEqual(
      layout.viewportWidth + 1,
    );
    expect(element.width, `${element.label} width`).toBeLessThanOrEqual(layout.viewportWidth + 1);
  }
};

const setEffectsMode = async (page, mode) => {
  await page.addInitScript((effectsMode) => {
    localStorage.setItem("effects-mode", effectsMode);
  }, mode);
};

const seedEffectsMode = (page, baseURL, mode) =>
  page.context().setStorageState({
    cookies: [],
    origins: [
      { origin: new URL(baseURL).origin, localStorage: [{ name: "effects-mode", value: mode }] },
    ],
  });

const readSectionVisualProgress = (section) =>
  section.evaluate((element) => {
    const distance = element.offsetHeight - window.innerHeight;
    return distance > 0 ? -element.getBoundingClientRect().top / distance : 0;
  });

const scrollToSectionMiddle = async (section) => {
  await section.page().waitForLoadState("networkidle");
  await section.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      section.evaluate((element) => {
        let documentTop = 0;
        for (let current = element; current; current = current.offsetParent) {
          documentTop += current.offsetTop;
        }
        const distance = element.offsetHeight - window.innerHeight;
        const target = documentTop + distance * 0.5;
        // Scroll restoration and pin refreshes can finish after the initial scroll.
        if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
        return distance > 0 ? -element.getBoundingClientRect().top / distance : 0;
      }),
    )
    .toBeCloseTo(0.5, 1);
};

const scrollVideoIntoView = async (video) => {
  await video.page().waitForLoadState("networkidle");
  await video.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      video.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const visibleHeight = Math.min(bounds.bottom, window.innerHeight) - Math.max(bounds.top, 0);
        if (bounds.height > 0 && visibleHeight >= bounds.height / 2) return true;

        // Include local transforms, but remove ScrollSmoother's content translation.
        const content = element.closest("#smooth-content");
        const contentTop = content?.getBoundingClientRect().top ?? -window.scrollY;
        const documentTop = bounds.top - contentTop;
        const target = Math.max(0, documentTop - (window.innerHeight - bounds.height) / 2);
        if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
        return false;
      }),
    )
    .toBe(true);
  await expect(video).toBeInViewport({ ratio: 0.5 });
};

const scrollVideoOutOfView = async (video) => {
  await expect
    .poll(() =>
      video.evaluate((element) => {
        window.scrollTo(0, 0);
        const bounds = element.getBoundingClientRect();
        return bounds.top >= window.innerHeight || bounds.bottom <= 0;
      }),
    )
    .toBe(true);
  await expect(video).not.toBeInViewport();
};

const expectVideoPlaying = async (video) => {
  await expect.poll(() => video.evaluate((element) => element.paused)).toBe(false);
  const start = await video.evaluate((element) => ({
    time: element.currentTime,
    frames: window.__portHeavenMediaDiagnostics.videos.get(element)?.frames ?? 0,
  }));
  await expect
    .poll(() =>
      video.evaluate(
        (element, initial) => ({
          paused: element.paused,
          timeAdvanced: element.currentTime !== initial.time,
          framesAdvanced:
            (window.__portHeavenMediaDiagnostics.videos.get(element)?.frames ?? 0) > initial.frames,
        }),
        start,
      ),
    )
    .toEqual({ paused: false, timeAdvanced: true, framesAdvanced: true });
};

const expectVideoPaused = async (video) => {
  let stableSamples = 0;
  let previousTime;
  await expect
    .poll(
      async () => {
        const media = await video.evaluate((element) => ({
          paused: element.paused,
          time: element.currentTime,
        }));
        stableSamples = media.paused && media.time === previousTime ? stableSamples + 1 : 0;
        previousTime = media.time;
        return stableSamples;
      },
      { intervals: [100] },
    )
    .toBeGreaterThanOrEqual(3);
};

const expectVideoEffectsMode = async (page, effectsOn) => {
  const video = page.locator("#creative-gallery video");
  const attributeAssertion = effectsOn ? expect(video) : expect(video).not;

  await attributeAssertion.toHaveAttribute("loop", "");
  await expect(video).toHaveAttribute("controls", "");
  const reveal = page.locator('button[aria-controls="creative-gallery"]');
  let expanded = false;
  while (
    (await reveal.isVisible()) &&
    (await video.evaluate((element) => {
      const gallery = element.closest("#creative-gallery");
      return element.getBoundingClientRect().bottom > gallery.getBoundingClientRect().bottom;
    }))
  ) {
    await reveal.click();
    expanded = true;
  }
  if (expanded) {
    await video.evaluate((element) =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
  }
  await scrollVideoIntoView(video);

  await expect(video).toHaveAttribute("src", /.+/);
  await expect.poll(() => video.evaluate((element) => Boolean(element.currentSrc))).toBe(true);
  if (effectsOn) await expectVideoPlaying(video);
  else await expectVideoPaused(video);
};

const openAnalyticsConsent = async (page) => {
  await page.goto("/");
  await page.evaluate(
    ({ bypassKey, storageKey }) => {
      sessionStorage.setItem(bypassKey, "true");
      localStorage.removeItem(storageKey);
    },
    {
      bypassKey: ANALYTICS_TEST_BYPASS_KEY,
      storageKey: ANALYTICS_CONSENT_STORAGE_KEY,
    },
  );
  await page.reload();
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const diagnostics = { events: [], playErrors: [], videos: new WeakMap() };
    window.__portHeavenMediaDiagnostics = diagnostics;

    const record = (event) => {
      const video = event.target;
      if (!(video instanceof HTMLVideoElement)) return;
      if (event.type === "loadstart" && !diagnostics.videos.has(video)) {
        const state = { frames: 0 };
        diagnostics.videos.set(video, state);
        const frame = () => {
          state.frames += 1;
          video.requestVideoFrameCallback(frame);
        };
        video.requestVideoFrameCallback(frame);
      }
      diagnostics.events.push({
        event: event.type,
        at: performance.now(),
        src: video.currentSrc,
        paused: video.paused,
        autoplay: video.autoplay,
        currentTime: video.currentTime,
        frames: diagnostics.videos.get(video)?.frames ?? 0,
        readyState: video.readyState,
        networkState: video.networkState,
        visibility: document.visibilityState,
        top: video.getBoundingClientRect().top,
        mediaError: video.error?.message,
      });
      if (diagnostics.events.length > 200) diagnostics.events.shift();
    };

    for (const event of [
      "loadstart",
      "loadeddata",
      "canplay",
      "play",
      "playing",
      "pause",
      "waiting",
      "stalled",
      "suspend",
      "ended",
      "error",
      "emptied",
    ])
      document.addEventListener(event, record, true);
  });

  await page.addInitScript(
    ({ bypassKey, storageKey }) => {
      if (sessionStorage.getItem(bypassKey) !== "true") {
        localStorage.setItem(storageKey, "declined");
      }
    },
    {
      bypassKey: ANALYTICS_TEST_BYPASS_KEY,
      storageKey: ANALYTICS_CONSENT_STORAGE_KEY,
    },
  );

  await page.route(METRIKA_SCRIPT_URL, (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.ym = window.ym || function () {};",
    }),
  );
  await page.route("https://mc.yandex.ru/**", (route) =>
    route.fulfill({
      status: 204,
      body: "",
    }),
  );
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const media = await page
    .evaluate(() => {
      const diagnostics = window.__portHeavenMediaDiagnostics;
      return {
        events: diagnostics?.events,
        playErrors: diagnostics?.playErrors,
        videos: [...document.querySelectorAll("video")].map((video) => ({
          src: video.currentSrc,
          paused: video.paused,
          currentTime: video.currentTime,
          frames: diagnostics?.videos.get(video)?.frames ?? 0,
          readyState: video.readyState,
          networkState: video.networkState,
          mediaError: video.error?.message,
        })),
      };
    })
    .catch((error) => ({ unavailable: error.message }));
  await testInfo.attach("media-events", {
    body: JSON.stringify(media, null, 2),
    contentType: "application/json",
  });
});

test(
  "analytics starts only after consent and restores the accepted choice",
  { tag: ["@analytics"] },
  async ({ page }) => {
    const readScriptRequests = trackMetrikaScriptRequests(page);

    await openAnalyticsConsent(page);

    const notification = page.locator('[aria-labelledby="analytics-notification-title"]');
    await expect(notification).toBeVisible();
    expect(readScriptRequests()).toBe(0);

    await page.getByRole("button", { name: "разрешить аналитику" }).click();

    await expect(notification).toBeHidden();
    await expect.poll(readScriptRequests).toBe(1);
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), ANALYTICS_CONSENT_STORAGE_KEY))
      .toBe("accepted");

    await page.reload();

    await expect(notification).toBeHidden();
    await expect.poll(readScriptRequests).toBe(2);
  },
);

test(
  "declining analytics persists without loading Metrica",
  { tag: ["@analytics"] },
  async ({ page }) => {
    const readScriptRequests = trackMetrikaScriptRequests(page);

    await openAnalyticsConsent(page);

    const notification = page.locator('[aria-labelledby="analytics-notification-title"]');
    await expect(notification).toBeVisible();

    await page.getByRole("button", { name: "не разрешать" }).click();

    await expect(notification).toBeHidden();
    expect(readScriptRequests()).toBe(0);
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), ANALYTICS_CONSENT_STORAGE_KEY))
      .toBe("declined");

    await page.reload();

    await expect(notification).toBeHidden();
    expect(readScriptRequests()).toBe(0);
  },
);

test(
  "loads core portfolio sections without console errors",
  { tag: ["@smoke"] },
  async ({ page }) => {
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() !== "error") return;

      const text = message.text();
      if (!isIgnoredConsoleError(text)) consoleErrors.push(text);
    });

    await page.goto("/");

    await expect(page.locator("main")).toHaveCount(1);
    const video = page.locator("video");
    await expect(video).not.toHaveAttribute("src", /.+/);
    await expect(video).toHaveAttribute("preload", "auto");

    await expect(page.locator('script[src^="script."]')).toHaveAttribute(
      "src",
      /^script\.[a-f0-9]+\.js$/,
    );
    await expect(page.locator('link[rel="stylesheet"][href^="style."]')).toHaveAttribute(
      "href",
      /^style\.[a-f0-9]+\.css$/,
    );
    await expect(page.locator("#hero")).toBeVisible();
    await expect(page.locator("#projects")).toBeVisible();
    await expect(page.locator("#design")).toBeVisible();
    await expect(page.locator("#creatives")).toBeVisible();
    await expect(page.locator("#pricing")).toHaveCount(0);
    await expect(page.locator("#reviews")).toBeVisible();
    await expect(page.locator("footer#footer")).toBeVisible();
    await expectRootLayoutFitsViewport(page);
    await expect(page.getByRole("heading", { name: /артем/i })).toBeVisible();
    await expect(
      page.locator("#about").getByRole("heading", { name: "Обо мне", level: 2 }),
    ).toHaveCount(1);
    await expect(
      page.locator("#design").getByRole("heading", { name: "Мобильный клиент Varwin", level: 3 }),
    ).toHaveCount(1);
    await expect(
      page.locator("#reviews").getByRole("heading", { name: "Отзывы", level: 2 }),
    ).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
  },
);

test(
  "theme and locale controls update the page",
  { tag: ["@locale"] },
  async ({ page, isMobile }) => {
    await page.goto("/");

    const root = page.locator("html");
    const hero = page.locator("#hero");
    const heroCount = hero.locator("p");
    const heroImage = page.locator("#hero img");
    const tongue = page.locator('#hero svg image[href*="hero-mouth-tongue"]');
    const defaultHeroImageSrc = await heroImage.getAttribute("src");

    await expect(root).toHaveAttribute("data-theme", "light");
    await expect(tongue).toHaveAttribute("opacity", "0");

    if (isMobile) {
      await hero.tap();
      await expect(heroCount).toHaveText("1");
    } else {
      await heroImage.hover();
    }
    await expect(tongue).toHaveAttribute("opacity", isMobile ? "0" : "1");
    await expect(heroImage).toHaveAttribute("src", defaultHeroImageSrc);

    if (isMobile) {
      // Reproduce the extra click emitted by the scroll normalizer after Safari's tap.
      await hero.evaluate((element) => element.click());
      await expect(heroCount).toHaveText("1");
      await expect(tongue).toHaveAttribute("opacity", "0");
    }

    if (isMobile) {
      await hero.tap();
      await expect(heroCount).toHaveText("2");
    } else {
      await page.mouse.move(0, 0);
    }
    await expect(tongue).toHaveAttribute("opacity", "0");
    await expect(heroImage).toHaveAttribute("src", defaultHeroImageSrc);

    if (isMobile) {
      const pointer = {
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        button: 0,
        clientX: 100,
        clientY: 100,
      };
      await hero.dispatchEvent("pointerdown", pointer);
      await expect(tongue).toHaveAttribute("opacity", "1");
      await hero.dispatchEvent("pointermove", { ...pointer, clientY: 140 });
      await expect(tongue).toHaveAttribute("opacity", "0");
      await hero.dispatchEvent("pointerup", { ...pointer, clientY: 140 });
      await expect(tongue).toHaveAttribute("opacity", "0");
      await expect(heroCount).toHaveText("2");
    }

    await page.getByRole("button", { name: "темная тема" }).click();
    await expect(root).toHaveAttribute("data-theme", "dark");
    await expect(heroImage).not.toHaveAttribute("src", defaultHeroImageSrc);
    const darkHeroImageSrc = await heroImage.getAttribute("src");
    if (isMobile) {
      await hero.tap();
      await expect(heroCount).toHaveText("3");
    } else {
      await heroImage.hover();
    }
    await expect(tongue).toHaveAttribute("opacity", isMobile ? "0" : "1");
    await expect(heroImage).toHaveAttribute("src", darkHeroImageSrc);

    await page.getByRole("button", { name: "english" }).click();
    await expect(root).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle("port heaven space");
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      englishSeo.description,
    );
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
      "content",
      englishSeo.description,
    );
    await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute(
      "content",
      englishSeo.imageAlt,
    );
    await expect(page.getByRole("heading", { name: /artem/i })).toBeVisible();
    await expect(page.getByRole("button", { name: "русский" })).toBeVisible();
  },
);

test(
  "production hides developer controls even when the preference was saved",
  { tag: ["@preferences"] },
  async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("dev-mode", "on"));
    await page.goto("/");

    await expect(page.getByRole("button", { name: /режим разработчика/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "перетасовать" })).toHaveCount(0);
  },
);

test(
  "saved dark theme is synchronized before Vue mounts",
  { tag: ["@preferences"] },
  async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("theme", "dark");
    });
    await page.goto("/");

    const root = page.locator("html");
    const themeToggle = page.getByRole("button", { name: "светлая тема" });

    await expect(root).toHaveAttribute("data-theme", "dark");
    await expect(themeToggle).toBeVisible();

    await themeToggle.click();
    await expect(root).toHaveAttribute("data-theme", "light");
  },
);

test("scroll to top returns from lower sections", { tag: ["@navigation"] }, async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });

  const hero = page.locator("#hero");
  const scrollToTop = page.locator("#scroll-to-top");

  await expect(scrollToTop).toBeDisabled();

  await expect
    .poll(() =>
      page.locator("#footer").evaluate((element) => {
        // Lazy content and scroll pins can change the document height after navigation.
        window.scrollTo(0, document.documentElement.scrollHeight);
        const bounds = element.getBoundingClientRect();
        return bounds.top < window.innerHeight && bounds.bottom > 0;
      }),
    )
    .toBe(true);
  await expect(page.locator("#footer")).toBeInViewport();
  await expect(scrollToTop).toBeEnabled();

  await scrollToTop.click();
  await expect(hero).toBeInViewport({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(100);
  await expect(scrollToTop).toBeDisabled();
});

test(
  "section dot navigation targets the explicit section nav",
  { tag: ["@navigation"] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const sectionNav = page.locator("[data-section-nav]");
    const dots = sectionNav.locator("button.dot");
    const russianSectionLabels = [
      "обо мне",
      "коммерческие проекты",
      "макеты",
      "креативы",
      "отзывы",
      "связь",
    ];
    const englishSectionLabels = [
      "about me",
      "commercial projects",
      "layouts",
      "creatives",
      "reviews",
      "contact",
    ];

    await expect(page.getByRole("navigation", { name: "навигация по разделам" })).toBeVisible();
    await expect(dots).toHaveCount(russianSectionLabels.length);
    await expect(sectionNav.locator('[data-target="#hero"]')).toHaveCount(0);
    await expect(sectionNav.locator('[aria-current="true"]')).toHaveCount(0);
    await expect(page.locator("#menu-dot")).toHaveCSS("opacity", "1");
    for (const label of russianSectionLabels) {
      await expect(sectionNav.getByRole("button", { name: label })).toBeVisible();
    }

    await page.getByRole("button", { name: "english" }).click();
    await expect(page.getByRole("navigation", { name: "section navigation" })).toBeVisible();
    for (const label of englishSectionLabels) {
      await expect(sectionNav.getByRole("button", { name: label })).toBeVisible();
    }

    await sectionNav.getByRole("button", { name: "commercial projects" }).click();

    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#projects");
    await expect(sectionNav.getByRole("button", { name: "commercial projects" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    await sectionNav.getByRole("button", { name: "contact" }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#footer");
    await expect(sectionNav.getByRole("button", { name: "contact" })).toHaveAttribute(
      "aria-current",
      "true",
    );

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(sectionNav.locator('[aria-current="true"]')).toHaveCount(0);
  },
);

test(
  "desktop section dots show their labels on hover and keyboard focus",
  { tag: ["@navigation"] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const sectionNav = page.locator("[data-section-nav]");
    const aboutDot = sectionNav.getByRole("button", { name: "обо мне" });
    const tooltip = page.locator("[data-section-tooltip]");

    await aboutDot.hover();
    await expect(tooltip).toContainText("обо мне");
    await expect(tooltip).toBeVisible();
    await expect(aboutDot).toHaveAttribute("aria-describedby", /.+/);

    await page.mouse.move(300, 300);
    await expect(tooltip).toHaveCount(0);

    await aboutDot.focus();
    await expect(tooltip).toContainText("обо мне");
    await expect(tooltip).toBeVisible();
  },
);

test(
  "mobile section labels appear only inside the active pill",
  { tag: ["@navigation"] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const sectionNav = page.locator("[data-section-nav]");
    const aboutDot = sectionNav.getByRole("button", { name: "обо мне" });
    const designDot = sectionNav.getByRole("button", { name: "макеты", exact: true });
    const tooltip = page.locator("[data-section-tooltip]");

    await expect(aboutDot.locator("small")).toHaveCSS("opacity", "0");
    await expect(designDot.locator("small")).toHaveCSS("opacity", "0");
    await aboutDot.focus();
    await expect(tooltip).not.toBeVisible();
    await expect(aboutDot.locator("small")).toHaveCSS("opacity", "0");

    await aboutDot.click();
    await expect(aboutDot).toHaveAttribute("aria-current", "true");
    await expect(aboutDot.locator("small")).toHaveCSS("opacity", "1");
    await expect(designDot.locator("small")).toHaveCSS("opacity", "0");
    await expect(tooltip).not.toBeVisible();

    await designDot.click();
    await expect(designDot).toHaveAttribute("aria-current", "true");
    await expect(designDot.locator("small")).toHaveCSS("opacity", "1");
    await expect(aboutDot.locator("small")).toHaveCSS("opacity", "0");

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(sectionNav.locator('[aria-current="true"]')).toHaveCount(0);
    await expect(designDot.locator("small")).toHaveCSS("opacity", "0");
  },
);

test(
  "enhanced desktop mode pins scrolling content",
  { tag: ["@navigation", "@gallery", "@effects"] },
  async ({ page, browserName, isMobile }) => {
    // Headless mobile WebKit can omit the scroll event from window.scrollTo.
    const notifyProgrammaticScroll = async () => {
      if (browserName === "webkit" && isMobile) {
        await page.evaluate(() => document.dispatchEvent(new Event("scroll", { bubbles: true })));
      }
    };
    await page.setViewportSize({ width: 1280, height: 800 });
    await setEffectsMode(page, "on");
    await page.goto("/#design");
    await expect(page.locator("html")).toHaveClass(/(?:^|\s)effects(?:\s|$)/);

    const designSection = page.locator("#design");
    const designInner = page.locator("#design-inner");
    await expect(page.locator('[data-section-nav] [data-target="#design"]')).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect
      .poll(() =>
        designSection.evaluate((element) => Math.abs(element.getBoundingClientRect().top)),
      )
      .toBeLessThan(2);
    const designMetrics = await designInner.evaluate((inner) => ({
      start: window.scrollY,
      step: Math.min(400, (inner.scrollWidth - inner.parentElement.clientWidth) / 4),
    }));
    const initialDesignLeft = await designInner.evaluate(
      (element) => element.getBoundingClientRect().left,
    );
    await page.evaluate(({ start, step }) => window.scrollTo(0, start + step), designMetrics);
    await expect
      .poll(() => page.evaluate(() => Math.round(window.scrollY)))
      .toBe(Math.round(designMetrics.start + designMetrics.step));
    await notifyProgrammaticScroll();
    await expect
      .poll(async () => {
        const currentLeft = await designInner.evaluate(
          (element) => element.getBoundingClientRect().left,
        );
        return initialDesignLeft - currentLeft;
      })
      .toBeGreaterThan(20);

    await page.evaluate(() => {
      const inner = document.querySelector("#design-inner");
      const design = document.querySelector("#design");
      const distance = inner.scrollWidth - inner.parentElement.clientWidth;
      window.scrollTo(0, design.offsetTop + distance);
    });
    await notifyProgrammaticScroll();
    await expect
      .poll(() =>
        designInner
          .locator("[data-design-name]")
          .last()
          .evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.left >= 0 && bounds.right <= window.innerWidth;
          }),
      )
      .toBe(true);

    const creativeHeading = page.locator("[data-creatives-heading-pin]");
    await page.evaluate(() => {
      const creatives = document.querySelector("#creatives");
      window.scrollTo(0, creatives.offsetTop + 400);
    });
    await notifyProgrammaticScroll();
    await expect
      .poll(() =>
        creativeHeading.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.top < window.innerHeight && bounds.bottom > 0;
        }),
      )
      .toBe(true);
  },
);

for (const mode of ["on", "off"]) {
  test(
    `desktop projects expand one at a time with effects ${mode}`,
    { tag: ["@projects"] },
    async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await setEffectsMode(page, mode);
      await page.goto("/#projects");

      const section = page.locator("#projects");
      const intro = section.getByRole("heading", { level: 2 });
      const strips = section.locator("button[aria-expanded]");
      const bloxels = section.getByRole("button", { name: "Блоксели" });
      const medved = section.getByRole("button", { name: "МЁДВЕДЬ" });
      const width = (button) => button.evaluate((element) => element.parentElement.clientWidth);

      await expect(strips).toHaveCount(3);
      await expect(strips.first()).toHaveAccessibleName("Varwin");
      await expect(section.locator('button[aria-expanded="true"]')).toHaveCount(0);
      await expect(section.locator("button + span").first()).toHaveCSS(
        "writing-mode",
        "vertical-rl",
      );
      await expect(intro).toBeInViewport();
      const stripWidth = await width(bloxels);
      const alignment = await section.locator("[data-project-panel]").evaluate((element) => {
        const intro = element.getBoundingClientRect();
        const firstStrip = element.nextElementSibling
          .querySelector("button")
          .getBoundingClientRect();
        const track = element.parentElement.getBoundingClientRect();
        return {
          dividerCenter: (intro.right + firstStrip.left) / 2,
          trackCenter: (track.left + track.right) / 2,
        };
      });
      expect(alignment.dividerCenter).toBeCloseTo(alignment.trackCenter, 1);
      for (const strip of await strips.all()) {
        expect(await width(strip)).toBe(stripWidth);
      }

      await bloxels.click();
      await expect(bloxels).toHaveAttribute("aria-expanded", "true");
      await expect(section.getByRole("link", { name: "дизайн лендинга" })).toBeInViewport();
      await expect(section.getByRole("heading", { name: "Лендинг платформы" })).toBeInViewport();
      await expect(section.getByRole("heading", { name: /Промо .Лутай кота/ })).toBeInViewport();
      await expect.poll(() => width(bloxels)).toBeGreaterThan(stripWidth * 3);
      await expect(intro).not.toBeInViewport();

      await medved.click();
      await expect(section.locator('button[aria-expanded="true"]')).toHaveCount(1);
      await expect(medved).toHaveAttribute("aria-expanded", "true");
      await expect.poll(() => width(bloxels)).toBe(stripWidth);
      await expect(section.getByRole("link", { name: "дизайн лендинга" })).not.toBeInViewport();
      const bloxelsPanelId = await bloxels.getAttribute("aria-controls");
      await expect(section.locator(`#${bloxelsPanelId}`)).toHaveAttribute("inert", "");
      await expect(section.getByRole("heading", { name: "МЁДВЕДЬ" })).toHaveCSS(
        "writing-mode",
        "horizontal-tb",
      );

      await medved.press("Escape");
      await expect(section.locator('button[aria-expanded="true"]')).toHaveCount(0);
      await expect.poll(() => width(medved)).toBe(stripWidth);
      await expect(intro).toBeInViewport();

      const varwinButton = section.getByRole("button", { name: "Varwin", exact: true });
      await varwinButton.click();
      const varwin = section.getByRole("heading", { name: "Varwin", exact: true });
      await expect(varwin).toBeInViewport();
      const varwinPanelId = await varwinButton.getAttribute("aria-controls");
      const varwinPanel = section.locator(`#${varwinPanelId}`);
      await expect(varwinPanel.locator("p")).toHaveCount(3);
      await expect(
        varwinPanel.getByRole("heading", { name: "Страница скачивания Varwin XRMS" }),
      ).toBeInViewport();
      await expect(
        varwinPanel.getByRole("heading", { name: "Реестр проектов Varwin Education" }),
      ).toBeInViewport();
      await expect(
        varwinPanel.getByRole("heading", { name: "Платформа Varwin XRMS" }),
      ).toBeInViewport();
      await expect(varwinPanel.getByRole("link")).toHaveCount(4);
      await expect(varwinPanel.getByText("Desktop", { exact: true })).toBeVisible();
      await expect(varwinPanel.getByText("Adaptive", { exact: true })).toBeVisible();
    },
  );
}

for (const mode of ["on", "off"]) {
  test(
    `desktop creative gallery opens and restores its layout with effects ${mode}`,
    { tag: ["@gallery"] },
    async ({ page, isMobile }) => {
      test.skip(isMobile, "Desktop creative layout");
      await page.setViewportSize({ width: 1280, height: 800 });
      await setEffectsMode(page, mode);
      await page.goto("/#creatives");

      const gallery = page.locator("#creative-gallery");
      const thumbnail = gallery.getByRole("button").nth(10);
      const neighbour = gallery.getByRole("button", { includeHidden: true }).nth(11);
      const dialog = page.getByRole("dialog");
      const preview = dialog.locator("img");
      const frame = dialog.locator("[data-image-preview-frame]");
      const glare = frame.locator(".js-tilt-glare-inner");
      await page.waitForLoadState("networkidle");
      await expect
        .poll(() =>
          thumbnail.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            const targetY = window.innerHeight * 0.4;
            const offset = bounds.y - targetY;
            const contentTop = element.closest("#smooth-content")?.getBoundingClientRect().top;
            const scrollTop = contentTop === undefined ? window.scrollY : -contentTop;
            if (Math.abs(offset) > 10) window.scrollTo(0, scrollTop + offset);
            return Math.abs(offset);
          }),
        )
        .toBeLessThanOrEqual(10);
      await expect(thumbnail).toBeInViewport();
      await expect(neighbour).toBeInViewport();
      const initialThumbnail = await thumbnail.boundingBox();
      const thumbnailAngle = await thumbnail.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).getPropertyValue("--creative-rotation")),
      );
      const neighbourPosition = () =>
        neighbour.evaluate((element) => {
          const card = element.getBoundingClientRect();
          const track = element.closest("[data-creative-cloud-item]").getBoundingClientRect();
          return { x: card.x - track.x, y: card.y - track.y };
        });
      const initialNeighbour = await neighbourPosition();

      if (mode === "on") {
        await thumbnail.hover({ position: { x: 40, y: 35 } });
        await expect
          .poll(() => thumbnail.evaluate((element) => getComputedStyle(element).transform))
          .toMatch(/matrix3d/);
        await thumbnail.evaluate(async (element) => {
          await Promise.allSettled(element.getAnimations().map(({ finished }) => finished));
        });
        expect((await thumbnail.boundingBox()).width).toBeLessThan(initialThumbnail.width * 1.15);
      }

      await thumbnail.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await expect
        .poll(async () => {
          const { x, y, width, height } = await preview.boundingBox();
          const viewport = page.viewportSize();
          return Math.hypot(
            x + width / 2 - viewport.width / 2,
            y + height / 2 - viewport.height / 2,
          );
        })
        .toBeLessThan(2);
      await expect
        .poll(async () => (await preview.boundingBox()).width)
        .toBeGreaterThan(initialThumbnail.width * 1.25);
      if (mode === "on") {
        await expect
          .poll(async () => {
            const { x, y } = await neighbourPosition();
            return Math.hypot(x - initialNeighbour.x, y - initialNeighbour.y);
          })
          .toBeGreaterThan(20);
      }

      await expect
        .poll(() =>
          gallery.locator("[data-creative-cloud-item]").evaluateAll(
            (items) =>
              items.filter((item) => {
                const { opacity, visibility } = getComputedStyle(item);
                if (opacity === "0" || visibility === "hidden") return false;
                const { left, right, top, bottom } = item.firstElementChild.getBoundingClientRect();
                return right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
              }).length,
          ),
        )
        .toBe(0);

      if (mode === "on") {
        await expect(glare).toHaveCount(1);
        const { width, height } = await preview.boundingBox();
        await preview.hover({ position: { x: width * 0.7, y: height * 0.7 } });
        await expect
          .poll(() => glare.evaluate((element) => Number(getComputedStyle(element).opacity)))
          .toBeGreaterThan(0);
        expect(Math.abs(thumbnailAngle)).toBeGreaterThan(0);
        await preview.click();
        const closingAngle = await frame.evaluate((element) => {
          const [animation] = element.getAnimations();
          animation.pause();
          animation.currentTime = animation.effect.getComputedTiming().endTime - 1;
          const transform = new DOMMatrixReadOnly(getComputedStyle(element).transform);
          animation.play();
          return (Math.atan2(transform.b, transform.a) * 180) / Math.PI;
        });
        expect(closingAngle).toBeCloseTo(thumbnailAngle, 1);
      } else {
        await expect(glare).toHaveCount(0);
        await page.keyboard.press("Escape");
      }
      await expect(dialog).toBeHidden();
      await expect(thumbnail).toBeFocused();
      await expect
        .poll(async () => {
          const { x, y } = await neighbourPosition();
          return Math.hypot(x - initialNeighbour.x, y - initialNeighbour.y);
        })
        .toBeLessThan(2);
    },
  );
}

test(
  "mobile creative preview stays open during a gesture and closes on tap",
  { tag: ["@gallery"] },
  async ({ page, isMobile }) => {
    test.skip(!isMobile, "Touch input is required");
    await setEffectsMode(page, "on");
    await page.goto("/#creatives");

    const thumbnail = page.locator("#creative-gallery").getByRole("button").first();
    const dialog = page.getByRole("dialog");
    const preview = dialog.locator("img");
    const title = await thumbnail.locator("img").getAttribute("alt");
    await thumbnail.tap();
    await expect(preview).toHaveAttribute("alt", title);
    await expect(dialog.locator(".js-tilt-glare")).toHaveCount(0);
    await expect
      .poll(async () => Math.round((await preview.boundingBox()).width))
      .toBe(page.viewportSize().width);

    await expect.poll(() => preview.evaluate((element) => element.getAnimations().length)).toBe(0);
    const pendingAnimations = await preview.evaluate((element) => {
      const touchStart = new Event("touchstart", { bubbles: true });
      Object.defineProperty(touchStart, "touches", { value: [{}, {}] });
      element.dispatchEvent(touchStart);
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      return element.getAnimations().length;
    });
    expect(pendingAnimations).toBe(0);
    await expect(dialog).toBeVisible();

    await preview.tap();
    await expect(dialog).toBeHidden();
  },
);

test(
  "mobile creative preview returns within the clipped gallery",
  { tag: ["@gallery"] },
  async ({ page, isMobile }) => {
    test.skip(!isMobile, "Touch input is required");
    await setEffectsMode(page, "on");
    await page.goto("/#creatives");
    await page.waitForLoadState("networkidle");

    const gallery = page.locator("#creative-gallery");
    const thumbnail = gallery.locator('[data-creative-cloud-item="2025-artem-y"] img');
    const dialog = page.getByRole("dialog");
    const preview = dialog.locator("img");

    await thumbnail.evaluate((element) => {
      const gallery = element.closest("#creative-gallery");
      const thumb = element.getBoundingClientRect();
      const galleryTop = gallery.getBoundingClientRect().top;
      gallery.style.setProperty(
        "--creative-reveal-height",
        `${thumb.top - galleryTop + thumb.height * 0.7}px`,
      );
      window.scrollTo(0, scrollY + gallery.getBoundingClientRect().bottom - innerHeight * 0.68);
    });
    const bounds = await thumbnail.boundingBox();
    const galleryBounds = await gallery.boundingBox();
    const bottom = galleryBounds.y + galleryBounds.height;
    expect(bounds.y).toBeGreaterThan(0);
    expect(bounds.y + bounds.height).toBeGreaterThan(bottom + 10);

    const x = bounds.x + bounds.width / 2;
    await page.touchscreen.tap(x, (bounds.y + bottom) / 2);
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((element) => element.getAnimations().length)).toBe(0);
    await preview.tap();

    const closing = await preview.evaluate(
      (element, { x, bottom }) => {
        const [animation] = element.getAnimations();
        animation.pause();
        animation.currentTime = animation.effect.getComputedTiming().endTime - 1;
        const above = document.elementFromPoint(x, bottom - 6) === element;
        const below = document.elementFromPoint(x, bottom + 6) === element;
        animation.play();
        return { above, below };
      },
      { x, bottom },
    );
    expect(closing).toEqual({ above: true, below: false });
    await expect(dialog).toBeHidden();
  },
);

test("mobile projects remain a vertical list", { tag: ["@projects"] }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#projects");
  const section = page.locator("#projects");

  await expect(section.locator("button[aria-expanded]")).toHaveCount(0);
  const headings = section.getByRole("heading", { level: 3 });
  await expect(headings).toHaveCount(3);
  await expect(headings.first()).toHaveAccessibleName("Varwin");
  await expect(section.locator("img")).toHaveCount(0);
  await expect
    .poll(() => section.evaluate((element) => element.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("mobile viewport keeps core controls working", { tag: ["@smoke"] }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const hero = page.locator("#hero");
  const heroHeading = hero.getByRole("heading", { name: /артем/i });
  const root = page.locator("html");

  await expect(hero).toBeVisible();
  await expect(heroHeading).toBeVisible();
  await expect(hero.locator("img")).toBeVisible();
  await expectRootLayoutFitsViewport(page);

  await page.getByRole("button", { name: "темная тема" }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");

  for (const sectionId of ["#projects", "#design", "#creatives", "#reviews", "#footer"]) {
    await page.locator(sectionId).scrollIntoViewIfNeeded();
    await expect(page.locator(sectionId)).toBeVisible();
  }

  await page.getByRole("button", { name: "светлая тема" }).click();
  await expect(root).toHaveAttribute("data-theme", "light");

  await page.getByRole("button", { name: "english" }).click();
  await expect(root).toHaveAttribute("lang", "en");
});

test("reduced motion disables enhanced effects", { tag: ["@effects"] }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  await expect(page.locator("html")).toHaveClass(/reduced-motion/);
  await expect(page.locator("html")).toHaveClass(/no-effects/);
  await expect(page.locator("html")).not.toHaveClass(/use-custom-cursor/);
  await expect(page.locator(".app-cursor")).toHaveCount(0);
  await expect(page.locator(".design-active")).toHaveCount(0);
  await expect(page.locator("#about [data-about-feature]").nth(0)).toContainText("2+");
  await expect(page.locator("#about [data-about-feature]").nth(1)).toContainText("10+");
  await expect(page.locator("#about [data-about-feature]").nth(2)).toContainText("50/50");

  await expectHeroParallaxToRemainStatic(page);

  await expectVideoEffectsMode(page, false);
});

test(
  "unavailable WebGL keeps Hero static and Design in its desktop grid",
  { tag: ["@effects"] },
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockWebGl(page, "unavailable");
    await page.goto("/");

    const root = page.locator("html");
    await expect(root).toHaveClass(/no-effects/);

    await expectHeroParallaxToRemainStatic(page);

    const designMetrics = await page.locator("#design-inner").evaluate((element) => {
      const section = element.closest("#design");
      const nextSection = section?.nextElementSibling;
      const viewport = element.closest("#design-viewport");
      const bounds = element.getBoundingClientRect();
      const viewportStyles = viewport ? getComputedStyle(viewport) : null;

      return {
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        left: bounds.left,
        right: bounds.right,
        height: bounds.height,
        sectionBottom: section?.getBoundingClientRect().bottom,
        nextSectionTop: nextSection?.getBoundingClientRect().top,
        viewportHeight: window.innerHeight,
        viewportPaddingTop: viewportStyles ? parseFloat(viewportStyles.paddingTop) : 0,
        viewportPaddingBottom: viewportStyles ? parseFloat(viewportStyles.paddingBottom) : 0,
        cards: Array.from(element.querySelectorAll("[data-design-name]")).map((card) => {
          const cardBounds = card.getBoundingClientRect();

          return {
            left: cardBounds.left,
            right: cardBounds.right,
            top: cardBounds.top,
            width: cardBounds.width,
            height: cardBounds.height,
          };
        }),
      };
    });
    expect(designMetrics.scrollWidth).toBeLessThanOrEqual(designMetrics.clientWidth + 1);
    expect(designMetrics.height).toBeGreaterThan(0);
    expect(designMetrics.nextSectionTop).toBeGreaterThanOrEqual(designMetrics.sectionBottom - 1);
    expect(designMetrics.cards.length).toBeGreaterThan(1);
    expect(new Set(designMetrics.cards.map((card) => card.left)).size).toBeGreaterThan(1);
    expect(new Set(designMetrics.cards.map((card) => card.top)).size).toBeGreaterThan(1);
    const rowTops = [...new Set(designMetrics.cards.map((card) => card.top))].sort(
      (first, second) => first - second,
    );
    expect(rowTops.length).toBeGreaterThan(2);
    expect(rowTops[2] - rowTops[0]).toBeCloseTo(
      designMetrics.viewportHeight -
        designMetrics.viewportPaddingTop -
        designMetrics.viewportPaddingBottom,
      0,
    );
    expect(
      designMetrics.cards.every(
        (card) =>
          card.width > 0 &&
          card.height > 0 &&
          card.left >= designMetrics.left - 1 &&
          card.right <= designMetrics.right + 1,
      ),
    ).toBe(true);
    await expectVideoEffectsMode(page, false);
  },
);

test(
  "manual effects mode overrides browser capability detection",
  { tag: ["@effects"] },
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockWebGl(page, "unavailable");
    await setEffectsMode(page, "on");
    await page.goto("/");

    const root = page.locator("html");
    await expect(root).toHaveClass(/(?:^|\s)effects(?:\s|$)/);
    await expect(root).toHaveAttribute("data-effects-mode", "on");

    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    const designLayout = await page.locator("#design-inner").evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const columnRights = new Map();

      for (const child of element.children) {
        const childBounds = child.getBoundingClientRect();
        columnRights.set(Math.round(childBounds.left), childBounds.right);
      }

      return {
        right: bounds.right,
        firstFourColumnRights: Array.from(columnRights.values()).slice(0, 4),
      };
    });

    expect(designLayout.firstFourColumnRights).toHaveLength(4);
    expect(
      designLayout.firstFourColumnRights.every((right) => right <= designLayout.right + 1),
    ).toBe(true);

    await expectVideoEffectsMode(page, true);
  },
);

test(
  "manual effects mode enables parallax during section navigation",
  { tag: ["@effects", "@navigation"] },
  async ({ page, isMobile }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockWebGl(page, "unavailable");
    await setEffectsMode(page, "on");
    await page.goto("/");

    await expect(page.locator("html")).toHaveClass(/(?:^|\s)effects(?:\s|$)/);
    await expect(page.locator("html")).toHaveAttribute("data-effects-mode", "on");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    const heroOffset = await readHeroParallaxOffset(page);
    const aboutButton = page
      .locator("[data-section-nav]")
      .getByRole("button", { name: "обо мне", exact: true });
    if (isMobile) {
      await aboutButton.tap();
    } else {
      await aboutButton.click();
    }
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#about");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    await expect.poll(() => readHeroParallaxOffset(page)).toBeGreaterThan(heroOffset + 100);
  },
);

test("manual effects off overrides available hardware", { tag: ["@effects"] }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockWebGl(page, "hardware");
  await setEffectsMode(page, "off");
  await page.goto("/");

  const root = page.locator("html");
  await expect(root).toHaveClass(/no-effects/);
  await expect(root).toHaveAttribute("data-effects-mode", "off");
  await expect(page.getByText(/Визуальные эффекты отключены/i)).toBeVisible();

  await expectHeroParallaxToRemainStatic(page);
  await expectVideoEffectsMode(page, false);
});

for (const scenario of [
  { name: "manual off", mode: "off", motion: "no-preference", hardware: "hardware" },
  { name: "reduced motion", mode: "auto", motion: "reduce", hardware: "hardware" },
  { name: "capability fallback", mode: "auto", motion: "no-preference", hardware: "unavailable" },
]) {
  test(
    `${scenario.name} uses instant section navigation`,
    { tag: ["@effects", "@navigation"] },
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: scenario.motion });
      await mockWebGl(page, scenario.hardware);
      await setEffectsMode(page, scenario.mode);
      await page.addInitScript(() => {
        const originalScrollTo = window.scrollTo;
        window.scrollTo = function (...args) {
          if (args[0] && typeof args[0] === "object") {
            window.__navigationScrollBehavior = args[0].behavior;
          }
          return originalScrollTo.apply(this, args);
        };
      });
      await page.goto("/", { waitUntil: "networkidle" });
      await expect(page.locator("html")).toHaveClass(/no-effects/);

      await page.locator("#projects").scrollIntoViewIfNeeded();
      await expect(page.locator("#scroll-to-top")).toBeEnabled();
      await page.locator('[data-section-nav] button[data-target="#about"]').click();
      await expect
        .poll(() => page.evaluate(() => window.__navigationScrollBehavior))
        .toBe("instant");
      await expect(page.locator("#about")).toBeInViewport();

      await page.locator("#scroll-to-top").click();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      expect(await page.evaluate(() => window.__navigationScrollBehavior)).toBe("instant");
    },
  );
}

test(
  "explicit effects on enables the cursor even with a reduced-motion preference",
  { tag: ["@effects"] },
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setEffectsMode(page, "on");
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/(?:^|\s)effects(?:\s|$)/);
    const hasFinePointer = await page.evaluate(() => matchMedia("(pointer: fine)").matches);
    await expect(page.locator(".app-cursor")).toHaveCount(hasFinePointer ? 1 : 0);
  },
);

for (const scenario of [
  {
    initialMode: "auto",
    targetMode: "off",
    action: "выключить эффекты",
    nextAction: "включить эффекты",
  },
  {
    initialMode: "off",
    targetMode: "on",
    action: "включить эффекты",
    nextAction: "выключить эффекты",
  },
]) {
  test(
    `effects control saves ${scenario.targetMode} and preserves the section position`,
    { tag: ["@effects"] },
    async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await mockWebGl(page, "hardware");
      if (scenario.initialMode !== "auto")
        await seedEffectsMode(page, baseURL, scenario.initialMode);
      await page.goto("/", { waitUntil: "domcontentloaded" });

      const root = page.locator("html");
      await expect(root).toHaveAttribute("data-effects-mode", scenario.initialMode);
      await expect(page.getByRole("button", { name: scenario.action })).toBeVisible();
      const designSection = page.locator("#design");
      await scrollToSectionMiddle(designSection);

      await Promise.all([
        page.waitForNavigation({ waitUntil: "domcontentloaded" }),
        page.getByRole("button", { name: scenario.action }).click(),
      ]);

      await expect(root).toHaveAttribute("data-effects-mode", scenario.targetMode);
      await expect(page.getByRole("button", { name: scenario.nextAction })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => readSectionVisualProgress(designSection)).toBeCloseTo(0.5, 1);
    },
  );
}

test(
  "reloading a saved effects mode preserves the section position",
  { tag: ["@effects"] },
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockWebGl(page, "hardware");
    await seedEffectsMode(page, baseURL, "on");
    await page.goto("/");

    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-effects-mode", "on");
    const designSection = page.locator("#design");
    await scrollToSectionMiddle(designSection);

    await page.reload();

    await expect(root).toHaveAttribute("data-effects-mode", "on");
    await expect(page.getByRole("button", { name: "выключить эффекты" })).toBeVisible();
    await expect.poll(() => readSectionVisualProgress(designSection)).toBeCloseTo(0.5, 1);
  },
);

test(
  "production serves responsive images, automatic overlays, WOFF2 and small favicons",
  { tag: ["@media"] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const hero = page.locator("#hero img");
    await expect
      .poll(() => hero.evaluate((element) => element.currentSrc))
      .toMatch(/\.avif(?:[?#]|$)/);
    await expect(hero).toHaveAttribute("src", /\.webp(?:[?#]|$)/);
    await expect(page.locator('#hero picture source[type="image/avif"]')).toHaveCount(1);
    await expect(page.locator('#hero picture source[type="image/webp"]')).toHaveCount(1);
    const resources = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((entry) => entry.name),
    );
    expect(resources.some((url) => url.includes(".woff2"))).toBe(true);
    expect(resources.some((url) => /\.ttf(?:[?#]|$)/.test(url))).toBe(false);
    const favicon = await page.locator('link[rel="icon"]').getAttribute("href");
    const dimensions = await page.evaluate(async (url) => {
      const response = await fetch(url);
      const bitmap = await createImageBitmap(await response.blob());
      const result = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return result;
    }, favicon);
    expect(dimensions).toEqual({ width: 64, height: 64 });

    // Ordinary SVG-image imports use the same automatic production conversion.
    await setEffectsMode(page, "on");
    await page.reload();
    const overlays = page.locator("#hero svg image");
    await expect(overlays).toHaveCount(5);
    for (const overlay of await overlays.all()) {
      const href = await overlay.getAttribute("href");
      expect(href).toMatch(/\.avif$/);
      const response = await page.request.get(href);
      expect(response.ok()).toBe(true);
      expect(response.headers()["content-type"]).toMatch(/^image\/(?:avif|webp)/);
      const loaded = await page.evaluate(async (url) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
      }, href);
      expect(loaded.width).toBeGreaterThan(0);
      expect(loaded.height).toBeGreaterThan(0);
      // SVG can intentionally display the raster at a different size.
      const displayWidth = Number(await overlay.getAttribute("width"));
      const displayHeight = Number(await overlay.getAttribute("height"));
      expect(displayWidth).toBeGreaterThan(0);
      expect(displayHeight).toBeGreaterThan(0);
      expect(loaded.width / loaded.height).toBeCloseTo(displayWidth / displayHeight, 2);
    }
  },
);

test(
  "AVIF errors recover to WebP for the hero and SVG overlays",
  { tag: ["@media"] },
  async ({ page }) => {
    await setEffectsMode(page, "on");
    await page.route(/\.avif(?:[?#]|$)/, (route) => route.abort());
    await page.goto("/");
    const hero = page.locator("#hero img");
    await expect.poll(() => hero.evaluate((image) => image.currentSrc)).toMatch(/\.webp(?:[?#]|$)/);
    await expect
      .poll(() => hero.evaluate((image) => image.complete && image.naturalWidth > 0))
      .toBe(true);
    const overlays = page.locator("#hero svg image");
    await expect(overlays).toHaveCount(5);
    for (const overlay of await overlays.all()) {
      await expect(overlay).toHaveAttribute("href", /\.webp(?:[?#]|$)/);
      const href = await overlay.getAttribute("href");
      expect((await page.request.get(href)).ok()).toBe(true);
    }
  },
);

test(
  "desktop effects follow viewport changes without duplicate cursors or glare",
  { tag: ["@effects"] },
  async ({ page, isMobile }) => {
    test.skip(isMobile, "A fine pointer is required for the desktop cursor");
    await setEffectsMode(page, "on");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.locator(".app-cursor")).toHaveCount(1);
    const card = page.locator(".vanilla-tilt-creatives").first();
    await expect(card.locator(".js-tilt-glare")).toHaveCount(1);
    for (let i = 0; i < 2; i++) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator(".app-cursor")).toHaveCount(0);
      await expect(page.locator(".js-tilt-glare")).toHaveCount(0);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(page.locator(".app-cursor")).toHaveCount(1);
      await expect(card.locator(".js-tilt-glare")).toHaveCount(1);
    }
  },
);

test(
  "automatic video pauses outside the viewport and respects a manual pause",
  { tag: ["@media"] },
  async ({ page }) => {
    await setEffectsMode(page, "on");
    await page.goto("/");
    await expectVideoEffectsMode(page, true);
    const video = page.locator("video");
    for (let cycle = 0; cycle < 2; cycle++) {
      await scrollVideoOutOfView(video);
      await expectVideoPaused(video);
      await expectVideoEffectsMode(page, true);
    }
    await video.evaluate((element) => element.pause());
    await expectVideoPaused(video);
    await scrollVideoOutOfView(video);
    await scrollVideoIntoView(video);
    await expectVideoPaused(video);
    await video.evaluate((element) => {
      // WebKit on Linux can keep the play promise pending while presenting frames.
      void element.play().catch((error) => {
        window.__portHeavenMediaDiagnostics.playErrors.push({
          name: error.name,
          message: error.message,
        });
      });
    });
    await expectVideoPlaying(video);
    expect(await page.evaluate(() => window.__portHeavenMediaDiagnostics.playErrors)).toEqual([]);
  },
);

test(
  "one failed optional module does not disable unrelated effects",
  { tag: ["@effects", "@gallery"] },
  async ({ page, isMobile }) => {
    test.skip(isMobile, "A fine pointer is required for the desktop cursor");
    await setEffectsMode(page, "on");
    let blockedRequests = 0;
    await page.route("**/creative-parallax.*.js", (route) => {
      blockedRequests += 1;
      return route.abort();
    });
    await page.goto("/");
    await expect.poll(() => blockedRequests).toBeGreaterThan(0);
    await expect(page.locator(".app-cursor")).toHaveCount(1);
    await expectVideoEffectsMode(page, true);
  },
);

test.describe("browser language", () => {
  test.use({ locale: "en-GB" });

  test(
    "gallery and review images follow the active locale",
    { tag: ["@locale"] },
    async ({ page }) => {
      await page.goto("/#creatives");
      const gallery = page.locator("#creative-gallery");
      const reviews = page.locator("#reviews picture img:not([data-reviews-background])");
      for (const messages of [en, ru]) {
        await expect(gallery.locator("button img")).toHaveCount(
          Object.keys(messages.creative).length,
        );
        for (const [id, entry] of Object.entries(messages.creative)) {
          const button = gallery.locator(`[data-creative-cloud-item="${id}"] button`);
          await expect(button.locator("img")).toHaveAttribute(
            "alt",
            typograf.execute(entry.alt ?? ""),
          );
          await expect(button).toHaveAccessibleName(/\S/);
        }
        await expect
          .poll(() => reviews.evaluateAll((images) => images.map((image) => image.alt)))
          .toEqual(
            expect.arrayContaining(
              Object.values(messages.review).map(({ alt }) => typograf.execute(alt ?? "")),
            ),
          );
        if (messages === en) await page.getByRole("button", { name: "русский" }).click();
      }
    },
  );

  test("manual language survives a reload", { tag: ["@locale"] }, async ({ page }) => {
    await page.goto("/");
    const html = page.locator("html");
    await expect(html).toHaveAttribute("lang", "en");
    await page.getByRole("button", { name: "русский" }).click();
    await expect(html).toHaveAttribute("lang", "ru");
    await page.reload();
    await expect(page.getByRole("button", { name: "english" })).toBeVisible();
    await expect(html).toHaveAttribute("lang", "ru");
  });

  for (const [languages, expected] of [
    [["de-DE", "en-US", "ru"], "en"],
    [["it", "fr"], "ru"],
  ]) {
    test(
      `language list ${languages.join(",")} resolves to ${expected}`,
      { tag: ["@locale"] },
      async ({ page }) => {
        await page.addInitScript((languages) => {
          Object.defineProperty(navigator, "languages", { get: () => languages });
        }, languages);
        await page.goto("/");
        await expect(
          page.getByRole("button", { name: expected === "ru" ? "english" : "русский" }),
        ).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("lang", expected);
        expect(await page.evaluate(() => localStorage.getItem("locale"))).toBeNull();
      },
    );
  }
});
