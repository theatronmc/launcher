import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import boundaries from "eslint-plugin-boundaries";
import checkFile from "eslint-plugin-check-file";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const RENDERER_LAYERS = [
  "renderer-assets",
  "renderer-components",
  "renderer-config",
  "renderer-hooks",
  "renderer-i18n",
  "renderer-lib",
  "renderer-stores",
  "renderer-styles",
  "renderer-types",
  "renderer-utils",
];
const MAIN_ELEMENTS = ["main-app", "main-domain", "main-platform"];

const RELATIVE_IMPORT = {
  regex: "^\\.\\.?(/|$)",
  message:
    "Use the launcher/ (src), launcher-test/ (test) or launcher-scripts/ (scripts) alias instead of a relative import.",
};

const element = (type, pattern, capture) => ({
  type,
  pattern,
  partialMatch: false,
  ...(capture && { capture }),
});

const allow = (from, to) => ({
  from: { element: { types: from } },
  allow: { to: { element: { types: to } } },
});

const sameFeature = {
  type: "renderer-feature",
  captured: { feature: "{{ from.element.captured.feature }}" },
};
const sameDomain = {
  type: "main-domain",
  captured: { domain: "{{ from.element.captured.domain }}" },
};

/*
 * The main-process domain graph, acyclic: every domain imports itself, platform and shared, plus
 * the domains listed here. A collaborator that would need another edge is injected by main/app.
 */
const MAIN_DOMAIN_EDGES = {
  account: ["instance"],
  "local-servers": ["instance", "paper", "sharing"],
};
const domainEdges = Object.entries(MAIN_DOMAIN_EDGES).map(([from, to]) => ({
  from: { element: { type: "main-domain", captured: { domain: from } } },
  allow: { to: { element: { type: "main-domain", captured: { domain: to } } } },
  message: `${from} may also import ${to.join(", ")}.`,
}));

const SOURCE_FILES = ["src/**/*.{ts,tsx}", "test/**/*.ts", "scripts/**/*.ts"];

export default defineConfig(
  { ignores: ["dist", "release", "coverage", "node_modules", "**/*.gen.ts"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended, tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/renderer/**/*.{ts,tsx}"],
    extends: [
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      jsxA11y.flatConfigs.recommended,
    ],
    plugins: { react },
    languageOptions: { globals: globals.browser },
    settings: { react: { version: "detect" } },
    rules: {
      "react/no-multi-comp": ["error", { ignoreStateless: false }],
    },
  },
  {
    files: ["src/preload/**/*.ts"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: SOURCE_FILES,
    ignores: ["src/**/*.test.{ts,tsx}", "src/renderer/testing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            RELATIVE_IMPORT,
            {
              regex: "^launcher/renderer/testing/",
              message: "Test helpers are imported by tests only.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/**/*.test.{ts,tsx}",
      "src/renderer/testing/**",
      "test/**/*.ts",
      "scripts/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", { patterns: [RELATIVE_IMPORT] }],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "test/**/*.ts"],
    plugins: { "check-file": checkFile },
    rules: {
      "check-file/filename-naming-convention": [
        "error",
        { "**/*.{ts,tsx}": "KEBAB_CASE" },
        { ignoreMiddleExtensions: true },
      ],
      "check-file/folder-naming-convention": [
        "error",
        { "src/**": "KEBAB_CASE", "test/**": "KEBAB_CASE" },
      ],
      "check-file/no-index": "error",
    },
  },
  {
    files: ["scripts/**/*.ts", "*.config.ts"],
    plugins: { "check-file": checkFile },
    rules: {
      "check-file/filename-naming-convention": [
        "error",
        { "**/*.{ts,tsx}": "KEBAB_CASE" },
        { ignoreMiddleExtensions: true },
      ],
    },
  },
  {
    files: SOURCE_FILES,
    plugins: { boundaries },
    settings: {
      "import/resolver": {
        typescript: { alwaysTryTypes: true, project: "./tsconfig.json" },
      },
      "boundaries/elements": [
        element("shared", "src/shared"),
        element("preload", "src/preload"),
        element("main-app", "src/main/app"),
        element("main-platform", "src/main/platform"),
        element("main-domain", "src/main/!(app|platform)", ["domain"]),
        element("renderer-app", "src/renderer/app"),
        element(
          "renderer-feature",
          "src/renderer/features/*/@(api|assets|components|hooks|stores|types|utils)",
          ["feature", "folder"],
        ),
        element("renderer-assets", "src/renderer/assets"),
        element("renderer-components", "src/renderer/components"),
        element("renderer-config", "src/renderer/config"),
        element("renderer-hooks", "src/renderer/hooks"),
        element("renderer-i18n", "src/renderer/i18n"),
        element("renderer-lib", "src/renderer/lib"),
        element("renderer-stores", "src/renderer/stores"),
        element("renderer-styles", "src/renderer/styles"),
        element("renderer-types", "src/renderer/types"),
        element("renderer-utils", "src/renderer/utils"),
        element("renderer-testing", "src/renderer/testing"),
        element("test", "test"),
        element("scripts", "scripts"),
      ],
      "boundaries/files": [
        { pattern: "src/renderer/main.tsx", category: "renderer-entry" },
        { pattern: "src/renderer/*.d.ts", category: "ambient" },
      ],
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          policies: [
            allow(["shared"], ["shared"]),
            allow(["preload"], ["preload", "shared"]),

            allow(["main-platform"], ["main-platform", "shared"]),
            allow(["main-app"], [...MAIN_ELEMENTS, "shared"]),
            {
              from: { element: { types: ["main-domain"] } },
              allow: {
                to: { element: { types: ["main-platform", "shared"] } },
              },
            },
            {
              from: { element: { types: ["main-domain"] } },
              allow: { to: { element: sameDomain } },
              message:
                "A main domain imports only itself, main/platform, shared and the domains MAIN_DOMAIN_EDGES lists for it.",
            },
            ...domainEdges,

            allow(
              ["renderer-app"],
              [
                "renderer-app",
                "renderer-feature",
                ...RENDERER_LAYERS,
                "shared",
              ],
            ),
            allow(["renderer-feature"], [...RENDERER_LAYERS, "shared"]),
            {
              from: { element: { types: ["renderer-feature"] } },
              allow: { to: { element: sameFeature } },
              message: "A feature imports only itself and the shared layers.",
            },
            allow(RENDERER_LAYERS, [...RENDERER_LAYERS, "shared"]),
            allow(
              ["renderer-feature", ...RENDERER_LAYERS],
              ["renderer-testing"],
            ),
            allow(
              ["renderer-testing"],
              ["renderer-feature", ...RENDERER_LAYERS, "shared"],
            ),
            {
              from: { file: { categories: "renderer-entry" } },
              allow: {
                to: {
                  element: {
                    types: ["renderer-app", ...RENDERER_LAYERS, "shared"],
                  },
                },
              },
            },

            allow(
              ["test"],
              [
                "test",
                "shared",
                "preload",
                ...MAIN_ELEMENTS,
                "renderer-app",
                "renderer-feature",
                "renderer-testing",
                ...RENDERER_LAYERS,
              ],
            ),
            allow(["scripts"], ["scripts", ...MAIN_ELEMENTS, "shared"]),
          ],
        },
      ],
      "boundaries/no-unknown-files": "error",
    },
  },
);
