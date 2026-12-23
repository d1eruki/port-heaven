# Port Heaven

Personal portfolio showcasing frontend skills and experiments.

Version `9.36.14`.

## Stack

- Vue 3, Vite, Tailwind CSS v4 and PostCSS
- Vue I18n and Typograf for localization and typography
- GSAP and Vanilla Tilt for animation; VueUse, Reka UI, Number Flow and Fitty for UI utilities
- Iconify for icons; Prettier, ESLint and Playwright for development checks

## Admin content manifest

Use Node.js 26.x and npm 11.x. Before installing dependencies, set `NODE_AUTH_TOKEN` to a GitHub token with the `read:packages` scope. GitHub Actions uses its built-in repository token.

`node scripts/generate-content-manifest.mjs` uses the shared `@d1eruki/content-manifest` package to generate `content-manifest.json` from the Russian locale, existing project and review data, and the creative gallery images. Paths point to the original images in the repository. Existing edited values are carried forward by field key. Builds regenerate the manifest before Vite starts. Commit it with the source changes and run `npm run content` to refresh it separately.

The Vite build applies edited values from the manifest. The publication workflow decodes and re-encodes replacement images to remove embedded metadata before they are committed. It encrypts intermediate artifacts with the GitHub Actions secret `PUBLISH_ARTIFACT_KEY` (32 random bytes, as 64 lowercase hexadecimal characters). The admin publication workflow commits the manifest and replacement images together after the build succeeds, then deploys that same build to GitHub Pages.

The editor dispatches `publish-admin-content.yml` on `master`. Set the Actions variable `ADMIN_API_URL` to the Worker origin and match `PUBLISH_WORKFLOW_SECRET` to this repository and branch in the Worker's `PUBLISH_TARGETS`. Allow Actions to read the private package and publish to Pages. The workflow reports the deployment to the editor before scheduling Lighthouse. The audit checks both the content commit and the deployment ID.
