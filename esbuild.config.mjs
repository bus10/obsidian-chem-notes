import esbuild from "esbuild";
const prod = process.argv[2] === "production";
await esbuild.build({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
	format: "cjs",
	target: "es2020",
	outfile: "main.js",
	minify: prod,
	sourcemap: prod ? false : "inline",
	logLevel: "info",
});
