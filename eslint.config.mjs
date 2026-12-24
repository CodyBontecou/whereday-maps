// The rules Obsidian's plugin directory runs on every release.
import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";

export default tseslint.config(
	{ ignores: ["main.js", "node_modules/", "scripts/", "tests/", "examples/", "*.mjs"] },
	...obsidianmd.configs.recommended,
	{ files: ["src/**/*.ts"], languageOptions: { parserOptions: { project: "./tsconfig.json" } } },
);
