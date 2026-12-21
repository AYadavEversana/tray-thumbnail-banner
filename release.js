/*
 * Release ISI: promotes an ISI's PENDING folder to APPROVED (the “Delete
 * APPROVED, rename PENDING with APPROVED” part of 04 release approved for
 * use.docx) and does the file edits that go with it. The Banner Share,
 * SharePoint, Creatopy and Banner_Templates steps stay manual.
 */
(function () {
	"use strict";

	var $ = function (id) { return document.getElementById(id); };
	var state = { handle: null, scan: null, base: "", pend: null, appr: null, tree: null, busy: false };

	function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]; }); }

	function todayStr() { var d = new Date(); return (d.getMonth() + 1) + "." + d.getDate() + "." + d.getFullYear(); }

	function cmpVer(a, b) {
		var x = String(a || "").split(".").map(Number), y = String(b || "").split(".").map(Number);
		for (var i = 0; i < Math.max(x.length, y.length); i++) {
			var d = (x[i] || 0) - (y[i] || 0);
			if (d) return d < 0 ? -1 : 1;
		}
		return 0;
	}

	function parseReviewers(text) {
		return String(text || "").split(/[\n,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
	}

	// status:"pending" -> "approved" and date:"" -> the approval date, keeping the file's quote style.
	function patchConfig(text, date) {
		var out = text, hit = { status: false, date: false };
		out = out.replace(/(\bstatus\s*:\s*)(["'])pending\2/, function (m, a, q) { hit.status = true; return a + q + "approved" + q; });
		out = out.replace(/(\bdate\s*:\s*)(["'])[^"']*\2/, function (m, a, q) { hit.date = true; return a + q + date + q; });
		return { text: out, ok: hit.status && hit.date };
	}

	var ROW_RE = /<tr\b[^>]*class\s*=\s*['"]data['"][^>]*>[\s\S]*?<\/tr>/gi;

	function cellRe(name) { return new RegExp("(<td\\b[^>]*data\\s*=\\s*['\"]" + name + "['\"][^>]*>)([\\s\\S]*?)(</td>)", "i"); }

	function cellText(row, name) {
		var m = cellRe(name).exec(row);
		return m ? m[2].replace(/<[^>]*>/g, "").trim() : null;
	}

	// Fills the first history row that has no approval date yet.
	function patchHistory(html, info) {
		var done = false, version = "";
		var out = html.replace(ROW_RE, function (row) {
			if (done || cellText(row, "date approved") !== "") return row;
			done = true;
			version = cellText(row, "isi version") || info.version;
			var r = row.replace(cellRe("date approved"), function (m, a, b, c) { return a + info.date + c; });
			r = r.replace(cellRe("isi version"), function (m, a, b, c) { return a + version + c; });
			var items = info.reviewers.map(function (n) { return "\t\t\t\t<li>" + esc(n) + "</li>"; }).join("\n");
			r = r.replace(cellRe("reviewers"), function (m, a, b, c) {
				return a + "\n\t\t\t<ul>\n" + items + "\n\t\t\t</ul>\n\t\t" + c;
			});
			return r;
		});
		// No undated row: accept a row the user already filled in for this version and leave it as is
		if (!done) {
			var rows = html.match(ROW_RE) || [];
			if (rows.some(function (r) { return cellText(r, "isi version") === info.version; })) return { text: html, ok: true, version: info.version, prefilled: true };
		}
		return { text: out, ok: done, version: version };
	}

	function historyState(html, ver) {
		var rows = html.match(ROW_RE) || [];
		var blank = rows.filter(function (r) { return cellText(r, "date approved") === ""; });
		var filled = ver ? rows.filter(function (r) { return cellText(r, "isi version") === ver && cellText(r, "date approved") !== ""; }) : [];
		return { rows: rows.length, blank: blank.length, filled: filled.length, version: blank.length ? cellText(blank[0], "isi version") : null };
	}

	var BRIEF = "TheBrief zip/";
	var td = new TextDecoder("utf-8");
	var te = new TextEncoder();

	async function readTree(dir, prefix, out) {
		for await (var h of dir.values()) {
			if (h.name === ".DS_Store") continue;
			if (h.kind === "directory") {
				out.push({ path: prefix + h.name + "/", dir: true, mtime: 0 });
				await readTree(h, prefix + h.name + "/", out);
			} else {
				var f = await h.getFile();
				out.push({ path: prefix + h.name, bytes: new Uint8Array(await f.arrayBuffer()), mtime: f.lastModified });
			}
		}
		return out;
	}

	async function dirAt(root, parts, create) {
		var d = root;
		for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
		return d;
	}

	async function writeTree(dir, files) {
		for (var i = 0; i < files.length; i++) {
			var e = files[i], parts = e.path.split("/");
			if (e.dir) { await dirAt(dir, parts.filter(Boolean), true); continue; }
			var name = parts.pop();
			var d = await dirAt(dir, parts, true);
			var fh = await d.getFileHandle(name, { create: true });
			var w = await fh.createWritable();
			try { await w.write(e.bytes); } finally { await w.close(); }
		}
	}

	async function clientsDir(root) {
		return root.name === "clients" ? root : root.getDirectoryHandle("clients");
	}

	function find(tree, path) {
		for (var i = 0; i < tree.length; i++) if (tree[i].path === path) return tree[i];
		return null;
	}

	function sibling(key, status) { return key.replace(/\/[^/]+$/, "/" + status); }

	// Every check returns { level: ok|warn|fail, text }.
	function runChecks(ctx) {
		var c = [], id = ctx.id, ver = ctx.version;
		var cfg = find(ctx.tree, "config.js"), hist = find(ctx.tree, "history.htm"), isi = find(ctx.tree, "isiText.js");
		if (!isi || !ver) c.push({ level: "fail", text: "isiText.js has no isiVer – can't tell the version being released." });
		else c.push({ level: "ok", text: "Pending version is " + ver + "." });

		if (ctx.apprVersion) {
			var cmp = cmpVer(ver, ctx.apprVersion);
			if (cmp > 0) c.push({ level: "ok", text: "Newer than the approved version (" + ctx.apprVersion + ")." });
			else c.push({ level: "warn", text: "Pending " + ver + " is not newer than approved " + ctx.apprVersion + "." });
		} else c.push({ level: "ok", text: "First release – there is no APPROVED folder to replace." });

		if (!cfg) c.push({ level: "fail", text: "config.js is missing." });
		else if (!patchConfig(td.decode(cfg.bytes), "x").ok) c.push({ level: "fail", text: "config.js doesn't have status:\"pending\" and a date field to update." });
		else c.push({ level: "ok", text: "config.js will be set to “approved” with the date." });

		if (!hist) c.push({ level: "fail", text: "history.htm is missing." });
		else {
			var hs = historyState(td.decode(hist.bytes), ver);
			if (!hs.blank && hs.filled) c.push({ level: "ok", text: "history.htm already has a dated row for v" + ver + " – it will be kept as you wrote it (date and reviewers are not overwritten)." });
			else if (!hs.blank) c.push({ level: "fail", text: "history.htm has no undated row to approve – add the row for this version first." });
			else {
				c.push({ level: "ok", text: "history.htm has the undated row to fill in." });
				if (hs.blank > 1) c.push({ level: "warn", text: "history.htm has " + hs.blank + " undated rows; only the first is filled." });
				if (hs.version && ver && hs.version !== ver) c.push({ level: "fail", text: "The undated history row says v" + hs.version + " but isiText.js says v" + ver + "." });
			}
		}

		var txt = find(ctx.tree, id + ".txt");
		c.push(txt ? { level: "ok", text: "Dev notes " + id + ".txt present." } : { level: "warn", text: "Dev notes " + id + ".txt not found in the folder." });

		var zipDir = "TheBrief zip/";
		var need = ["ISI_v." + ver + ".txt"];
		var missing = need.filter(function (n) { return !find(ctx.tree, zipDir + n); });
		if (!ctx.tree.some(function (e) { return e.path === zipDir; })) c.push({ level: "warn", text: "No “TheBrief zip” folder." });
		else if (missing.length) c.push({ level: "warn", text: "“TheBrief zip” is missing: " + missing.join(", ") + " (names must carry v" + ver + ")." });
		else c.push({ level: "ok", text: "“TheBrief zip” files carry v" + ver + "; " + id + "_v." + ver + ".zip will be rebuilt from them." });

		var stale = ctx.tree.filter(function (e) {
			return e.path.indexOf(zipDir) === 0 && /_v\.\d+(\.\d+)+/.test(e.path) && e.path.indexOf("_v." + ver + ".") < 0;
		});
		if (stale.length) c.push({ level: "warn", text: stale.length + " file(s) in “TheBrief zip” carry another version, e.g. " + stale[0].path.slice(zipDir.length) + "." });
		return c;
	}

	function buildFinal(ctx, form) {
		var files = [];
		var res = { files: files, errors: [] };
		ctx.tree.forEach(function (e) {
			if (!e.dir && e.path.indexOf("/") < 0 && /\.zip$/i.test(e.path)) return; // old approved.zip / pending.zip
			files.push(e);
		});
		files = res.files = files.map(function (e) {
			if (e.path === "config.js") {
				var p = patchConfig(td.decode(e.bytes), form.date);
				if (!p.ok) res.errors.push("config.js");
				return { path: e.path, bytes: te.encode(p.text), mtime: Date.now() };
			}
			if (e.path === "history.htm") {
				var h = patchHistory(td.decode(e.bytes), { date: form.date, version: ctx.version, reviewers: form.reviewers });
				if (!h.ok) res.errors.push("history.htm");
				return { path: e.path, bytes: te.encode(h.text), mtime: Date.now() };
			}
			return e;
		});
		return res;
	}

	// Everything that will end up in APPROVED, built in memory.
	async function prepare(ctx, form) {
		var built = buildFinal(ctx, form);
		if (built.errors.length) throw new Error("Couldn't update " + built.errors.join(" and ") + ".");
		var zip = await ZipBuilder.build(built.files.filter(function (e) { return !e.dir && !/^TheBrief zip\//.test(e.path) && !/^[^/]+\.txt$/i.test(e.path); }).map(function (e) {
			return { name: e.path, bytes: e.bytes, mtime: e.mtime };
		}));
		var files = built.files.concat([{ path: "approved.zip", bytes: new Uint8Array(await zip.arrayBuffer()), mtime: Date.now() }]);

		var innerName = ctx.id + "_v." + ctx.version + ".zip";
		var inner = built.files.filter(function (e) { return !e.dir && /^TheBrief zip\/[^/]+$/.test(e.path) && !/\.zip$/i.test(e.path); });
		if (inner.length) {
			var iz = await ZipBuilder.build(inner.map(function (e) { return { name: e.path.slice(BRIEF.length), bytes: e.bytes, mtime: e.mtime }; }));
			files = files.filter(function (e) { return e.path !== BRIEF + innerName; });
			files.push({ path: BRIEF + innerName, bytes: new Uint8Array(await iz.arrayBuffer()), mtime: Date.now() });
		}
		return { files: files, inner: inner, innerName: innerName };
	}

	function sameBytes(a, b) {
		if (a.length !== b.length) return false;
		for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
		return true;
	}

	// Compares the current APPROVED folder with what a release would leave there.
	async function dryRun(ctx, form) {
		var prep = await prepare(ctx, form);
		var clients = await clientsDir(state.handle);
		var old = [];
		if (ctx.apprKey) old = await readTree(await dirAt(clients, ctx.apprKey.split("/"), false), "", []);
		var oldBy = {};
		old.forEach(function (e) { if (!e.dir) oldBy[e.path] = e; });
		var out = { added: [], changed: [], removed: [], same: 0 };
		prep.files.forEach(function (e) {
			if (e.dir) return;
			var o = oldBy[e.path];
			if (!o) out.added.push(e.path);
			else if (!sameBytes(o.bytes, e.bytes)) out.changed.push(e.path);
			else out.same++;
			delete oldBy[e.path];
		});
		out.removed = Object.keys(oldBy);
		return out;
	}

	function downloadBlob(blob, name) {
		var a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		a.download = name;
		document.body.appendChild(a);
		a.click();
		setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
	}

	// A zip of both folders as they are right now, so a release can be undone without git.
	async function backup(ctx, parent) {
		var entries = [];
		var add = function (tree, prefix) {
			tree.forEach(function (e) { if (!e.dir) entries.push({ name: prefix + e.path, bytes: e.bytes, mtime: e.mtime }); });
		};
		add(ctx.tree, "pending/");
		if (ctx.apprKey) add(await readTree(await parent.getDirectoryHandle("approved"), "", []), "approved/");
		return { blob: await ZipBuilder.build(entries), name: ctx.id + "_before_release_v." + ctx.version + ".zip", files: entries.length };
	}

	async function release(ctx, form, log, opts) {
		var prep = await prepare(ctx, form), files = prep.files, inner = prep.inner, innerName = prep.innerName;

		var clients = await clientsDir(state.handle);
		var parent = await dirAt(clients, ctx.base.split("/"), false);

		if (opts && opts.backup) {
			var bk = await backup(ctx, parent);
			downloadBlob(bk.blob, bk.name);
			log("Downloaded a backup of PENDING and APPROVED: " + bk.name + " (" + bk.files + " files).");
		}
		if (ctx.apprKey) {
			await parent.removeEntry("approved", { recursive: true });
			log("Deleted the old APPROVED folder.");
		}
		var appr = await parent.getDirectoryHandle("approved", { create: true });
		await writeTree(appr, files);
		log("Copied PENDING to APPROVED (" + files.filter(function (e) { return !e.dir; }).length + " files, plus a new approved.zip without .txt files and “TheBrief zip”).");
		if (inner.length) log("Zipped “TheBrief zip” files into " + BRIEF + innerName + " (" + inner.length + " files).");
		log("config.js → “approved”, " + form.date + ".");
		log("history.htm → v" + ctx.version + " approved " + form.date + ", reviewers: " + form.reviewers.join(", ") + ".");
		await parent.removeEntry("pending", { recursive: true });
		log("Removed the PENDING folder (it is now APPROVED).");
	}

	// Ticks the My Day release checklist items this page has just done.
	async function tickChecklist(ctx) {
		var key = ctx.base + "|release|" + ctx.version;
		var data = await chrome.storage.local.get("checklists");
		var store = data.checklists || {};
		var rec = store[key] || { done: {}, at: 0 };
		rec.done = rec.done || {};
		["p2", "p3", "k1"].forEach(function (id) { rec.done[id] = 1; });
		rec.at = Date.now();
		store[key] = rec;
		await chrome.storage.local.set({ checklists: store });
	}

	/* ---------------- Rehearsal and console version check ---------------- */
	var REH_KEY = "https://rehearsal.invalid/";
	var REH_MIME = { html: "text/html", htm: "text/html" };

	function rehKey(path) { return REH_KEY + path.split("/").map(encodeURIComponent).join("/"); }

	// Extension pages can't run inline or remote scripts, so every page is rewritten
	// to external local scripts, and the console hook is injected first.
	async function rewriteHtml(text, name, put, remote) {
		var doc = new DOMParser().parseFromString(text, "text/html");
		var scripts = Array.prototype.slice.call(doc.querySelectorAll("script"));
		for (var i = 0; i < scripts.length; i++) {
			var sc = scripts[i], type = (sc.getAttribute("type") || "").toLowerCase();
			if (type && !/javascript|ecmascript/.test(type)) continue;
			var src = sc.getAttribute("src");
			if (!src) {
				var p = "__inline/" + name.replace(/[^\w]+/g, "_") + "_" + i + ".js";
				await put(p, te.encode(sc.textContent), "text/javascript");
				sc.textContent = "";
				sc.setAttribute("src", "/__rehearsal/" + p);
			} else if (/^(https?:)?\/\//.test(src)) {
				var url = src.indexOf("//") === 0 ? "https:" + src : src;
				if (!remote[url]) {
					try {
						var r = await fetch(url);
						if (!r.ok) throw new Error(r.status);
						var rp = "__remote/" + Object.keys(remote).length + ".js";
						await put(rp, new Uint8Array(await r.arrayBuffer()), "text/javascript");
						remote[url] = "/__rehearsal/" + rp;
					} catch (e) { remote[url] = ""; }
				}
				if (remote[url]) { sc.setAttribute("src", remote[url]); sc.removeAttribute("integrity"); sc.removeAttribute("crossorigin"); }
			}
		}
		var hook = doc.createElement("script");
		hook.setAttribute("src", "/rehearsal-hook.js");
		(doc.head || doc.documentElement).insertBefore(hook, (doc.head || doc.documentElement).firstChild);
		return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
	}

	// Puts the would-be APPROVED files where the service worker serves them from.
	async function stageRehearsal(files) {
		await caches.delete("rehearsal");
		var cache = await caches.open("rehearsal");
		var put = function (path, bytes, mime) {
			return cache.put(rehKey(path), new Response(bytes, { headers: { "Content-Type": mime || "application/octet-stream" } }));
		};
		var remote = {}, count = 0;
		for (var i = 0; i < files.length; i++) {
			var e = files[i];
			if (e.dir || /\.zip$/i.test(e.path)) continue;
			var ext = (e.path.split(".").pop() || "").toLowerCase();
			if (REH_MIME[ext]) await put(e.path, te.encode(await rewriteHtml(td.decode(e.bytes), e.path, put, remote)), REH_MIME[ext]);
			else await put(e.path, e.bytes);
			count++;
		}
		var failed = Object.keys(remote).filter(function (u) { return !remote[u]; });
		return { files: count, failedRemote: failed };
	}

	var VER = "(\\d+(?:\\.\\d+)+)";
	// Version numbers a preview printed, from its console and its visible text.
	function versionsSeen(entry) {
		var found = [];
		entry.console.forEach(function (l) {
			var m = new RegExp("new ISI\\(\\) v\\.\\s*[\\d.]+\\s+(\\S+?)_" + VER + "\\s*$").exec(l.text);
			if (m) found.push({ src: "console", id: m[1], ver: m[2] });
		});
		var t = entry.dom || "";
		var m1 = new RegExp("version:\\s*" + VER, "i").exec(t); if (m1) found.push({ src: "page", ver: m1[1] });
		var m2 = new RegExp("\\bID:\\s*(\\S+)\\s+v\\.\\s*" + VER, "i").exec(t); if (m2) found.push({ src: "page", id: m2[1], ver: m2[2] });
		var m3 = new RegExp("TheBrief:\\s*(\\S+)\\s*~\\s*v\\.\\s*" + VER).exec(t); if (m3) found.push({ src: "page", id: m3[1], ver: m3[2] });
		return found;
	}

	function evaluatePreview(entry, ctx) {
		var seen = versionsSeen(entry), bad = seen.filter(function (f) { return f.ver !== ctx.version || (f.id && f.id.toUpperCase() !== ctx.id.toUpperCase()); });
		// CSP / eval blocks are limits of the extension sandbox, not problems in the ISI
		var errs = entry.console.filter(function (l) { return l.level === "error" && !/Blocked by CSP|Content Security Policy|Eval error/i.test(l.text); });
		if (!entry.loaded) return { level: "fail", text: entry.name + ": the page didn't finish loading." };
		if (bad.length) return { level: "fail", text: entry.name + ": shows " + bad.map(function (f) { return (f.id ? f.id + " " : "") + "v" + f.ver; }).join(", ") + " but the release is v" + ctx.version + "." };
		if (!seen.length) return { level: "warn", text: entry.name + ": no version was printed – check it by hand." };
		var tail = errs.length ? " (" + errs.length + " console error" + (errs.length === 1 ? "" : "s") + " – see the console output)" : "";
		return { level: errs.length ? "warn" : "ok", text: entry.name + ": shows v" + ctx.version + " (" + seen.length + " place" + (seen.length === 1 ? "" : "s") + ")" + tail + "." };
	}

	function previewList(ctx) {
		var has = function (p) { return !!find(ctx.tree, p); };
		var list = [];
		if (has("index.html")) list.push({ name: "ISI viewer (index.html)", path: "index.html" });
		if (has("lib/toptobottomviewer/index.htm")) list.push({ name: "Screenshot preview", path: "lib/toptobottomviewer/index.htm?isiID=" + encodeURIComponent(ctx.id) + "&isiVer=" + encodeURIComponent(ctx.version) });
		if (has("TheBrief/index.htm")) list.push({ name: "Creatopy preview (TheBrief)", path: "TheBrief/index.htm?ver=" + encodeURIComponent(ctx.version) });
		return list;
	}

	async function rehearse(ctx, form, hooks) {
		var prep = await prepare(ctx, form);
		hooks.status("Staging " + prep.files.length + " files…");
		var staged = await stageRehearsal(prep.files);
		var previews = previewList(ctx);
		if (!previews.length) throw new Error("No index.html, screenshot preview or TheBrief page to rehearse.");
		var host = hooks.frames;
		host.textContent = "";
		var entries = previews.map(function (p) {
			var f = document.createElement("iframe");
			f.className = "rehFrame";
			f.title = p.name;
			host.appendChild(f);
			return { name: p.name, path: p.path, frame: f, console: [], dom: null, loaded: false };
		});
		var onMsg = function (ev) {
			var d = ev.data;
			if (!d || !d.__rehearsal) return;
			var entry = entries.filter(function (en) {
				for (var w = ev.source, n = 0; w && n < 10; n++, w = w.parent) { if (w === en.frame.contentWindow) return true; if (w === w.parent) break; }
				return false;
			})[0];
			if (!entry) return;
			if (d.kind === "console") entry.console.push({ level: d.level, text: d.text, from: d.from });
			else if (d.kind === "dom" && d.from === entry.path) { entry.dom = d.text; entry.loaded = true; }
		};
		window.addEventListener("message", onMsg);
		try {
			hooks.status("Running " + entries.length + " preview" + (entries.length === 1 ? "" : "s") + "…");
			var wait = entries.map(function (en) {
				return new Promise(function (res) {
					var t0 = Date.now(), iv = setInterval(function () {
						if (en.loaded || Date.now() - t0 > 20000) { clearInterval(iv); setTimeout(res, 1500); }
					}, 200);
				});
			});
			entries.forEach(function (en) { en.frame.src = chrome.runtime.getURL("__rehearsal/" + en.path); });
			await Promise.all(wait);
		} finally { window.removeEventListener("message", onMsg); }
		var checks = entries.map(function (en) { return evaluatePreview(en, ctx); });
		if (staged.failedRemote.length) checks.push({ level: "warn", text: "Couldn't download " + staged.failedRemote.length + " online script(s) (" + staged.failedRemote[0] + "…); the previews may be incomplete." });
		return { entries: entries, checks: checks, staged: staged };
	}

	function currentCtx() {
		var s = state, key = s.pendKey;
		var p = s.scan.isis[key], base = key.replace(/\/pending$/, "");
		var apprKey = base + "/approved";
		var a = s.scan.isis[apprKey];
		return {
			key: key, base: base, id: p.isiID, version: p.version, apprKey: a ? apprKey : null,
			apprVersion: a ? a.version : "", tree: s.tree
		};
	}

	async function onRehearse() {
		if (state.busy) return;
		var ctx = currentCtx(), form = readForm(), btn = $("rehBtn");
		state.busy = true; btn.disabled = true;
		$("rehChecks").innerHTML = ""; $("rehDetails").hidden = false; $("rehDetails").open = true;
		var status = function (t) { $("rehStatus").textContent = t; };
		try {
			var r = await rehearse(ctx, form, { status: status, frames: $("rehFrames") });
			$("rehChecks").innerHTML = r.checks.map(function (c) { return '<li class="' + c.level + '">' + esc(c.text) + "</li>"; }).join("");
			$("rehLog").textContent = r.entries.map(function (en) {
				return "── " + en.name + " ──\n" + (en.console.length ? en.console.map(function (l) { return "[" + l.level + "] " + l.text; }).join("\n") : "(no console output)");
			}).join("\n\n");
			$("rehOpen").innerHTML = r.entries.map(function (en) {
				return '<a href="' + esc(chrome.runtime.getURL("__rehearsal/" + en.path)) + '" target="_blank">Open ' + esc(en.name) + " in a tab</a>";
			}).join(" · ");
			var bad = r.checks.filter(function (c) { return c.level === "fail"; }).length;
			status(bad ? "Rehearsal found " + bad + " problem" + (bad === 1 ? "" : "s") + ". Nothing was written." : "Rehearsal finished. Nothing was written to your repo.");
		} catch (e) {
			status("Rehearsal failed: " + (e && e.message ? e.message : e));
		} finally { state.busy = false; btn.disabled = false; }
	}

	async function onDry() {
		var ctx = currentCtx(), form = readForm(), box = $("dry");
		box.hidden = false; box.textContent = "Comparing…";
		try {
			var r = await dryRun(ctx, form);
			var list = function (t, a) { return a.length ? "\n" + t + " (" + a.length + "):\n  " + a.slice(0, 40).join("\n  ") + (a.length > 40 ? "\n  … and " + (a.length - 40) + " more" : "") : ""; };
			box.textContent = "Compared with the current APPROVED folder – nothing was written. " + r.same + " files unchanged." +
				list("Changed", r.changed) + list("Added", r.added) + list("Removed", r.removed);
		} catch (e) { box.textContent = "Couldn't compare: " + (e && e.message ? e.message : e); }
	}

	function readForm() { return { date: $("date").value.trim(), reviewers: parseReviewers($("reviewers").value) }; }

	function renderPlan() {
		var ctx = currentCtx(), form = readForm(), checks = runChecks(ctx);
		var fails = checks.filter(function (c) { return c.level === "fail"; }).length;
		$("checks").innerHTML = checks.map(function (c) { return '<li class="' + c.level + '">' + esc(c.text) + "</li>"; }).join("");
		var problems = [];
		if (fails) problems.push("Fix the ⛔ checks first.");
		if (!/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(form.date)) problems.push("Enter the date as M.D.YYYY.");
		if (!form.reviewers.length) problems.push("Enter at least one reviewer.");
		var steps = [];
		if (ctx.apprKey) steps.push("Delete the APPROVED folder (v" + (ctx.apprVersion || "?") + ").");
		steps.push("Copy PENDING (v" + ctx.version + ") to APPROVED, then remove PENDING.");
		steps.push("Set config.js to “approved” with the date " + esc(form.date || "…") + ".");
		steps.push("Fill the history.htm row: date, version, reviewers" + (form.reviewers.length ? " (" + esc(form.reviewers.join(", ")) + ")" : "") + ".");
		steps.push("Rebuild approved.zip.");
		$("plan").innerHTML = steps.map(function (s) { return "<li>" + s + "</li>"; }).join("");
		$("go").disabled = !!problems.length || state.busy;
		$("dryBtn").disabled = !!problems.length || state.busy;
		$("dry").hidden = true;
		$("status").textContent = problems.join(" ");
	}

	async function loadIsi(key) {
		state.pendKey = key;
		$("doneCard").hidden = true;
		var p = state.scan.isis[key];
		var base = key.replace(/\/pending$/, "");
		$("isiInfo").textContent = p.client + (p.brand ? " · " + p.brand : "") + " · pending v" + p.version +
			(state.scan.isis[base + "/approved"] ? " · approved v" + state.scan.isis[base + "/approved"].version : " · not approved yet");
		var notice = $("notice");
		try {
			var perm = await state.handle.queryPermission({ mode: "read" });
			if (perm !== "granted") perm = await state.handle.requestPermission({ mode: "read" });
			if (perm !== "granted") throw new Error("Folder access wasn't granted.");
			var clients = await clientsDir(state.handle);
			var dir = await dirAt(clients, key.split("/"), false);
			state.tree = await readTree(dir, "", []);
			notice.hidden = true;
			["formCard", "checksCard", "planCard", "rehCard"].forEach(function (id) { $(id).hidden = false; });
			if (!$("date").value) $("date").value = todayStr();
			renderPlan();
		} catch (e) {
			notice.className = "notice err"; notice.hidden = false;
			notice.textContent = "Couldn't read the pending folder: " + (e && e.message ? e.message : e);
			["formCard", "checksCard", "planCard", "rehCard"].forEach(function (id) { $(id).hidden = true; });
		}
	}

	var MANUAL = [
		"Open index.html, the screenshot preview and the Creatopy preview; confirm the console shows the new version.",
		"Banner Share: archive the PENDING preview and upload the new approved.zip to APPROVED.",
		"“TheBrief zip”: HTML → .txt, function files present, screenshots still accurate; zip as ID.v.X.Y.Z.zip.",
		"Upload that zip to the SharePoint Creatopy ISI library (delete the old version).",
		"Creatopy: move the PENDING project to APPROVED (delete the old approved one).",
		"Banner_Templates repo: branch named date + hour + minute, copy isiText.js (as ID_###.js) and dev notes; commit with the ISI ID.",
		"Peer check or create the pull request; write the release up in the assignment card."
	];

	async function onRelease() {
		var ctx = currentCtx(), form = readForm();
		if (state.busy) return;
		if (!confirm("Release " + ctx.id + " v" + ctx.version + "?\n\nThis deletes the APPROVED folder and renames PENDING to APPROVED in your local repo.")) return;
		state.busy = true; $("go").disabled = true;
		var logEl = $("log"); logEl.innerHTML = "";
		var log = function (t) { var li = document.createElement("li"); li.textContent = t; logEl.appendChild(li); };
		try {
			// Needs to be asked for straight from the click so Chrome can prompt.
			if ((await state.handle.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error("Write access wasn't granted.");
			$("status").textContent = "Releasing…";
			await release(ctx, form, log, { backup: $("backup").checked });
			try { await tickChecklist(ctx); log("Ticked the matching items in the My Day release checklist."); } catch (e) { /* optional */ }
			$("doneName").textContent = ctx.id + " v" + ctx.version;
			$("manual").innerHTML = MANUAL.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("");
			["formCard", "checksCard", "planCard", "rehCard"].forEach(function (id) { $(id).hidden = true; });
			$("doneCard").hidden = false;
			await rescan(log);
		} catch (e) {
			$("status").textContent = "Release stopped: " + (e && e.message ? e.message : e) + " Check the folder (git status) before retrying.";
		} finally { state.busy = false; }
	}

	async function rescan(log) {
		try {
			var found = await IsiRepo.scanRepo(state.handle, function () {});
			var stored = await chrome.storage.local.get(["scan", "baseline", "pendingSince"]);
			var next = IsiRepo.nextScan(stored, found, state.handle.name, Date.now());
			await chrome.storage.local.set(next);
			state.scan = next.scan;
			fillSelect();
			log("Rescanned the repo so My Day and Mission Control are up to date.");
		} catch (e) { log("Release done, but the rescan failed – use Rescan in My Day."); }
	}

	function fillSelect() {
		var sel = $("isi"), keep = sel.value;
		var list = Object.keys(state.scan.isis).filter(function (k) { return state.scan.isis[k].status === "pending"; })
			.sort(function (a, b) { return state.scan.isis[a].isiID < state.scan.isis[b].isiID ? -1 : 1; });
		sel.innerHTML = '<option value="">Choose a pending ISI…</option>' + list.map(function (k) {
			var p = state.scan.isis[k];
			return '<option value="' + esc(k) + '">' + esc(p.isiID) + " – v" + esc(p.version) + " (" + esc(p.client) + ")</option>";
		}).join("");
		if (keep && list.indexOf(keep) >= 0) sel.value = keep;
	}

	async function init() {
		var data = await chrome.storage.local.get(["scan"]);
		state.scan = data.scan;
		try { state.handle = (await IsiRepo.idbGet("repo")) || null; } catch (e) { state.handle = null; }
		var notice = $("notice");
		if (!state.scan || !state.handle) {
			notice.hidden = false; notice.className = "notice";
			notice.innerHTML = "Connect your repo folder in <a href=\"myday.html\">My Day</a> first.";
			$("isi").disabled = true;
			return;
		}
		fillSelect();
		$("isi").addEventListener("change", function () {
			if (this.value) loadIsi(this.value);
			else ["formCard", "checksCard", "planCard", "rehCard", "doneCard"].forEach(function (id) { $(id).hidden = true; });
		});
		["date", "reviewers"].forEach(function (id) { $(id).addEventListener("input", renderPlan); });
		$("go").addEventListener("click", onRelease);
		$("dryBtn").addEventListener("click", onDry);
		$("rehBtn").addEventListener("click", onRehearse);
		var want = new URLSearchParams(location.search).get("isi");
		if (want && state.scan.isis[want + "/pending"]) { $("isi").value = want + "/pending"; loadIsi(want + "/pending"); }
	}

	window.__release = { rehearse: rehearse, stageRehearsal: stageRehearsal, versionsSeen: versionsSeen, patchConfig: patchConfig, patchHistory: patchHistory, historyState: historyState, cmpVer: cmpVer, state: state, loadIsi: loadIsi, init: init };
	init();
})();
