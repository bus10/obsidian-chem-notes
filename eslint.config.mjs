// Lints with the same rules Obsidian's community plugin scanner uses.
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
	globalIgnores(["node_modules", "main.js", "esbuild.config.mjs", "version-bump.mjs", "stylelint.config.mjs", "scripts"]),
	...obsidianmd.configs.recommended,
	{
		// The directory's scanner reports setCssProps/setCssStyles with real CSS
		// properties even when the value is computed, which the published rule
		// allows. Be as strict here: only custom properties (--name) may be set.
		files: ["src/**/*.ts"],
		rules: {
			"no-restricted-syntax": [
				"error",
				{
					selector:
						"CallExpression[callee.property.name=/^setCss(Props|Styles)$/] > ObjectExpression > Property:not([key.value=/^--/])",
					message: "Set only CSS custom properties (--name) here and use them from styles.css; the community directory flags other properties.",
				},
				{
					selector: "AssignmentExpression[left.object.property.name='style']",
					message: "Don't assign element.style; use a CSS class or a custom property via setCssProps.",
				},
			],
		},
	},
	{
		languageOptions: {
			parserOptions: {
				projectService: {
					allowDefaultProject: ["eslint.config.*"],
				},
			},
		},
	},
]);
