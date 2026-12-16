import {execFileSync} from "node:child_process";
import {
	accessSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
	rmSync, writeFileSync,
} from "node:fs";
import {dirname, join, resolve} from "node:path";

const manifest = JSON.parse(readFileSync("system/system.json", "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
	throw new Error("Use a numeric major.minor.patch version in system/system.json");
}
const tag = `release-${manifest.version}`;
const releases = `${manifest.url}/releases`;
if (manifest.id !== "fallout" || manifest.manifest !== `${releases}/latest/download/system.json`) {
	throw new Error("Check the Fallout system ID and release manifest URL");
}
// The update URL stays stable. Each published manifest downloads its own build.
manifest.download = `${releases}/download/${tag}/fallout.zip`;
const output = resolve("scratch", tag);
mkdirSync(output, {recursive: true});
const stage = mkdtempSync(join(output, "stage-"));
try {
	const files = ["assets", "css", "i18n", "packs", "templates", "fallout-compiled.mjs", "template.json"];
	for (const file of files) {
		cpSync(join("system", file), join(stage, file), {recursive: true});
	}
	for (const file of ["LICENSE.txt", "README.md"]) {
		copyFileSync(file, join(stage, file));
		files.push(file);
	}
	for (const path of [...manifest.esmodules, ...manifest.styles,
		...manifest.languages.map(lang => lang.path), ...manifest.packs.map(pack => pack.path + "/CURRENT")]) {
		accessSync(join(stage, path));
	}
	writeFileSync(join(stage, "system.json"), JSON.stringify(manifest, null, "\t") + "\n");
	files.push("system.json");
	const windows = process.platform === "win32";
	const args = windows ? ["-a", "-cf", "fallout.zip"] : ["-qr", "fallout.zip"];
	execFileSync(windows ? "tar.exe" : "zip", [...args, ...files], {cwd: stage});
	for (const file of ["fallout.zip", "system.json"]) {
		renameSync(join(stage, file), join(output, file));
	}
	console.log(`Release files ready in ${output}`);
}
finally {
	if (dirname(stage) === output) {
		rmSync(stage, {recursive: true, force: true});
	}
}
