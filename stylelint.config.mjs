// CSS checks from the Obsidian community directory's review
// (stylelint-config-obsidianmd), without the purely stylistic rules of
// stylelint-config-standard, which the directory doesn't report.
import obsidian from "stylelint-config-obsidianmd";

// The directory checked this plugin's CSS against Obsidian 1.4.5 (an Electron
// in the mid-20s). Targeting Electron 25+ flags the same partly supported features.
const ELECTRON = "electron >= 25";

export default {
	plugins: obsidian.plugins,
	rules: {
		...obsidian.rules,
		"plugin/no-unsupported-browser-features": [
			true,
			{ ...obsidian.rules["plugin/no-unsupported-browser-features"][1], browsers: [ELECTRON] },
		],
	},
};
