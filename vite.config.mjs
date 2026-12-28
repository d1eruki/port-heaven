import { structurePlugin } from "@d1eruki/content-manifest/vite-plugin";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { optimizeMediaPlugin } from "./scripts/vite/optimize-media-plugin.mjs";
import { optimizeFontsPlugin } from "./scripts/vite/optimize-fonts-plugin.mjs";
import { typographLocalesPlugin } from "./scripts/vite/typograph-locales-plugin.mjs";
import { adminContentPlugin } from "./scripts/vite/admin-content-plugin.mjs";
import { creativeLayoutPlugin } from "./scripts/vite/creative-layout-plugin.mjs";

const require = createRequire(import.meta.url);
const tailwindDefaultTheme = require("tailwindcss/defaultTheme");
const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const privateIpv4 = /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/;
const virtualInterface =
  /^(?:utun|tun|tap|wg|tailscale|docker|veth|virbr|vmnet|vboxnet|br-|bridge)/i;

const devServerUrlsPlugin = () => ({
  name: "port-heaven-dev-server-urls",
  configureServer(server) {
    server.printUrls = () => {
      const { local, network, networkInterfaceNames } = server.resolvedUrls ?? {};
      const localUrl = local?.[0];
      const mobileUrl = network?.find(
        (url, index) =>
          privateIpv4.test(new URL(url).hostname) &&
          !virtualInterface.test(networkInterfaceNames?.[index] ?? ""),
      );

      if (localUrl) server.config.logger.info(`  ➜  Local:   ${localUrl}`);
      if (mobileUrl) server.config.logger.info(`  ➜  Mobile:  ${mobileUrl}`);
    };
  },
});

const relativeEntryAssetUrlsPlugin = () => ({
  name: "port-heaven-relative-entry-asset-urls",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => html.replace(/((?:src|href)=")\.\/(?=(?:script|style)\.)/g, "$1"),
  },
});

export default defineConfig({
  base: "./",
  plugins: [
    structurePlugin(),
    devServerUrlsPlugin(),
    creativeLayoutPlugin({
      layoutFile: path.join(projectRoot, "src/js/data/creative-layout.json"),
    }),
    adminContentPlugin({ root: projectRoot }),
    typographLocalesPlugin({ localesRoot: path.join(projectRoot, "src/locales") }),
    optimizeMediaPlugin({ assetsRoot: path.join(projectRoot, "src/assets") }),
    optimizeFontsPlugin({ fontsRoot: path.join(projectRoot, "src/assets/fonts") }),
    relativeEntryAssetUrlsPlugin(),
    vue(),
  ],
  define: {
    __TAILWIND_SCREENS__: JSON.stringify(tailwindDefaultTheme.screens),
    __VUE_OPTIONS_API__: JSON.stringify(false),
    __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: JSON.stringify(false),
  },
  server: {
    host: "0.0.0.0",
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    assetsInlineLimit: 0,
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        hashCharacters: "hex",
        entryFileNames: "script.[hash].js",
        chunkFileNames: "assets/[name].[hash].js",
        assetFileNames: ({ names }) =>
          names.some((name) => name.endsWith(".css"))
            ? "style.[hash][extname]"
            : "assets/[name].[hash][extname]",
      },
    },
  },
});
