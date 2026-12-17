// Fails if the plugin's version numbers disagree. Obsidian installs the
// release whose tag matches manifest.json, and uses versions.json to find a
// version that works on older apps, so these have to line up.
import { readFileSync } from "fs";

const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const manifest = read("manifest.json");
const pkg = read("package.json");
const lock = read("package-lock.json");
const versions = read("versions.json");

const problems = [];
const v = manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(v)) problems.push(`manifest.json version "${v}" isn't x.y.z`);
if (pkg.version !== v) problems.push(`package.json is ${pkg.version}, manifest.json is ${v}`);
if (lock.version !== v || lock.packages?.[""]?.version !== v)
	problems.push(`package-lock.json is ${lock.version}, manifest.json is ${v} (run npm install)`);
if (!(v in versions)) problems.push(`versions.json has no entry for ${v}`);
else if (versions[v] !== manifest.minAppVersion)
	problems.push(`versions.json says ${v} needs Obsidian ${versions[v]}, manifest.json says ${manifest.minAppVersion}`);

if (problems.length) {
	console.error("Version check failed:\n- " + problems.join("\n- "));
	process.exit(1);
}
console.log(`Versions agree: ${v} (Obsidian ${manifest.minAppVersion}+)`);
