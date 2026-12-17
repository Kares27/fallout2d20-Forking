import {execFileSync} from "node:child_process";
import {
	accessSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
	rmSync, writeFileSync,
} from "node:fs";
import {dirname, join, resolve} from "node:path";

import gulp from "gulp";

import * as css from "./utils/css.mjs";
import * as lang from "./utils/lang.mjs";
import * as javascript from "./utils/javascript.mjs";
import * as packs from "./utils/packs.mjs";
import * as docs from "./utils/docs.mjs";

export default gulp.series(
	gulp.parallel(
		css.compile,
		lang.compile,
		javascript.lint,
		javascript.compile
	),

	gulp.parallel(
		css.watchUpdates,
		lang.watchUpdates,
		javascript.watchUpdates
	)
);

export const build = gulp.parallel(
	css.compile,
	lang.compile,
	javascript.lint,
	javascript.compile,
	packs.compile
);

export const clean = gulp.parallel(
	css.clean,
	lang.clean,
	packs.clean
);

export const compileCss = gulp.series(css.compile);
export const compileLang = gulp.series(lang.compile);
export const compileDocs = gulp.series(docs.compile);
export const compilePacks = gulp.series(packs.compile);
export const lintJs = gulp.series(javascript.lint);

function packageRelease(done) {
	const manifest = JSON.parse(readFileSync("system/system.json", "utf8"));
	if (!/^\d+\.\d+\.\d+f?$/.test(manifest.version)) {
		throw new Error("Expected major.minor.patch with optional f suffix in system/system.json");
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
	done();
}

export const release = gulp.series(docs.compile, build, packageRelease);
