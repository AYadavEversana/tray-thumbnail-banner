/*
 * Builds the two packages into dist/:
 *   dist/developer  – everything (same as loading this folder)
 *   dist/designer   – tray / top-to-bottom thumbnail downloads only
 * and zips each one. Run: node build.js
 */
var fs = require("fs");
var path = require("path");
var cp = require("child_process");

var root = __dirname;
var dist = path.join(root, "dist");
var base = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

function rm(p) { cp.execFileSync("rm", ["-rf", p]); }
function copy(file, dir) {
	var to = path.join(dir, file);
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.copyFileSync(path.join(root, file), to);
}
function walk(dir, out) {
	fs.readdirSync(path.join(root, dir)).forEach(function (n) {
		var rel = dir + "/" + n;
		if (fs.statSync(path.join(root, rel)).isDirectory()) walk(rel, out); else out.push(rel);
	});
	return out;
}

var flavors = {
	developer: {
		name: "Tray Thumbnail Downloader – Developer",
		manifest: function (m) { m.name = this.name; return m; },
		files: function () {
			var f = fs.readdirSync(root).filter(function (n) { return /\.(js|html|css)$/.test(n) && n !== "build.js"; });
			return f.concat(walk("vendor", []));
		}
	},
	designer: {
		name: "Tray Thumbnail Downloader – Designer",
		manifest: function (m) {
			m.name = this.name;
			m.description = "Download the tray and top-to-bottom thumbnails from TheBrief viewer pages.";
			m.permissions = ["downloads"];
			m.background = { service_worker: "downloader.js" };
			m.action = { default_title: "Open a TheBrief toptobottomviewer page to download thumbnails" };
			return m;
		},
		files: function () { return ["downloader.js", "content.js"].concat(walk("vendor", [])); },
		flavorJs: 'window.__trayFlavor = "designer";\n',
		readme: "DESIGNER-INSTALL.md"
	}
};

rm(dist);
Object.keys(flavors).forEach(function (key) {
	var fl = flavors[key], dir = path.join(dist, key);
	fs.mkdirSync(dir, { recursive: true });
	fl.files().forEach(function (f) { copy(f, dir); });
	if (!fs.existsSync(path.join(dir, "flavor.js"))) fs.writeFileSync(path.join(dir, "flavor.js"), fl.flavorJs || fs.readFileSync(path.join(root, "flavor.js")));
	if (fl.readme) walk("flavors/images", []).forEach(function (f) {
		var to = path.join(dir, f.replace(/^flavors\//, ""));
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.copyFileSync(path.join(root, f), to);
	});
	if (fl.readme) fs.copyFileSync(path.join(root, "flavors", fl.readme), path.join(dir, fl.readme));
	var m = fl.manifest(JSON.parse(JSON.stringify(base)));
	fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m, null, "\t") + "\n");
	var zip = path.join(dist, "tray-thumbnails-" + key + "-v" + base.version + ".zip");
	cp.execFileSync("zip", ["-qr", zip, "."], { cwd: dir });
	console.log(key + ": " + dir + "  →  " + path.basename(zip));
});
