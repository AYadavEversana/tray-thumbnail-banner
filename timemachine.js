/*
 * ISI Time Machine – every version of an ISI from the repo's git history:
 * a timeline, the tray PNGs from "TheBrief zip" (side by side, swipe, pixel
 * difference, blink) and a word-level diff of the ISI copy (ISI_v*.txt).
 * Reads .git directly through the folder connected in My Day (read-only).
 */
(function () {
	"use strict";

	var state = {
		root: null, git: null, commits: null, keys: [], scan: null,
		key: "", points: [], b: -1, a: -1, aPinned: false,
		mode: "side", textMode: "diff", image: "", playTimer: 0, blinkTimer: 0, token: 0, stageToken: 0, textToken: 0
	};
	var urls = [];

	function $(id) { return document.getElementById(id); }
	function el(tag, cls, text) {
		var e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text != null) e.textContent = text;
		return e;
	}
	function fmtDate(ts) {
		return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
	}
	function shortDate(ts) { return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" }); }
	function errText(err) { return err && err.message ? err.message : String(err); }

	/* ------------------------------ access ------------------------------ */
	function gate(text, btnText, onClick) {
		$("gate").hidden = false;
		$("app").hidden = true;
		$("gateText").textContent = text;
		var b = $("gateBtn");
		b.hidden = !btnText;
		b.textContent = btnText || "";
		b.onclick = onClick || null;
	}

	async function pickFolder() {
		try {
			var h = await window.showDirectoryPicker({ id: "isi-repo", mode: "read" });
			await window.IsiRepo.idbSet("repo", h);
			state.root = h;
			await openRepo();
		} catch (err) {
			if (err && err.name === "AbortError") return;
			gate("Couldn't open the folder: " + errText(err), "Choose folder…", pickFolder);
		}
	}

	async function connect() {
		try { state.root = (await window.IsiRepo.idbGet("repo")) || null; } catch (e) { state.root = null; }
		if (!state.root) {
			return gate("Connect your Banners_TheBrief_ISIs folder (the one with .git and clients). It's shared with My Day and read-only.",
				"Choose folder…", pickFolder);
		}
		var perm = await state.root.queryPermission({ mode: "read" });
		if (perm === "granted") return openRepo();
		gate("Allow read access to “" + state.root.name + "” to travel through its history.", "Allow access", async function () {
			if ((await state.root.requestPermission({ mode: "read" })) === "granted") openRepo();
		});
	}

	async function openRepo() {
		$("gate").hidden = true;
		$("loading").textContent = "Opening git history…";
		try {
			if (state.root.name === "clients") throw new Error("You connected the “clients” folder. Time Machine needs its parent (Banners_TheBrief_ISIs), which holds .git.");
			state.git = await window.GitRepo.open(state.root);
			// Agent checkpoint refs are noise; branches, remotes and tags tell the story.
			var refs = await state.git.refs({ exclude: /^refs\/(agents|stash)\b/ });
			state.commits = await state.git.commits(refs, function (n) { $("loading").textContent = "Reading commits… " + n; });
			await loadKeys();
			$("loading").textContent = "";
			$("app").hidden = false;
			var want = new URLSearchParams(location.search).get("key") || state.keys[0] || "";
			if (want) await selectIsi(want);
		} catch (err) {
			$("loading").textContent = "";
			gate(errText(err), "Choose another folder…", pickFolder);
		}
	}

	/* ------------------------------ ISI list ------------------------------ */
	async function loadKeys() {
		var data = await chrome.storage.local.get(["scan", "recent"]);
		state.scan = data.scan || null;
		var keys = state.scan ? Object.keys(state.scan.isis) : [];
		if (!keys.length) keys = await keysFromHead();
		var recent = (data.recent || []).map(function (r) { return r.key; });
		keys.sort(function (a, b) {
			var ra = recent.indexOf(a), rb = recent.indexOf(b);
			if (ra >= 0 || rb >= 0) return (ra < 0 ? 999 : ra) - (rb < 0 ? 999 : rb);
			return a.localeCompare(b);
		});
		state.keys = keys;
		var dl = $("isiList");
		dl.textContent = "";
		keys.forEach(function (k) {
			var o = document.createElement("option");
			o.value = k;
			var it = state.scan && state.scan.isis[k];
			o.label = it ? it.isiID + " · " + it.status + (it.version ? " · v" + it.version : "") : k;
			dl.appendChild(o);
		});
	}

	// Without a My Day scan, find ISI folders (those with isiText.js) in the latest commit.
	async function keysFromHead() {
		var git = state.git, out = [];
		var last = state.commits[state.commits.length - 1];
		if (!last) return out;
		var clients = await git.resolve(last.tree, "clients");
		async function walk(sha, parts) {
			if (parts.length > 6) return;
			var entries = await git.readTree(sha);
			if (entries.some(function (e) { return e.name === "isiText.js"; }) && parts.length >= 2) { out.push(parts.join("/")); return; }
			for (var i = 0; i < entries.length; i++) {
				var e = entries[i];
				if (e.dir && !/^(\.|lib$|TheBrief|node_modules$)/.test(e.name)) await walk(e.sha, parts.concat(e.name));
			}
		}
		if (clients) await walk(clients, []);
		return out;
	}

	function resolveKey(input) {
		var v = (input || "").trim();
		if (!v) return "";
		if (state.keys.indexOf(v) >= 0) return v;
		var low = v.toLowerCase();
		var hit = state.keys.filter(function (k) { return k.toLowerCase().indexOf(low) >= 0; });
		var exact = hit.filter(function (k) { return k.split("/").slice(-2, -1)[0].toLowerCase() === low; });
		return (exact[0] || hit[0] || "");
	}

	/* ------------------------------ timeline ------------------------------ */
	function versionOf(bytes) {
		var m = /\bisiVer\s*=\s*["']([^"']+)["']/.exec(new TextDecoder().decode(bytes));
		return m ? m[1] : "";
	}

	async function historyFor(bytes) {
		if (!bytes) return {};
		try {
			var html = new TextDecoder().decode(bytes);
			var best = window.IsiRepo.parseHistory(html);
			return (best && best.byVersion) || {};
		} catch (e) { return {}; }
	}

	async function buildPoints(key, onProgress) {
		var git = state.git, path = "clients/" + key;
		var points = [], seen = new Set();
		for (var i = 0; i < state.commits.length; i++) {
			var c = state.commits[i];
			var dir = await git.resolve(c.tree, path);
			if (!dir) continue;
			var isi = await git.resolve(dir, "isiText.js");
			var zip = await git.resolve(dir, "TheBrief zip");
			var hist = await git.resolve(dir, "history.htm");
			var id = isi + "|" + zip + "|" + hist;
			if (seen.has(id)) {
				var p0 = points.filter(function (p) { return p.id === id; })[0];
				if (p0) p0.commits++;
				continue;
			}
			seen.add(id);
			points.push({
				id: id, sha: c.sha, time: c.time, author: c.author, message: c.message, commits: 1,
				isiSha: isi, histSha: hist, files: zip ? await git.listFiles(zip) : {}, disk: null
			});
			if (onProgress && i % 20 === 0) onProgress(i, state.commits.length);
		}
		for (var j = 0; j < points.length; j++) {
			var p = points[j];
			p.version = p.isiSha ? versionOf(await git.blob(p.isiSha)) : "";
			p.history = await historyFor(p.histSha ? await git.blob(p.histSha) : null);
		}
		var work = await workingPoint(key);
		if (work) {
			var last = points[points.length - 1];
			if (last && last.isiSha === work.isiSha && last.histSha === work.histSha && sameFiles(last.files, work.files)) {
				last.isCurrent = true;
				last.disk = work.disk;
			} else {
				points.push(work);
			}
		}
		return points;
	}

	function sameFiles(a, b) {
		var ka = Object.keys(a), kb = Object.keys(b);
		return ka.length === kb.length && ka.every(function (k) { return a[k] === b[k]; });
	}

	async function getDir(root, parts) {
		var d = root;
		for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i]);
		return d;
	}

	// The ISI folder as it is on disk right now (may have uncommitted edits).
	async function workingPoint(key) {
		var dir;
		try { dir = await getDir(state.root, ["clients"].concat(key.split("/"))); } catch (e) { return null; }
		var Git = window.GitRepo;
		var p = { id: "working", working: true, isCurrent: true, sha: "", author: "", message: "", commits: 0, time: 0, files: {}, disk: {}, isiSha: "", histSha: "" };
		async function fileSha(h) {
			var f = await h.getFile();
			p.time = Math.max(p.time, f.lastModified);
			return Git.blobSha(new Uint8Array(await f.arrayBuffer()));
		}
		var isiBytes = null, histBytes = null;
		try {
			var ih = await dir.getFileHandle("isiText.js");
			isiBytes = new Uint8Array(await (await ih.getFile()).arrayBuffer());
			p.isiSha = await fileSha(ih);
		} catch (e) { /* no isiText.js */ }
		try {
			var hh = await dir.getFileHandle("history.htm");
			histBytes = new Uint8Array(await (await hh.getFile()).arrayBuffer());
			p.histSha = await fileSha(hh);
		} catch (e) { /* no history */ }
		async function walk(d, prefix) {
			for await (var h of d.values()) {
				if (h.name.charAt(0) === "." || /^(Thumbs\.db|desktop\.ini)$/i.test(h.name)) continue;
				if (h.kind === "directory") await walk(h, prefix + h.name + "/");
				else { p.files[prefix + h.name] = await fileSha(h); p.disk[prefix + h.name] = h; }
			}
		}
		try { await walk(await dir.getDirectoryHandle("TheBrief zip"), ""); } catch (e) { /* no TheBrief zip */ }
		p.version = isiBytes ? versionOf(isiBytes) : "";
		p.history = await historyFor(histBytes);
		p.time = p.time || Date.now();
		return p;
	}

	async function bytesOf(point, rel) {
		if (point.disk && point.disk[rel]) return new Uint8Array(await (await point.disk[rel].getFile()).arrayBuffer());
		return state.git.blob(point.files[rel]);
	}

	async function selectIsi(input) {
		var key = resolveKey(input);
		if (!key) { $("loading").textContent = "No ISI matches “" + input + "”."; return; }
		stopPlay();
		var token = ++state.token;
		state.key = key;
		$("isiInput").value = key;
		$("pathLabel").textContent = "clients/" + key;
		history.replaceState(null, "", "?key=" + encodeURIComponent(key));
		updateStatusToggle();
		$("loading").textContent = "Travelling through " + state.commits.length + " commits…";
		var t0 = performance.now();
		var points = await buildPoints(key, function (i, n) { $("loading").textContent = "Travelling… " + Math.round(i / n * 100) + "%"; });
		if (token !== state.token) return;
		state.points = points;
		$("loading").textContent = points.length ? "" : "No history for clients/" + key + " in this repo.";
		document.title = key.split("/").slice(-2).join(" ") + " – ISI Time Machine";
		state.aPinned = false;
		state.image = "";
		renderTimeline();
		select(points.length - 1);
		console.info("[Time Machine] " + key + ": " + points.length + " versions in " + Math.round(performance.now() - t0) + "ms");
	}

	function updateStatusToggle() {
		var status = state.key.split("/").pop();
		var base = state.key.replace(/\/(approved|pending)$/, "");
		Array.prototype.forEach.call(document.querySelectorAll("#statusToggle button"), function (b) {
			var k = base + "/" + b.dataset.status;
			b.classList.toggle("on", b.dataset.status === status);
			b.disabled = state.keys.indexOf(k) < 0 && b.dataset.status !== status;
		});
	}

	function pointLabel(p) {
		return (p.version ? "v" + p.version : "no version") + (p.working ? " · working folder" : "");
	}

	function renderTimeline() {
		var tl = $("timeline");
		tl.textContent = "";
		var pts = state.points;
		if (!pts.length) return;
		var track = el("div", "track");
		tl.appendChild(track);
		pts.forEach(function (p, i) {
			// Even spacing keeps close-together releases clickable; time still orders them.
			var left = pts.length === 1 ? 50 : 4 + (i / (pts.length - 1)) * 92;
			var node = el("button", "node" + (p.working ? " working" : "") + (bumpWarning(i) ? " warn" : ""));
			node.type = "button";
			node.style.left = left + "%";
			node.title = pointLabel(p) + "\n" + fmtDate(p.time) + (p.author ? " · " + p.author : "") + (p.message ? "\n" + p.message : "");
			node.appendChild(el("span", "dot"));
			node.appendChild(el("span", "ver", p.version ? "v" + p.version : "—"));
			node.appendChild(el("span", "date", p.working ? "now" : shortDate(p.time)));
			node.addEventListener("click", function (e) {
				if (e.shiftKey && i !== state.b) { state.a = i; state.aPinned = true; renderAll(); return; }
				stopPlay();
				select(i);
			});
			tl.appendChild(node);
		});
		var sel = $("baseSelect");
		sel.textContent = "";
		var auto = document.createElement("option");
		auto.value = "auto";
		auto.textContent = "previous version";
		sel.appendChild(auto);
		pts.forEach(function (p, i) {
			var o = document.createElement("option");
			o.value = String(i);
			o.textContent = pointLabel(p) + " – " + fmtDate(p.time);
			sel.appendChild(o);
		});
	}

	// The same isiVer as the previous point but different content.
	function bumpWarning(i) {
		var p = state.points[i], q = state.points[i - 1];
		if (!q || !p.version || p.version !== q.version) return false;
		return p.isiSha !== q.isiSha || txtSha(p) !== txtSha(q) || imageShas(p) !== imageShas(q);
	}
	// The ISI copy is saved as ISI_v….txt, all_v….txt, isi.v….txt or <ID>_v….txt.
	function txtKey(p) {
		var rank = function (k) {
			var name = k.split("/").pop();
			return (k.indexOf("/") >= 0 ? 10 : 0) + (/\.txt$/i.test(name) ? 0 : 5) + (/^isi/i.test(name) ? 0 : /^all/i.test(name) ? 1 : 2);
		};
		return Object.keys(p.files).filter(function (k) {
			return /\.(txt|html?)$/i.test(k) && !/(autoscroll|resize|readme|notice)[^/]*$/i.test(k);
		}).sort(function (a, b) { return rank(a) - rank(b) || a.localeCompare(b); })[0] || "";
	}
	function txtSha(p) { var k = txtKey(p); return k ? p.files[k] : ""; }
	function imageShas(p) {
		return Object.keys(p.files).filter(isImage).map(function (k) { return p.files[k]; }).sort().join(",");
	}
	function isImage(k) { return /\.(png|jpe?g|gif|webp)$/i.test(k); }

	function select(i) {
		if (i < 0 || i >= state.points.length) return;
		state.b = i;
		if (!state.aPinned) state.a = i - 1;
		renderAll();
	}

	function renderAll() {
		Array.prototype.forEach.call(document.querySelectorAll("#timeline .node"), function (n, i) {
			n.classList.toggle("on", i === state.b);
			n.classList.toggle("base", i === state.a);
		});
		$("baseSelect").value = state.aPinned ? String(state.a) : "auto";
		$("prevBtn").disabled = state.b <= 0;
		$("nextBtn").disabled = state.b >= state.points.length - 1;
		renderInfo();
		renderVisual();
		renderText();
	}

	/* ------------------------------ info card ------------------------------ */
	function renderInfo() {
		var box = $("info");
		box.textContent = "";
		var p = state.points[state.b], a = state.points[state.a];
		if (!p) return;
		var head = el("div", "infoHead");
		head.appendChild(el("div", "bigVer", p.version ? "v" + p.version : "no version"));
		var meta = el("div", "infoMeta");
		meta.appendChild(el("div", "when", (p.working ? "Working folder · last edit " : "") + fmtDate(p.time) +
			(p.author ? " · " + p.author : "")));
		if (p.message) meta.appendChild(el("div", "msg", "“" + p.message.split("\n")[0] + "”"));
		var tags = el("div", "tags");
		if (p.sha) tags.appendChild(el("code", "", p.sha.slice(0, 7)));
		if (p.commits > 1) tags.appendChild(el("span", "tag", p.commits + " commits"));
		if (p.isCurrent) tags.appendChild(el("span", "tag cur", p.working ? "uncommitted" : "= working folder"));
		if (bumpWarning(state.b)) tags.appendChild(el("span", "tag bad", "⚠ content changed without a version bump"));
		tags.appendChild(el("span", "tag", (state.b + 1) + " of " + state.points.length));
		meta.appendChild(tags);
		head.appendChild(meta);
		var cmp = el("div", "cmp");
		cmp.appendChild(el("div", "cmpLabel", a ? "compared with" : "first version"));
		if (a) cmp.appendChild(el("div", "cmpVer", (a.version ? "v" + a.version : "—") + " · " + shortDate(a.time)));
		cmp.appendChild(el("div", "cmpStats", ""));
		head.appendChild(cmp);
		box.appendChild(head);

		var notes = p.history[p.version];
		if (notes && notes.changes && notes.changes.length) {
			var h = el("div", "notes");
			h.appendChild(el("div", "notesHead", "history.htm – v" + p.version + (notes.date ? " · approved " + notes.date : " · not approved yet")));
			var ul = el("ul");
			notes.changes.forEach(function (c) { ul.appendChild(el("li", "", c)); });
			h.appendChild(ul);
			box.appendChild(h);
		}
	}

	function setCmpStats(text) {
		var s = document.querySelector("#info .cmpStats");
		if (s) s.textContent = text;
	}

	/* ------------------------------ images ------------------------------ */
	function normKey(rel) {
		return rel.replace(/[ ._-]*v[ ._]*\d+(?:[._]\d+)+(?=\.[a-z]+$)/i, "");
	}
	function baseName(k) { return k.split("/").pop(); }

	function imagePairs(a, b) {
		var bKeys = b ? Object.keys(b.files).filter(isImage) : [];
		var aKeys = a ? Object.keys(a.files).filter(isImage) : [];
		var aByNorm = {};
		aKeys.forEach(function (k) { aByNorm[normKey(k)] = k; });
		var used = {}, pairs = [];
		bKeys.forEach(function (k) {
			var n = normKey(k);
			var ak = aByNorm[n];
			if (!ak || used[ak]) {
				ak = aKeys.filter(function (x) { return !used[x] && baseName(normKey(x)) === baseName(n); })[0];
			}
			if (ak) used[ak] = 1;
			pairs.push({ key: n, a: ak || "", b: k, state: !ak ? "added" : a.files[ak] === b.files[k] ? "same" : "changed" });
		});
		aKeys.forEach(function (k) {
			if (!used[k]) pairs.push({ key: normKey(k), a: k, b: "", state: "removed" });
		});
		return pairs.sort(function (x, y) { return x.key.localeCompare(y.key); });
	}

	function renderVisual() {
		var a = state.points[state.a], b = state.points[state.b];
		var pairs = imagePairs(a, b);
		var chips = $("chips");
		chips.textContent = "";
		var counts = { changed: 0, added: 0, removed: 0, same: 0 };
		pairs.forEach(function (p) { counts[p.state]++; });
		if (!pairs.some(function (p) { return p.key === state.image; })) {
			var first = pairs.filter(function (p) { return p.state !== "same"; })[0] || pairs[0];
			state.image = first ? first.key : "";
		}
		pairs.forEach(function (p) {
			var c = el("button", "chip " + p.state + (p.key === state.image ? " on" : ""), p.key.replace(/\.png$/i, ""));
			c.type = "button";
			c.title = p.state + (p.a && p.b && p.a !== p.b ? "\n" + p.a + " → " + p.b : "\n" + (p.b || p.a));
			c.addEventListener("click", function () { state.image = p.key; renderVisual(); });
			chips.appendChild(c);
		});
		if (!pairs.length) chips.appendChild(el("span", "hint", "No tray images in “TheBrief zip” for this version."));
		var bits = [];
		if (a) {
			if (counts.changed) bits.push(counts.changed + " image" + (counts.changed > 1 ? "s" : "") + " changed");
			if (counts.added) bits.push(counts.added + " added");
			if (counts.removed) bits.push(counts.removed + " removed");
			if (!bits.length && pairs.length) bits.push("images identical");
		}
		state.imageSummary = bits.join(", ");
		updateCmpStats();
		Array.prototype.forEach.call(document.querySelectorAll("#modes button"), function (m) {
			m.classList.toggle("on", m.dataset.mode === state.mode);
		});
		var pair = pairs.filter(function (p) { return p.key === state.image; })[0];
		renderStage(pair, a, b);
	}

	function updateCmpStats() {
		setCmpStats([state.textSummary, state.imageSummary].filter(Boolean).join(" · "));
	}

	function freeUrls() {
		urls.forEach(function (u) { URL.revokeObjectURL(u); });
		urls = [];
		clearInterval(state.blinkTimer);
	}

	async function imgUrl(point, rel) {
		var bytes = await bytesOf(point, rel);
		var u = URL.createObjectURL(new Blob([bytes], { type: /\.jpe?g$/i.test(rel) ? "image/jpeg" : "image/png" }));
		urls.push(u);
		return u;
	}

	function figure(label, src) {
		var f = el("figure");
		if (src) {
			var img = el("img");
			img.src = src;
			f.appendChild(img);
		} else {
			f.appendChild(el("div", "missing", "not in this version"));
		}
		f.appendChild(el("figcaption", "", label));
		return f;
	}

	async function renderStage(pair, a, b) {
		var stage = $("stage");
		var token = ++state.stageToken;
		freeUrls();
		$("pixelStat").textContent = "";
		stage.textContent = "";
		if (!pair) return;
		var ua = pair.a ? await imgUrl(a, pair.a) : "";
		var ub = pair.b ? await imgUrl(b, pair.b) : "";
		if (token !== state.stageToken) return;
		var la = a ? pointLabel(a) + " · " + shortDate(a.time) : "", lb = pointLabel(b) + " · " + shortDate(b.time);
		var mode = state.mode;
		if (!ua || !ub) mode = "side";
		stage.className = "mode-" + mode;
		if (mode === "side") {
			if (a) stage.appendChild(figure(la, ua));
			stage.appendChild(figure(lb, ub));
		} else if (mode === "swipe") {
			var box = el("div", "swipe");
			var ia = el("img"); ia.src = ua;
			var top = el("div", "top");
			var ib = el("img"); ib.src = ub;
			top.appendChild(ib);
			var line = el("div", "line");
			box.appendChild(ia);
			box.appendChild(top);
			box.appendChild(line);
			var range = el("input");
			range.type = "range"; range.min = 0; range.max = 100; range.value = 50;
			var apply = function () {
				top.style.clipPath = "inset(0 0 0 " + range.value + "%)";
				line.style.left = range.value + "%";
			};
			range.addEventListener("input", apply);
			apply();
			stage.appendChild(box);
			stage.appendChild(range);
			stage.appendChild(el("div", "hint", "◀ " + la + "    |    " + lb + " ▶"));
		} else if (mode === "blink") {
			var bl = el("figure", "blink");
			var im = el("img"); im.src = ub;
			var cap = el("figcaption", "", lb);
			bl.appendChild(im);
			bl.appendChild(cap);
			stage.appendChild(bl);
			var showB = true;
			state.blinkTimer = setInterval(function () {
				showB = !showB;
				im.src = showB ? ub : ua;
				cap.textContent = showB ? lb : la;
				bl.classList.toggle("alt", !showB);
			}, 650);
		} else {
			var diff = await pixelDiff(ua, ub);
			if (token !== state.stageToken) return;
			var f = el("figure");
			f.appendChild(diff.canvas);
			f.appendChild(el("figcaption", "", "Changed pixels in magenta · " + la + " → " + lb));
			stage.appendChild(f);
			$("pixelStat").textContent = diff.changed === 0 ? "Pixel-identical." :
				(diff.pct < 0.01 ? "<0.01" : diff.pct.toFixed(2)) + "% of pixels changed" + (diff.sizeNote ? " · " + diff.sizeNote : "");
		}
	}

	function loadImg(src) {
		return new Promise(function (res, rej) {
			var i = new Image();
			i.onload = function () { res(i); };
			i.onerror = rej;
			i.src = src;
		});
	}

	async function pixelDiff(ua, ub) {
		var ia = await loadImg(ua), ib = await loadImg(ub);
		var w = Math.max(ia.naturalWidth, ib.naturalWidth), h = Math.max(ia.naturalHeight, ib.naturalHeight);
		function data(img) {
			var c = document.createElement("canvas");
			c.width = w; c.height = h;
			var ctx = c.getContext("2d");
			ctx.fillStyle = "#fff";
			ctx.fillRect(0, 0, w, h);
			ctx.drawImage(img, 0, 0);
			return ctx.getImageData(0, 0, w, h);
		}
		var da = data(ia), db = data(ib);
		var out = new ImageData(w, h), A = da.data, B = db.data, O = out.data, changed = 0;
		for (var i = 0; i < A.length; i += 4) {
			var d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
			if (d > 40) {
				changed++;
				O[i] = 255; O[i + 1] = 0; O[i + 2] = 140; O[i + 3] = 255;
			} else {
				var g = 200 + (0.3 * B[i] + 0.59 * B[i + 1] + 0.11 * B[i + 2]) * 0.2;
				O[i] = O[i + 1] = O[i + 2] = g; O[i + 3] = 255;
			}
		}
		var canvas = document.createElement("canvas");
		canvas.width = w; canvas.height = h;
		canvas.getContext("2d").putImageData(out, 0, 0);
		var sizeNote = ia.naturalWidth !== ib.naturalWidth || ia.naturalHeight !== ib.naturalHeight ?
			"size " + ia.naturalWidth + "×" + ia.naturalHeight + " → " + ib.naturalWidth + "×" + ib.naturalHeight : "";
		return { canvas: canvas, changed: changed, pct: changed / (w * h) * 100, sizeNote: sizeNote };
	}

	/* ------------------------------ ISI copy ------------------------------ */
	var BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|TR|TABLE|SECTION|ARTICLE|HEADER|FOOTER|BLOCKQUOTE)$/;

	function isiText(html) {
		var doc = new DOMParser().parseFromString(html, "text/html");
		var lines = [];
		var fields = [];
		var re = /\bvar\s+(project\w+)\s*=\s*(["'])((?:\\.|(?!\2).)*)\2/g, m;
		while ((m = re.exec(html))) {
			var tmp = doc.createElement("div");
			tmp.innerHTML = m[3];
			fields.push(m[1].replace(/^projectISI/, "") + ": " + tmp.textContent.replace(/\s+/g, " ").trim());
		}
		doc.querySelectorAll("script,style,noscript").forEach(function (n) { n.remove(); });
		var cur = "";
		function flush() { var t = cur.replace(/[ \t\u00a0]+/g, " ").trim(); if (t) lines.push(t); cur = ""; }
		(function walk(n) {
			n.childNodes.forEach(function (c) {
				if (c.nodeType === 3) cur += c.nodeValue.replace(/\s+/g, " ");
				else if (c.nodeType === 1) {
					if (c.tagName === "BR") { flush(); return; }
					var block = BLOCK.test(c.tagName);
					if (block) flush();
					walk(c);
					if (block) flush();
				}
			});
		})(doc.body || doc.documentElement);
		flush();
		return { lines: fields.length ? ["[Project fields] " + fields.join(" | ")].concat(lines) : lines, html: html };
	}

	// Myers diff of two token arrays → [{t:"="|"-"|"+", v}].
	function diff(a, b) {
		var pre = 0;
		while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
		var sa = a.length, sb = b.length;
		while (sa > pre && sb > pre && a[sa - 1] === b[sb - 1]) { sa--; sb--; }
		var A = a.slice(pre, sa), B = b.slice(pre, sb);
		var out = a.slice(0, pre).map(function (v) { return { t: "=", v: v }; });
		var mid;
		if (!A.length || !B.length || A.length + B.length > 3000) {
			mid = A.map(function (v) { return { t: "-", v: v }; }).concat(B.map(function (v) { return { t: "+", v: v }; }));
		} else {
			mid = myers(A, B);
		}
		return out.concat(mid, a.slice(sa).map(function (v) { return { t: "=", v: v }; }));
	}

	function myers(a, b) {
		var n = a.length, m = b.length, max = n + m, off = max + 1;
		var v = new Int32Array(2 * max + 3), trace = [];
		for (var d = 0; d <= max; d++) {
			trace.push(v.slice());
			for (var k = -d; k <= d; k += 2) {
				var x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
				var y = x - k;
				while (x < n && y < m && a[x] === b[y]) { x++; y++; }
				v[off + k] = x;
				if (x >= n && y >= m) return backtrack(trace, a, b, off, d);
			}
		}
		return [];
	}

	function backtrack(trace, a, b, off, dEnd) {
		var x = a.length, y = b.length, ops = [];
		for (var d = dEnd; d > 0; d--) {
			var v = trace[d], k = x - y;
			var prevK = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? k + 1 : k - 1;
			var px = v[off + prevK], py = px - prevK;
			while (x > px && y > py) { ops.push({ t: "=", v: a[x - 1] }); x--; y--; }
			if (x === px) ops.push({ t: "+", v: b[y - 1] }); else ops.push({ t: "-", v: a[x - 1] });
			x = px; y = py;
		}
		while (x > 0 && y > 0) { ops.push({ t: "=", v: a[x - 1] }); x--; y--; }
		return ops.reverse();
	}

	function tokens(s) { return s.match(/\n|[^\S\n]+|[^\s]+/g) || []; }

	async function isiCopy(p) {
		var k = txtKey(p);
		if (!k) return null;
		var bytes = await bytesOf(p, k);
		return isiText(new TextDecoder().decode(bytes));
	}

	async function renderText() {
		var out = $("textOut");
		var token = ++state.textToken;
		var a = state.points[state.a], b = state.points[state.b];
		Array.prototype.forEach.call(document.querySelectorAll("#textModes button"), function (m) {
			m.classList.toggle("on", m.dataset.text === state.textMode);
		});
		$("onlyChanges").parentNode.hidden = state.textMode !== "diff";
		var cb = await isiCopy(b), ca = a ? await isiCopy(a) : null;
		if (token !== state.textToken) return;
		out.textContent = "";
		$("textStat").textContent = "";
		state.textSummary = "";
		if (!cb) {
			out.appendChild(el("div", "hint", "No ISI text file (ISI_v….txt or .html) in “TheBrief zip” for this version."));
			updateCmpStats();
			return;
		}
		if (state.textMode === "rendered") {
			out.className = "rendered";
			if (ca) out.appendChild(frame(ca.html, pointLabel(a)));
			out.appendChild(frame(cb.html, pointLabel(b)));
		} else {
			out.className = "diff";
			renderDiff(out, ca ? ca.lines : [], cb.lines, !!ca);
		}
		updateCmpStats();
	}

	function frame(html, label) {
		var f = el("figure");
		var ifr = el("iframe");
		ifr.setAttribute("sandbox", "");
		// Scripts can't run in the sandbox anyway; dropping them keeps the console clean.
		ifr.srcdoc = html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
		f.appendChild(ifr);
		f.appendChild(el("figcaption", "", label));
		return f;
	}

	function renderDiff(out, aLines, bLines, hasBase) {
		if (!hasBase) {
			bLines.forEach(function (t) { out.appendChild(el("p", "ctx", t)); });
			$("textStat").textContent = "First version – full copy shown.";
			return;
		}
		var ops = diff(aLines, bLines);
		var added = 0, removed = 0;
		var only = $("onlyChanges").checked;
		// Group runs of removed/added lines into hunks and diff them word by word.
		var rows = [];
		for (var i = 0; i < ops.length;) {
			if (ops[i].t === "=") { rows.push({ eq: true, text: ops[i].v }); i++; continue; }
			var del = [], ins = [];
			while (i < ops.length && ops[i].t !== "=") { (ops[i].t === "-" ? del : ins).push(ops[i].v); i++; }
			var w = diff(tokens(del.join("\n")), tokens(ins.join("\n")));
			w.forEach(function (o) { if (/\S/.test(o.v)) { if (o.t === "+") added++; else if (o.t === "-") removed++; } });
			rows.push({ eq: false, words: w });
		}
		rows.forEach(function (r, idx) {
			if (r.eq) {
				var near = (rows[idx - 1] && !rows[idx - 1].eq) || (rows[idx + 1] && !rows[idx + 1].eq);
				if (only && !near) {
					var prev = out.lastChild;
					if (prev && prev.classList.contains("gap")) prev.dataset.n = +prev.dataset.n + 1;
					else { var g = el("div", "gap"); g.dataset.n = 1; out.appendChild(g); }
					return;
				}
				out.appendChild(el("p", "ctx" + (near ? " near" : ""), r.text));
				return;
			}
			var p = el("p", "chg");
			r.words.forEach(function (o) {
				if (o.v === "\n") {
					if (o.t !== "-") p.appendChild(el("br"));
					return;
				}
				p.appendChild(o.t === "=" ? document.createTextNode(o.v) : el(o.t === "+" ? "ins" : "del", "", o.v));
			});
			out.appendChild(p);
		});
		out.querySelectorAll(".gap").forEach(function (g) {
			g.textContent = "··· " + g.dataset.n + " unchanged paragraph" + (g.dataset.n > 1 ? "s" : "") + " ···";
		});
		if (!added && !removed) {
			out.textContent = "";
			out.appendChild(el("div", "identical", "✓ ISI copy is word-for-word identical to " + pointLabel(state.points[state.a]) + "."));
			state.textSummary = "copy identical";
		} else {
			state.textSummary = "+" + added + " / −" + removed + " words";
		}
		$("textStat").textContent = state.textSummary;
	}

	/* ------------------------------ playback ------------------------------ */
	function stopPlay() {
		clearInterval(state.playTimer);
		state.playTimer = 0;
		$("playBtn").textContent = "▶ Play";
	}

	function play() {
		if (state.playTimer) return stopPlay();
		state.aPinned = false;
		if (state.b >= state.points.length - 1) select(0);
		$("playBtn").textContent = "⏸ Pause";
		state.playTimer = setInterval(function () {
			if (state.b >= state.points.length - 1) return stopPlay();
			select(state.b + 1);
		}, 2600);
	}

	/* ------------------------------ wiring ------------------------------ */
	function wire() {
		var input = $("isiInput");
		input.addEventListener("change", function () { selectIsi(input.value); });
		input.addEventListener("keydown", function (e) { if (e.key === "Enter") selectIsi(input.value); });
		document.querySelectorAll("#statusToggle button").forEach(function (b) {
			b.addEventListener("click", function () {
				if (!state.key) return;
				selectIsi(state.key.replace(/\/(approved|pending)$/, "") + "/" + b.dataset.status);
			});
		});
		$("prevBtn").addEventListener("click", function () { stopPlay(); select(state.b - 1); });
		$("nextBtn").addEventListener("click", function () { stopPlay(); select(state.b + 1); });
		$("playBtn").addEventListener("click", play);
		$("baseSelect").addEventListener("change", function () {
			var v = $("baseSelect").value;
			state.aPinned = v !== "auto";
			state.a = state.aPinned ? +v : state.b - 1;
			renderAll();
		});
		document.querySelectorAll("#modes button").forEach(function (b) {
			b.addEventListener("click", function () { state.mode = b.dataset.mode; renderVisual(); });
		});
		document.querySelectorAll("#textModes button").forEach(function (b) {
			b.addEventListener("click", function () { state.textMode = b.dataset.text; renderText(); });
		});
		$("onlyChanges").addEventListener("change", renderText);
		document.addEventListener("keydown", function (e) {
			if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
			if (e.key === "ArrowLeft") { stopPlay(); select(state.b - 1); }
			else if (e.key === "ArrowRight") { stopPlay(); select(state.b + 1); }
			else if (e.key === " ") { e.preventDefault(); play(); }
		});
	}

	wire();
	connect();

	// Exposed for automated tests.
	window.__tm = { state: state, openRepo: openRepo, selectIsi: selectIsi, select: select, isiText: isiText, diff: diff };
})();
