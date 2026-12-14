/*
 * Shared repo helpers for the extension pages (My Day, Time Machine, Mission
 * Control): the saved folder handle (IndexedDB), history.htm parsing and the
 * read-only ISI scan of the connected Banners_TheBrief_ISIs folder.
 */
(function () {
	"use strict";

	var DAY = 86400000;
	var SKIP_DIR = /^(\.|node_modules$|lib$|TheBrief)/;

	function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }

	function idb() {
		return new Promise(function (res, rej) {
			var r = indexedDB.open("myday", 1);
			r.onupgradeneeded = function () { r.result.createObjectStore("kv"); };
			r.onsuccess = function () { res(r.result); };
			r.onerror = function () { rej(r.error); };
		});
	}
	function idbReq(mode, fn) {
		return idb().then(function (db) {
			return new Promise(function (res, rej) {
				var req = fn(db.transaction("kv", mode).objectStore("kv"));
				req.onsuccess = function () { res(req.result); };
				req.onerror = function () { rej(req.error); };
			});
		});
	}
	function idbGet(k) { return idbReq("readonly", function (s) { return s.get(k); }); }
	function idbSet(k, v) { return idbReq("readwrite", function (s) { return s.put(v, k); }); }

	function parseHistoryDate(str) {
		var m = /(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/.exec(str || "");
		if (!m) return 0;
		var a = +m[1], b = +m[2], y = +m[3];
		if (y < 100) y += 2000;
		// The repo mostly uses M.D.YYYY, but some histories use D.M.YYYY.
		var mon = a, day = b;
		if (a > 12 && b <= 12) { mon = b; day = a; }
		var d = new Date(y, mon - 1, day);
		if (d.getMonth() !== mon - 1 || d.getDate() !== day) return 0;
		// Ignore typo'd dates in the future.
		if (d.getTime() > Date.now() + DAY) return 0;
		return d.getTime();
	}

	function parseHistory(html) {
		var doc = new DOMParser().parseFromString(html, "text/html");
		var rows = doc.querySelectorAll("tr.data");
		var best = null, byVersion = {};
		Array.prototype.forEach.call(rows, function (tr) {
			var cell = function (name) {
				var c = tr.querySelector('td[data="' + name + '"]');
				return c ? c : null;
			};
			var dateCell = cell("date approved");
			var entry = {
				date: dateCell ? dateCell.textContent.trim() : "",
				version: cell("isi version") ? cell("isi version").textContent.trim() : "",
				changes: cell("changes") ? Array.prototype.map.call(cell("changes").querySelectorAll("li"), function (li) {
					return li.textContent.replace(/\s+/g, " ").trim();
				}).filter(Boolean) : []
			};
			entry.ts = parseHistoryDate(entry.date);
			if (!best || (entry.ts && entry.ts >= best.ts)) best = entry;
			if (entry.version) byVersion[entry.version] = byVersion[entry.version] || entry;
		});
		if (best) best.byVersion = byVersion;
		return best;
	}

	// Every dated row of a history.htm: { version, date, ts, changes[] }.
	function parseHistoryRows(html) {
		var doc = new DOMParser().parseFromString(html, "text/html");
		return Array.prototype.map.call(doc.querySelectorAll("tr.data"), function (tr) {
			var cell = function (name) { return tr.querySelector('td[data="' + name + '"]'); };
			var dateCell = cell("date approved"), ver = cell("isi version"), ch = cell("changes");
			var date = dateCell ? dateCell.textContent.trim() : "";
			return {
				version: ver ? ver.textContent.trim() : "", date: date, ts: parseHistoryDate(date),
				changes: ch ? Array.prototype.map.call(ch.querySelectorAll("li"), function (li) {
					return li.textContent.replace(/\s+/g, " ").trim();
				}).filter(Boolean) : []
			};
		});
	}

	function hasViewer(lib) {
		return lib.getDirectoryHandle("toptobottomviewer")
			.then(function (v) { return v.getFileHandle("index.htm"); })
			.then(function () { return true; }, function () { return false; });
	}

	async function readIsi(parts, files) {
		var info = {
			key: parts.join("/"),
			isiID: parts[parts.length - 2],
			client: parts.length > 2 ? parts[0] : "",
			brand: parts.length > 3 ? parts.slice(1, -2).join(" / ") : "",
			status: parts[parts.length - 1],
			version: "", files: [], mtime: 0, history: null
		};
		for (var i = 0; i < files.length; i++) {
			var fh = files[i];
			if (fh.name.charAt(0) === ".") continue;
			var f = await fh.getFile();
			info.files.push({ name: fh.name, mtime: f.lastModified });
			info.mtime = Math.max(info.mtime, f.lastModified);
			if (fh.name === "isiText.js") {
				var t = await f.text();
				var v = /\bisiVer\s*=\s*["']([^"']+)["']/.exec(t);
				var id = /\bisiID\s*=\s*["']([^"']+)["']/.exec(t);
				if (v) info.version = v[1];
				if (id) info.isiID = id[1];
			} else if (fh.name === "history.htm") {
				try { info.history = parseHistory(await f.text()); } catch (e) { /* ignore bad history */ }
			}
		}
		// Keep only the history row for the current version (if any) to keep storage small.
		if (info.history) {
			var cur = info.history.byVersion[info.version];
			delete info.history.byVersion;
			if (cur && cur !== info.history) info.currentHistory = { version: cur.version, changes: cur.changes };
		}
		return info;
	}

	async function scanRepo(root, onProgress) {
		var clients = root;
		if (root.name !== "clients") {
			try { clients = await root.getDirectoryHandle("clients"); }
			catch (e) { throw new Error("That folder has no “clients” folder. Pick your Banners_TheBrief_ISIs folder (or its clients folder)."); }
		}
		var isis = {};
		var count = 0;
		async function walk(dir, parts, depth) {
			if (depth > 8) return;
			var dirs = [], files = [];
			for await (var h of dir.values()) (h.kind === "directory" ? dirs : files).push(h);
			var lib = dirs.filter(function (d) { return d.name === "lib"; })[0];
			if (lib && parts.length >= 2 && await hasViewer(lib)) {
				var info = await readIsi(parts, files);
				isis[info.key] = info;
				onProgress(++count);
				return;
			}
			await Promise.all(dirs.filter(function (d) { return !SKIP_DIR.test(d.name); }).map(function (d) {
				return walk(d, parts.concat(d.name), depth + 1);
			}));
		}
		await walk(clients, [], 0);
		return isis;
	}

	// Works out the next stored scan state. Version bumps compare against the
	// last scan taken before today.
	function nextScan(stored, isis, rootName, now) {
		var prev = stored.scan;
		var baseline = stored.baseline || null;
		if (prev && prev.at < startOfDay(now)) {
			var versions = {};
			Object.keys(prev.isis).forEach(function (k) { versions[k] = prev.isis[k].version; });
			baseline = { at: prev.at, versions: versions };
		}
		return {
			scan: { at: now, root: rootName, isis: isis },
			baseline: baseline,
			pendingSince: updatePendingSince(isis, stored.pendingSince || {}, now)
		};
	}

	// Pending history has no approval date, so remember when each pending
	// version was first seen. On the first scan (or a new pending version) the
	// newest file time in the folder is the best estimate.
	function updatePendingSince(isis, old, now) {
		var next = {};
		Object.keys(isis).forEach(function (k) {
			var it = isis[k];
			if (it.status !== "pending") return;
			var prev = old[k];
			if (prev && prev.version === it.version) next[k] = prev;
			else next[k] = { at: Math.min(now, it.mtime || now), version: it.version };
		});
		return next;
	}

	window.IsiRepo = {
		idbGet: idbGet, idbSet: idbSet, parseHistoryDate: parseHistoryDate, parseHistory: parseHistory, parseHistoryRows: parseHistoryRows,
		scanRepo: scanRepo, nextScan: nextScan
	};
})();
