// Bundles the action into one ESM file, dist/index.mjs, which action.yml runs on node24.
// The .mjs extension makes it ESM on its own, without relying on package.json.
// The bundle is committed (a JavaScript action runs straight from the repository) and
// CI rebuilds it and fails if the committed copy differs from the source.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  legalComments: "external",
  // Some CommonJS dependencies call require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: "info",
});
