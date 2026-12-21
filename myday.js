/*
 * My Day – recent ISIs, quick switcher, what changed since yesterday and a
 * daily summary, plus favourites and the pending queue. Activity comes from the viewer panel (content.js, logged by
 * background.js); the ISI list and changes come from scanning the repo folder
 * the user connects (File System Access API, read-only).
 */
(function () {
	"use strict";

	var DAY = 86400000;
	var state = {
		recent: [], activity: {}, scan: null, baseline: null, baseUrl: "",
		favorites: {}, pendingSince: {}, collapsed: {},
		client: "", results: [], active: 0, handle: null, scanning: false
	};

	function $(id) { return document.getElementById(id); }

	function el(tag, cls, text) {
		var e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text != null) e.textContent = text;
		return e;
	}

	/* ----------------------------- dates ----------------------------- */
	function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }

	function dayKey(ts) {
		var d = new Date(ts);
		return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
	}

	function dayStart(key) {
		var p = key.split("-").map(Number);
		return new Date(p[0], p[1] - 1, p[2]).getTime();
	}

	function longDate(key) {
		return new Date(dayStart(key)).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
	}

	function fmtTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }

	function ago(ts) {
		if (!ts) return "";
		var s = (Date.now() - ts) / 1000;
		if (s < 60) return "just now";
		if (s < 3600) return Math.floor(s / 60) + " min ago";
		var today = startOfDay(Date.now());
		if (ts >= today) return "today " + fmtTime(ts);
		if (ts >= today - DAY) return "yesterday " + fmtTime(ts);
		return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " + fmtTime(ts);
	}

	/* --------------------------- viewer links --------------------------- */
	function deriveBase(url) {
		var i = (url || "").indexOf("/clients/");
		return i >= 0 ? url.slice(0, i + 1) : "";
	}

	function currentBase() {
		if (state.baseUrl) return state.baseUrl;
		for (var i = 0; i < state.recent.length; i++) {
			var b = deriveBase(state.recent[i].url);
			if (b) return b;
		}
		return "";
	}

	function urlFor(isi) {
		var base = currentBase();
		if (base && isi.key && isi.key.indexOf("/") > 0) {
			return base + "clients/" + isi.key.split("/").map(encodeURIComponent).join("/") +
				"/lib/toptobottomviewer/index.htm?isiID=" + encodeURIComponent(isi.isiID) +
				(isi.version ? "&isiVer=" + encodeURIComponent(isi.version) : "");
		}
		return isi.url || "";
	}

	function openIsi(isi) {
		var url = urlFor(isi);
		if (!url) {
			$("baseHint").textContent = "Set the viewer base URL below so this ISI can be opened.";
			$("baseUrl").focus();
			return;
		}
		chrome.tabs.create({ url: url });
	}

	/* ----------------------------- ISI list ----------------------------- */
	function allIsis() {
		var map = {};
		if (state.scan) {
			Object.keys(state.scan.isis).forEach(function (k) {
				map[k] = Object.assign({}, state.scan.isis[k]);
			});
		}
		state.recent.forEach(function (r) {
			var it = map[r.key];
			if (it) it.lastVisit = r.at;
			else map[r.key] = Object.assign({}, r, { lastVisit: r.at });
		});
		Object.keys(state.favorites).forEach(function (k) {
			if (!map[k]) map[k] = Object.assign({}, state.favorites[k]);
		});
		return Object.keys(map).map(function (k) { return map[k]; });
	}

	function inClient(it) { return !state.client || (it.client || "Other") === state.client; }

	function setClient(name) {
		state.client = name && name !== state.client ? name : "";
		var chip = $("clientChip");
		chip.hidden = !state.client;
		chip.textContent = state.client ? "Client: " + state.client + " ✕" : "";
		renderAll();
	}

	function latestInfo(isi) {
		// Prefer the scanned version (current files) over the one in a recent URL.
		var s = state.scan && state.scan.isis[isi.key];
		return s ? Object.assign({}, isi, { version: s.version || isi.version }) : isi;
	}

	function search(q) {
		var toks = q.toLowerCase().split(/\s+/).filter(Boolean);
		if (!toks.length) return [];
		var scored = [];
		allIsis().forEach(function (it) {
			if (!inClient(it)) return;
			var hay = [it.isiID, it.client, it.brand, it.status, it.key].join(" ").toLowerCase();
			if (!toks.every(function (t) { return hay.indexOf(t) >= 0; })) return;
			var id = (it.isiID || "").toLowerCase();
			var t0 = toks[0];
			var s = id === t0 ? 100 : id.indexOf(t0) === 0 ? 50 : id.indexOf(t0) >= 0 ? 20 : 0;
			if (it.status === "approved") s += 3;
			if (it.lastVisit) s += 10;
			if (isFav(it)) s += 40;
			scored.push([s, it]);
		});
		scored.sort(function (a, b) { return b[0] - a[0] || String(a[1].isiID).localeCompare(String(b[1].isiID)); });
		return scored.slice(0, 15).map(function (x) { return x[1]; });
	}

	/* ------------------------------ rendering ------------------------------ */
	function badge(text, cls) { return el("span", "badge" + (cls ? " " + cls : ""), text); }

	function isiRow(isi, opts) {
		opts = opts || {};
		var li = el("li");
		if (isi.key) li.appendChild(starButton(isi));
		var main = el("div", "main");
		var head = el("div");
		head.appendChild(el("span", "id", isi.isiID || isi.key));
		if (isi.status) head.appendChild(badge(isi.status, isi.status === "approved" ? "" : "pending"));
		if (isi.version) head.appendChild(badge("v" + isi.version));
		(opts.badges || []).forEach(function (b) { head.appendChild(b); });
		main.appendChild(head);
		var meta = [isi.client, isi.brand].filter(Boolean).join(" / ");
		if (meta) {
			var m = el("div", "meta", meta);
			if (isi.client) {
				m.classList.add("pick");
				m.title = "Click to filter everything to " + isi.client;
				m.addEventListener("click", function (e) { e.stopPropagation(); setClient(isi.client); });
			}
			main.appendChild(m);
		}
		(opts.details || []).forEach(function (d) { main.appendChild(el("div", "detail", d)); });
		li.appendChild(main);
		if (opts.when) li.appendChild(el("span", "when", opts.when));
		if (SHOW_TIME_MACHINE && isi.key && /\/(approved|pending)$/.test(isi.key)) li.appendChild(timeButton(isi));
		if (isi.key && isi.status === "pending" && isi.key.split("/").length > 2) li.appendChild(releaseButton(isi));
		li.title = urlFor(isi) || "";
		li.addEventListener("click", function () { openIsi(isi); });
		return li;
	}

	function releaseButton(isi) {
		var b = el("button", "rel", "🚀 Release");
		b.type = "button";
		b.title = "Open the Release page for " + (isi.isiID || isi.key);
		b.addEventListener("click", function (e) {
			e.stopPropagation();
			chrome.tabs.create({ url: chrome.runtime.getURL("release.html?isi=" + encodeURIComponent(isi.key.replace(/\/pending$/, ""))) });
		});
		return b;
	}

	// Time Machine is hidden for now; set to true to bring back the ⏳ buttons.
	var SHOW_TIME_MACHINE = false;

	function timeButton(isi) {
		var b = el("button", "tm", "⏳");
		b.type = "button";
		b.title = "Open " + (isi.isiID || isi.key) + " in Time Machine (every version from git history)";
		b.addEventListener("click", function (e) {
			e.stopPropagation();
			location.href = "timemachine.html?key=" + encodeURIComponent(isi.key);
		});
		return b;
	}

	function emptyRow(text) { return el("li", "empty", text); }

	/* ----------------------------- favourites ----------------------------- */
	function isFav(isi) { return !!(isi && isi.key && state.favorites[isi.key]); }

	function starButton(isi) {
		var on = isFav(isi);
		var b = el("button", "star" + (on ? " on" : ""), on ? "★" : "☆");
		b.type = "button";
		b.title = on ? "Remove from favourites" : "Add to favourites";
		b.addEventListener("click", function (e) {
			e.stopPropagation();
			toggleFavorite(isi);
		});
		return b;
	}

	function toggleFavorite(isi) {
		var favs = Object.assign({}, state.favorites);
		if (favs[isi.key]) delete favs[isi.key];
		else {
			favs[isi.key] = {
				key: isi.key, isiID: isi.isiID, client: isi.client || "", brand: isi.brand || "",
				status: isi.status || "", version: isi.version || "", url: isi.url || "", addedAt: Date.now()
			};
		}
		state.favorites = favs;
		renderFavRelated();
		return chrome.storage.local.set({ favorites: favs });
	}

	function renderFavorites() {
		var ul = $("favList");
		ul.textContent = "";
		var keys = Object.keys(state.favorites);
		$("favCount").textContent = keys.length ? "(" + keys.length + ")" : "";
		if (!keys.length) {
			ul.appendChild(emptyRow("Click ☆ next to any ISI (here or in the viewer panel) to pin it."));
			return;
		}
		var visits = {};
		state.recent.forEach(function (r) { visits[r.key] = r.at; });
		keys.map(function (k) { return state.favorites[k]; }).filter(inClient)
			.sort(function (a, b) { return String(a.isiID).localeCompare(String(b.isiID)) || String(a.status).localeCompare(String(b.status)); })
			.forEach(function (f) {
				ul.appendChild(isiRow(latestInfo(f), { when: visits[f.key] ? "opened " + ago(visits[f.key]) : "" }));
			});
	}

	function renderFavRelated() {
		renderFavorites();
		renderResults();
		renderRecent();
		renderPending();
		renderChanges();
	}

	/* ---------------------------- pending queue ---------------------------- */
	function cmpVer(a, b) {
		var x = String(a || "").split(/[.\-]/), y = String(b || "").split(/[.\-]/);
		for (var i = 0; i < Math.max(x.length, y.length); i++) {
			var p = parseInt(x[i], 10) || 0, q = parseInt(y[i], 10) || 0;
			if (p !== q) return p < q ? -1 : 1;
		}
		return 0;
	}

	function daysSince(ts) { return Math.max(0, Math.floor((startOfDay(Date.now()) - startOfDay(ts)) / DAY)); }

	function computePending() {
		if (!state.scan) return null;
		var isis = state.scan.isis;
		return Object.keys(isis).filter(function (k) { return isis[k].status === "pending" && inClient(isis[k]); }).map(function (k) {
			var it = isis[k];
			var ps = state.pendingSince[k];
			var since = ps && ps.at ? ps.at : it.mtime;
			var approved = isis[k.replace(/\/pending$/, "/approved")] || null;
			return {
				it: it, since: since, days: since ? daysSince(since) : 0, approved: approved,
				stale: !!(approved && it.version && approved.version && cmpVer(it.version, approved.version) <= 0)
			};
		}).sort(function (a, b) { return (a.since || 0) - (b.since || 0); });
	}

	function renderPending() {
		var ul = $("pendingList");
		ul.textContent = "";
		var list = computePending();
		$("pendingCount").textContent = list && list.length ? "(" + list.length + ")" : "";
		if (!list) {
			ul.appendChild(emptyRow("Connect the repo folder (“What changed since yesterday”) to list every ISI waiting in a pending folder."));
			return;
		}
		if (!list.length) {
			ul.appendChild(emptyRow("No ISIs are pending. 🎉"));
			return;
		}
		list.forEach(function (p) {
			var badges = [];
			var label = p.days === 0 ? "today" : p.days === 1 ? "1 day" : p.days + " days";
			badges.push(badge("waiting " + label, "age" + (p.days >= 7 ? " old" : p.days >= 3 ? " warn" : "")));
			if (p.approved) {
				var c = p.stale ? cmpVer(p.it.version, p.approved.version) : 1;
				badges.push(badge(c === 0 ? "same version as approved" : c < 0 ? "older than approved v" + p.approved.version : "approved v" + p.approved.version, p.stale ? "same" : ""));
			} else {
				badges.push(badge("no approved yet", "new"));
			}
			var details = [];
			var h = p.it.currentHistory || p.it.history;
			if (h && h.changes.length) {
				details.push("Latest history" + (h.version ? " (v" + h.version + ")" : "") + ": " + h.changes.join("; "));
			}
			if (p.since) details.push("Pending since " + new Date(p.since).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }));
			ul.appendChild(isiRow(p.it, { badges: badges, details: details }));
		});
	}

	function renderResults() {
		var ul = $("results");
		ul.textContent = "";
		var q = $("q").value.trim();
		state.results = search(q);
		if (state.active >= state.results.length) state.active = 0;
		state.results.forEach(function (it, i) {
			var li = isiRow(latestInfo(it), { when: it.lastVisit ? "opened " + ago(it.lastVisit) : "" });
			if (i === state.active) li.classList.add("active");
			li.addEventListener("mouseenter", function () { state.active = i; markActive(); });
			ul.appendChild(li);
		});
		if (q && !state.results.length) ul.appendChild(emptyRow("No ISI matches “" + q + "”."));

		var hints = [];
		if (!state.scan) hints.push("Connect the repo folder (below) to search every ISI; until then only recent ISIs are searchable.");
		else hints.push(Object.keys(state.scan.isis).length + " ISIs indexed. ↑/↓ to move, Enter to open.");
		if (!currentBase()) hints.push("Open any viewer once, or set the viewer base URL at the bottom, so links can be built.");
		$("searchHint").textContent = hints.join(" ");
	}

	function markActive() {
		Array.prototype.forEach.call($("results").children, function (li, i) {
			li.classList.toggle("active", i === state.active);
		});
	}

	function renderRecent() {
		var ul = $("recentList");
		ul.textContent = "";
		if (!state.recent.length) {
			ul.appendChild(emptyRow("Open any toptobottomviewer page and it will appear here."));
			return;
		}
		state.recent.filter(inClient).forEach(function (r) {
			ul.appendChild(isiRow(latestInfo(r), { when: ago(r.at) }));
		});
	}

	function computeChanges() {
		if (!state.scan) return [];
		var since = startOfDay(Date.now()) - DAY;
		var bv = state.baseline && state.baseline.versions;
		var out = [];
		Object.keys(state.scan.isis).forEach(function (k) {
			var it = state.scan.isis[k];
			if (!inClient(it)) return;
			var changed = it.files.filter(function (f) { return f.mtime >= since; })
				.sort(function (a, b) { return b.mtime - a.mtime; });
			var bump = null, isNew = false;
			if (bv) {
				if (!(k in bv)) isNew = true;
				else if (bv[k] !== it.version) bump = bv[k];
			}
			var h = it.history;
			var approvedRecent = !!(h && h.ts && h.ts >= since);
			if (!changed.length && !bump && !isNew && !approvedRecent) return;
			out.push({
				it: it, changed: changed, bump: bump, isNew: isNew, approvedRecent: approvedRecent,
				latest: changed.length ? changed[0].mtime : 0,
				sortKey: Math.max(changed.length ? changed[0].mtime : 0, approvedRecent ? h.ts : 0)
			});
		});
		out.sort(function (a, b) {
			return (b.isNew || !!b.bump) - (a.isNew || !!a.bump) || b.sortKey - a.sortKey;
		});
		return out;
	}

	function renderChanges() {
		var ul = $("changeList");
		ul.textContent = "";
		if (!state.scan) {
			ul.appendChild(emptyRow("Connect your local Banners_TheBrief_ISIs folder to see ISIs whose files, version or approval history changed since yesterday."));
			return;
		}
		var list = computeChanges();
		if (!list.length) {
			ul.appendChild(emptyRow("Nothing changed since yesterday."));
			return;
		}
		list.forEach(function (c) {
			var badges = [];
			if (c.isNew) badges.push(badge("new", "new"));
			if (c.bump) badges.push(badge((c.bump ? "v" + c.bump : "?") + " → v" + c.it.version, "bump"));
			if (c.approvedRecent) badges.push(badge("approved " + c.it.history.date, "approved-recent"));
			var details = [];
			if (c.changed.length) {
				details.push("Files: " + c.changed.slice(0, 6).map(function (f) {
					return f.name + " (" + ago(f.mtime) + ")";
				}).join(", ") + (c.changed.length > 6 ? ", +" + (c.changed.length - 6) + " more" : ""));
			}
			var h = c.it.history;
			if (h && (c.approvedRecent || c.bump) && h.changes.length) {
				details.push("Latest history (" + h.date + (h.version ? ", v" + h.version : "") + "): " + h.changes.join("; "));
			}
			ul.appendChild(isiRow(c.it, { badges: badges, details: details, when: c.latest ? ago(c.latest) : "" }));
		});
	}

	/* ----------------------------- stand-up ----------------------------- */
	function buildStandup() {
		var lines = ["📊 Stand-up – " + longDate(dayKey(Date.now())) + (state.client ? " (" + state.client + ")" : "")];
		var ydayStart = startOfDay(Date.now()) - DAY;
		var worked = {};
		[dayKey(Date.now()), dayKey(Date.now() - DAY)].forEach(function (k) {
			var d = state.activity[k];
			if (d) Object.keys(d.isis).forEach(function (ik) {
				var e = d.isis[ik];
				if (!inClient(e)) return;
				var w = worked[e.isiID] = worked[e.isiID] || { id: e.isiID, imgs: 0, pk: 0 };
				Object.keys(e.downloads || {}).forEach(function (t) { w.imgs += e.downloads[t].images || 0; });
				if (e.packages) w.pk += e.packages.count || 0;
			});
		});
		var ids = Object.keys(worked);
		lines.push("", "✅ Worked on since yesterday (" + ids.length + ")");
		lines = lines.concat(ids.length ? ids.map(function (id) {
			var w = worked[id], bits = [];
			if (w.imgs) bits.push(w.imgs + " images");
			if (w.pk) bits.push(w.pk + " package(s)");
			return "• " + id + (bits.length ? " – " + bits.join(", ") : "");
		}) : ["• nothing recorded"]);
		var rel = state.scan ? Object.keys(state.scan.isis).map(function (k) { return state.scan.isis[k]; }).filter(function (it) {
			return it.status === "approved" && inClient(it) && it.history && it.history.ts >= ydayStart;
		}) : [];
		if (rel.length) {
			lines.push("", "🚀 Released (" + rel.length + ")");
			rel.forEach(function (it) { lines.push("• " + it.isiID + " v" + (it.history.version || it.version)); });
		}
		var pend = computePending() || [];
		lines.push("", "⏳ Pending – next up (" + pend.length + ")");
		lines = lines.concat(pend.length ? pend.map(function (p) {
			return "• " + p.it.isiID + " v" + (p.it.version || "?") + " – " + (p.days === 0 ? "today" : p.days + "d") + (p.days >= 7 ? " ⏰" : "");
		}) : ["• none 🎉"]);
		var stuck = pend.filter(function (p) { return p.days >= 7; });
		if (stuck.length) lines.push("", "🚧 Blocked / waiting 7+ days: " + stuck.map(function (p) { return p.it.isiID; }).join(", "));
		return lines.join("\n");
	}

	function copyStandup() {
		var b = $("standupBtn"), text = buildStandup();
		var done = function (ok) { b.textContent = ok ? "✓ Copied" : "✕ Failed"; setTimeout(function () { b.textContent = "📋 Stand-up"; }, 1800); };
		navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
	}

	/* ----------------------------- summary ----------------------------- */
	function renderDays() {
		var sel = $("daySelect");
		var keep = sel.value;
		var today = dayKey(Date.now());
		var yesterday = dayKey(Date.now() - DAY);
		var days = Object.keys(state.activity);
		if (days.indexOf(today) < 0) days.push(today);
		days.sort().reverse();
		sel.textContent = "";
		days.forEach(function (k) {
			var label = k === today ? "Today" : k === yesterday ? "Yesterday" : longDate(k);
			var n = state.activity[k] ? Object.keys(state.activity[k].isis).length : 0;
			var o = el("option", null, label + (n ? " (" + n + " ISI" + (n === 1 ? "" : "s") + ")" : ""));
			o.value = k;
			sel.appendChild(o);
		});
		sel.value = days.indexOf(keep) >= 0 ? keep : today;
	}

	function downloadText(dl, label) {
		if (!dl) return "";
		return label + (dl.count > 1 ? " ×" + dl.count : "") + (dl.options > 1 ? " (" + dl.options + " options)" : "");
	}

	function buildSummary(day, incFiles) {
		var lines = ["Daily summary – " + longDate(day), ""];
		var d = state.activity[day];
		var isis = d ? Object.keys(d.isis).map(function (k) { return Object.assign({ key: k }, d.isis[k]); }) : [];
		isis.sort(function (a, b) { return a.firstAt - b.firstAt; });

		if (isis.length) {
			lines.push("ISIs worked on (" + isis.length + "):");
			isis.forEach(function (e) {
				var where = [e.client, e.brand, e.status].filter(Boolean).join(" / ");
				var ver = e.versions && e.versions.length ? " – v" + e.versions.join(", v") : "";
				var span = fmtTime(e.firstAt) === fmtTime(e.lastAt) ? fmtTime(e.firstAt) : fmtTime(e.firstAt) + "–" + fmtTime(e.lastAt);
				lines.push("• " + e.isiID + (where ? " – " + where : "") + ver + " (" + span + ")");
				var acts = [];
				if (e.views) acts.push("viewed " + e.views + "×");
				var tray = downloadText(e.downloads && e.downloads.tray, "tray ZIP");
				var tb = downloadText(e.downloads && e.downloads.toptobottom, "top-to-bottom ZIP");
				if (tray) acts.push("downloaded " + tray);
				if (tb) acts.push((tray ? "" : "downloaded ") + tb);
				if (e.packages) acts.push("built " + e.packages.names.join(", "));
				if (acts.length) lines.push("  " + acts.join("; "));
			});
		} else {
			lines.push("No ISIs opened in the viewer on this day.");
		}

		if (incFiles && state.scan) {
			var s = dayStart(day), end = s + DAY;
			var changed = [];
			Object.keys(state.scan.isis).forEach(function (k) {
				var it = state.scan.isis[k];
				var files = it.files.filter(function (f) { return f.mtime >= s && f.mtime < end; }).map(function (f) { return f.name; });
				if (files.length) changed.push({ it: it, files: files });
			});
			if (changed.length) {
				changed.sort(function (a, b) { return a.it.isiID.localeCompare(b.it.isiID); });
				lines.push("", "Repo files changed (" + changed.length + "):");
				changed.forEach(function (c) {
					var where = [c.it.client, c.it.status].filter(Boolean).join(" / ");
					lines.push("• " + c.it.isiID + (where ? " – " + where : "") + (c.it.version ? " – v" + c.it.version : "") +
						": " + c.files.join(", "));
				});
			}
		}
		return lines.join("\n");
	}

	function renderSummary() {
		$("summaryText").value = buildSummary($("daySelect").value || dayKey(Date.now()), $("incFiles").checked);
	}

	function renderAll() {
		$("todayLabel").textContent = longDate(dayKey(Date.now()));
		renderResults();
		renderFavorites();
		renderPending();
		renderPackageList();
		renderRecent();
		renderChanges();
		renderDays();
		renderSummary();
		var auto = !state.baseUrl && currentBase();
		if (document.activeElement !== $("baseUrl")) $("baseUrl").value = currentBase();
		$("baseHint").textContent = state.baseUrl ? "Saved." : auto ? "Auto-detected from your recent viewers." : "";
	}

	/* -------------------------- repo folder scan -------------------------- */
	var idbGet = window.IsiRepo.idbGet, idbSet = window.IsiRepo.idbSet;
	var parseHistory = window.IsiRepo.parseHistory, scanRepo = window.IsiRepo.scanRepo;

	async function saveScan(isis, rootName) {
		var next = window.IsiRepo.nextScan(state, isis, rootName, Date.now());
		state.scan = next.scan;
		state.baseline = next.baseline;
		state.pendingSince = next.pendingSince;
		await chrome.storage.local.set({ scan: next.scan, baseline: next.baseline, pendingSince: next.pendingSince });
	}

	async function runScan() {
		if (!state.handle || state.scanning) return;
		state.scanning = true;
		var status = $("scanStatus");
		status.textContent = "Scanning…";
		var t0 = Date.now();
		try {
			var isis = await scanRepo(state.handle, function (n) { status.textContent = "Scanning… " + n + " ISIs"; });
			await saveScan(isis, state.handle.name);
			status.textContent = Object.keys(isis).length + " ISIs in “" + state.handle.name + "”, scanned " +
				ago(state.scan.at) + " (" + ((Date.now() - t0) / 1000).toFixed(1) + "s)." +
				(state.baseline ? "" : " Version bumps are tracked from tomorrow, against today’s scan.");
			renderAll();
		} catch (err) {
			status.textContent = "Scan failed: " + (err && err.message ? err.message : err);
		} finally {
			state.scanning = false;
		}
	}

	async function connectFolder() {
		if (!window.showDirectoryPicker) {
			$("scanStatus").textContent = "This browser can't read folders. Use Chrome or Edge.";
			return;
		}
		try {
			if (state.handle && (await state.handle.queryPermission({ mode: "read" })) === "prompt") {
				if ((await state.handle.requestPermission({ mode: "read" })) === "granted") {
					updateRepoButtons();
					return runScan();
				}
			}
			var handle = await window.showDirectoryPicker({ id: "isi-repo", mode: "read" });
			state.handle = handle;
			await idbSet("repo", handle);
			updateRepoButtons();
			await runScan();
		} catch (err) {
			if (err && err.name === "AbortError") return;
			$("scanStatus").textContent = "Couldn't open the folder: " + (err && err.message ? err.message : err);
		}
	}

	async function updateRepoButtons() {
		var connect = $("connectBtn"), rescan = $("rescanBtn");
		if (!state.handle) { connect.textContent = "Connect repo folder…"; rescan.hidden = true; return; }
		var perm = "prompt";
		try { perm = await state.handle.queryPermission({ mode: "read" }); } catch (e) {}
		if (perm === "granted") {
			connect.textContent = "Change folder…";
			rescan.hidden = false;
		} else {
			connect.textContent = "Reconnect “" + state.handle.name + "”";
			rescan.hidden = true;
			if (state.scan) $("scanStatus").textContent = "Showing the scan from " + ago(state.scan.at) + ". Reconnect to refresh.";
		}
		return perm;
	}

	/* ---------------------------- package builder ---------------------------- */
	var BRIEF_DIR = "TheBrief zip";
	var PKG_REQUIRED = ["config.js", "isiText.js", "history.htm", "index.html", "eachBanner.htm", "eachBannerMain.js"];
	var pkg = { plan: null, busy: false };

	function fmtSize(n) {
		return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
	}

	// Same files the repo's .gitignore leaves out, plus hidden files.
	function isJunk(name) {
		return name.charAt(0) === "." || /ds_store/i.test(name) || /^_?_?MACOSX$/i.test(name) ||
			/^thumbs\.db$/i.test(name) || name.indexOf("~") >= 0;
	}

	async function isiDirHandle(key) {
		var d = state.handle;
		if (!d) throw new Error("Connect the repo folder first.");
		if (d.name !== "clients") d = await d.getDirectoryHandle("clients");
		var parts = key.split("/");
		for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i]);
		return d;
	}

	async function collectFiles(dir, prefix, out, skip) {
		for await (var h of dir.values()) {
			if (isJunk(h.name)) continue;
			var path = prefix + h.name;
			if (skip && skip(path)) continue;
			if (h.kind === "directory") await collectFiles(h, path + "/", out, skip);
			else out.push({ name: path, handle: h });
		}
		return out;
	}

	async function readText(handle) { return (await handle.getFile()).text(); }

	async function inspectPackage(key) {
		var it = state.scan && state.scan.isis[key];
		if (!it) throw new Error("That ISI isn't in the last scan. Rescan and try again.");
		var dir = await isiDirHandle(key);
		var checks = [];
		function add(level, text) { checks.push({ level: level, text: text }); }

		var top = {};
		for await (var h of dir.values()) top[h.name] = h;

		var id = it.isiID, ver = "";
		if (top["isiText.js"]) {
			var t = await readText(top["isiText.js"]);
			var mv = /\bisiVer\s*=\s*["']([^"']+)["']/.exec(t);
			var mi = /\bisiID\s*=\s*["']([^"']+)["']/.exec(t);
			if (mv) ver = mv[1];
			if (mi) id = mi[1];
		}
		if (ver) add("ok", id + " v" + ver + " (from isiText.js)");
		else add("error", top["isiText.js"] ? "isiText.js has no isiVer." : "isiText.js is missing.");

		if (top["history.htm"] && ver) {
			var hist = null;
			try { hist = parseHistory(await readText(top["history.htm"])); } catch (e) { /* reported below */ }
			var row = hist && hist.byVersion && hist.byVersion[ver];
			if (!row) add("warn", "history.htm has no row for v" + ver + ".");
			else if (it.status === "approved" && !row.ts) add("warn", "history.htm row for v" + ver + " has no valid approval date" + (row.date ? " (“" + row.date + "”)" : "") + ".");
			else add("ok", "history.htm lists v" + ver + (row.date ? " (" + row.date + ")" : "") + ".");
		}

		var missing = PKG_REQUIRED.filter(function (n) { return !top[n]; });
		if (missing.length) add("warn", "Missing files: " + missing.join(", ") + ".");
		else add("ok", "All standard files are present.");
		if (!top["lib"] || top["lib"].kind !== "directory") add("error", "The lib folder is missing; the package would not run.");
		if (!top["TheBrief"] || top["TheBrief"].kind !== "directory") add("warn", "No TheBrief folder.");

		var briefFiles = [];
		var hasBrief = top[BRIEF_DIR] && top[BRIEF_DIR].kind === "directory";
		if (hasBrief) await collectFiles(top[BRIEF_DIR], "", briefFiles);
		var content = briefFiles.filter(function (f) { return !/\.zip$/i.test(f.name); });
		var innerName = "";
		if (!content.length) {
			add("warn", "“" + BRIEF_DIR + "” has no files, so no thumbnail zip will be made. Use Download all tray in the viewer and put the files there.");
		} else {
			var images = content.filter(function (f) { return /\.(png|jpe?g|gif)$/i.test(f.name); });
			add(images.length ? "ok" : "warn", images.length + " thumbnail image" + (images.length === 1 ? "" : "s") + " in “" + BRIEF_DIR + "”.");
			if (!content.some(function (f) { return /\.(txt|html?)$/i.test(f.name) && !/startAutoscroll/i.test(f.name); })) add("warn", "No ISI text file (ISI_v…txt) in “" + BRIEF_DIR + "”.");
			if (!content.some(function (f) { return /startAutoscroll/i.test(f.name); })) add("warn", "No startAutoscroll.txt in “" + BRIEF_DIR + "”.");
			var stale = content.filter(function (f) { var m = /_v[._](\d+(?:\.\d+)+)/i.exec(f.name); return m && ver && m[1] !== ver; });
			if (stale.length) {
				add("warn", stale.length + " file" + (stale.length === 1 ? " is" : "s are") + " named for another version: " +
					stale.slice(0, 4).map(function (f) { return f.name; }).join(", ") + (stale.length > 4 ? ", …" : "") + ".");
			}
			// Keep the separator style (v.1.0.7 or v_1.0.7) the ISI's existing zip uses.
			var old = briefFiles.filter(function (f) { return /\.zip$/i.test(f.name) && f.name.indexOf("/") < 0; })[0];
			var sm = old && /_v([._])\d/.exec(old.name);
			innerName = id + "_v" + (sm ? sm[1] : ".") + ver + ".zip";
			var oldOthers = briefFiles.filter(function (f) { return /\.zip$/i.test(f.name) && f.name !== innerName; });
			add("info", (briefFiles.some(function (f) { return f.name === innerName; }) ? "Will replace " : "Will create ") + BRIEF_DIR + "/" + innerName +
				(oldOthers.length ? " (older zip left as is: " + oldOthers.map(function (f) { return f.name; }).join(", ") + ")" : "") + ".");
		}

		var outName = it.status + ".zip";
		if (top[outName]) {
			var f = await top[outName].getFile();
			add("info", "Will replace " + outName + " (" + fmtSize(f.size) + ", modified " + ago(f.lastModified) + ").");
		} else {
			add("info", "Will create " + outName + ".");
		}

		return {
			key: key, it: it, dir: dir, id: id, ver: ver, outName: outName, innerName: innerName, innerFiles: content, checks: checks,
			blocked: checks.some(function (c) { return c.level === "error"; })
		};
	}

	// Not packaged: the TheBrief zip folder and any .txt file (ISI text, notes).
	function isExcluded(path, outName) {
		return path === outName || path === "_dev" || path.indexOf("_dev/") === 0 ||
			path === BRIEF_DIR || path.indexOf(BRIEF_DIR + "/") === 0 || /\.txt$/i.test(path);
	}

	async function buildPackage(plan) {
		var list = await collectFiles(plan.dir, "", [], function (path) { return isExcluded(path, plan.outName); });
		var entries = [];
		for (var i = 0; i < list.length; i++) {
			var file = await list[i].handle.getFile();
			entries.push({ name: list[i].name, bytes: new Uint8Array(await file.arrayBuffer()), mtime: file.lastModified });
		}
		entries.sort(byName);
		var blob = await ZipBuilder.build(entries);

		// The thumbnails package: the contents of "TheBrief zip", minus any existing zips.
		var inner = null;
		if (plan.innerName && plan.innerFiles.length) {
			var ie = [];
			for (var j = 0; j < plan.innerFiles.length; j++) {
				var f2 = await plan.innerFiles[j].handle.getFile();
				ie.push({ name: plan.innerFiles[j].name, bytes: new Uint8Array(await f2.arrayBuffer()), mtime: f2.lastModified });
			}
			ie.sort(byName);
			inner = { blob: await ZipBuilder.build(ie), name: plan.innerName, files: ie.length };
		}
		return { blob: blob, files: entries.length, inner: inner };
	}

	function byName(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }

	async function writeFile(dir, name, blob) {
		var fh = await dir.getFileHandle(name, { create: true });
		var w = await fh.createWritable();
		try { await w.write(blob); } finally { await w.close(); }
	}

	function downloadBlob(blob, name) {
		var a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		a.download = name;
		document.body.appendChild(a);
		a.click();
		setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 15000);
	}

	function pkgStatus(text, isErr) {
		var s = $("pkgStatus");
		s.textContent = text || "";
		s.classList.toggle("err", !!isErr);
	}

	function renderPackageList() {
		var sel = $("pkgIsi");
		var keep = sel.value;
		sel.textContent = "";
		if (!state.scan) {
			sel.disabled = true;
			$("pkgCheck").disabled = true;
			var o = el("option", null, "Connect the repo folder first");
			o.value = "";
			sel.appendChild(o);
			return;
		}
		sel.disabled = false;
		$("pkgCheck").disabled = false;
		var isis = state.scan.isis;
		var keys = Object.keys(isis).sort(function (a, b) {
			return String(isis[a].isiID).localeCompare(String(isis[b].isiID)) || isis[a].status.localeCompare(isis[b].status);
		});
		keys.forEach(function (k) {
			var it = isis[k];
			var o = el("option", null, it.isiID + " – " + it.status + (it.version ? " – v" + it.version : "") + (it.client ? "  (" + it.client + ")" : ""));
			o.value = k;
			sel.appendChild(o);
		});
		var pick = keep;
		if (!pick || !isis[pick]) {
			var pref = Object.keys(state.favorites).concat(state.recent.map(function (r) { return r.key; }));
			pick = pref.filter(function (k) { return isis[k]; })[0] || keys[0];
		}
		sel.value = pick;
	}

	async function checkPackage() {
		var key = $("pkgIsi").value;
		var ul = $("pkgChecks");
		ul.textContent = "";
		$("pkgOptions").hidden = true;
		pkg.plan = null;
		pkgStatus("");
		if (!key) return;
		try {
			var perm = await state.handle.queryPermission({ mode: "read" });
			if (perm !== "granted") { pkgStatus("Reconnect the repo folder (“What changed since yesterday”) to check this package.", true); return; }
			pkgStatus("Checking…");
			var plan = await inspectPackage(key);
			pkg.plan = plan;
			plan.checks.forEach(function (c) { ul.appendChild(el("li", c.level, c.text)); });
			$("pkgOptions").hidden = false;
			$("pkgBuild").textContent = "Build " + plan.outName;
			$("pkgBuild").disabled = plan.blocked;
			pkgStatus(plan.blocked ? "Fix the errors above before building." : "");
		} catch (err) {
			pkgStatus("Couldn't check this ISI: " + (err && err.message ? err.message : err), true);
		}
	}

	async function runBuild() {
		var plan = pkg.plan;
		if (!plan || pkg.busy) return;
		var mode = $("pkgMode").value;
		pkg.busy = true;
		$("pkgBuild").disabled = true;
		try {
			// Must be requested straight from the click so Chrome can show the prompt.
			if (mode === "save") {
				var perm = await state.handle.requestPermission({ mode: "readwrite" });
				if (perm !== "granted") {
					pkgStatus("Write access wasn't granted. Choose “Download” instead, or allow editing when Chrome asks.", true);
					return;
				}
			}
			pkgStatus("Building " + plan.outName + "…");
			var res = await buildPackage(plan);
			var msg = plan.outName + ": " + res.files + " files, " + fmtSize(res.blob.size);
			if (mode === "save") {
				await writeFile(plan.dir, plan.outName, res.blob);
				msg += " – saved in the ISI folder.";
				if (res.inner) {
					await writeFile(await plan.dir.getDirectoryHandle(BRIEF_DIR), res.inner.name, res.inner.blob);
					msg += " Also saved " + BRIEF_DIR + "/" + res.inner.name + " (" + res.inner.files + " files, " + fmtSize(res.inner.blob.size) + ").";
				}
			} else {
				downloadBlob(res.blob, plan.outName);
				msg += " – downloaded.";
				if (res.inner) {
					setTimeout(function () { downloadBlob(res.inner.blob, res.inner.name); }, 600);
					msg += " Also downloaded " + res.inner.name + " (" + res.inner.files + " files, " + fmtSize(res.inner.blob.size) + ").";
				}
			}
			pkgStatus("✓ " + msg);
			logPackage(plan, res.files, res.inner ? res.inner.name : "");
		} catch (err) {
			pkgStatus("Build failed: " + (err && err.message ? err.message : err), true);
		} finally {
			pkg.busy = false;
			$("pkgBuild").disabled = !!(pkg.plan && pkg.plan.blocked);
		}
	}

	function logPackage(plan, files, innerName) {
		var it = plan.it;
		try {
			chrome.runtime.sendMessage({
				type: "__trayExtActivity",
				evt: {
					type: "package", kind: plan.outName + (innerName ? " + " + innerName : ""), files: files, at: Date.now(),
					isi: { key: plan.key, isiID: plan.id, client: it.client, brand: it.brand, status: it.status, version: plan.ver, url: "" }
				}
			}, function () { void chrome.runtime.lastError; });
		} catch (e) { /* ignore */ }
	}

	/* ------------------------------ accordion ------------------------------ */
	function setupAccordion() {
		Array.prototype.forEach.call(document.querySelectorAll("section.card"), function (card) {
			var h = card.querySelector(":scope > h2");
			if (!h || card.id === "switcher") return;
			card.classList.add("collapsible");
			h.tabIndex = 0;
			h.setAttribute("role", "button");
			function apply() {
				var c = !!state.collapsed[card.id];
				card.classList.toggle("collapsed", c);
				h.setAttribute("aria-expanded", c ? "false" : "true");
				h.title = c ? "Click to expand" : "Click to collapse";
			}
			function toggle() {
				if (state.collapsed[card.id]) delete state.collapsed[card.id];
				else state.collapsed[card.id] = 1;
				apply();
				chrome.storage.local.set({ collapsed: state.collapsed });
			}
			h.addEventListener("click", toggle);
			h.addEventListener("keydown", function (e) {
				if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
			});
			card._applyCollapse = apply;
			apply();
		});
	}

	function applyAccordion() {
		Array.prototype.forEach.call(document.querySelectorAll("section.card.collapsible"), function (c) { c._applyCollapse(); });
	}

	/* ------------------------------- events ------------------------------- */
	function wire() {
		var q = $("q");
		q.addEventListener("input", function () { state.active = 0; renderResults(); });
		q.addEventListener("keydown", function (e) {
			var n = state.results.length;
			if (e.key === "ArrowDown" && n) { state.active = (state.active + 1) % n; markActive(); e.preventDefault(); }
			else if (e.key === "ArrowUp" && n) { state.active = (state.active - 1 + n) % n; markActive(); e.preventDefault(); }
			else if (e.key === "Enter" && n) { openIsi(latestInfo(state.results[state.active])); e.preventDefault(); }
			else if (e.key === "Escape") { q.value = ""; renderResults(); }
		});
		document.addEventListener("keydown", function (e) {
			var t = e.target;
			var typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
			if (e.key === "/" && !typing) { e.preventDefault(); q.focus(); q.select(); }
		});

		$("standupBtn").addEventListener("click", copyStandup);
		$("clientChip").addEventListener("click", function () { setClient(""); });
		document.addEventListener("keydown", function (e) {
			if (e.key === "Escape" && state.client && document.activeElement !== q) setClient("");
		});
		$("connectBtn").addEventListener("click", connectFolder);
		$("rescanBtn").addEventListener("click", runScan);
		$("pkgIsi").addEventListener("change", checkPackage);
		$("pkgCheck").addEventListener("click", checkPackage);
		$("pkgBuild").addEventListener("click", runBuild);
		$("daySelect").addEventListener("change", renderSummary);
		$("incFiles").addEventListener("change", renderSummary);
		$("copyBtn").addEventListener("click", function () {
			var text = $("summaryText").value;
			navigator.clipboard.writeText(text).then(function () {
				$("copyStatus").textContent = "Copied ✓";
			}, function () {
				$("summaryText").select();
				document.execCommand("copy");
				$("copyStatus").textContent = "Copied ✓";
			});
			setTimeout(function () { $("copyStatus").textContent = ""; }, 2500);
		});
		$("saveBase").addEventListener("click", function () {
			var v = $("baseUrl").value.trim();
			if (v) {
				var cut = deriveBase(v);
				if (cut) v = cut;
				if (!/\/$/.test(v)) v += "/";
			}
			state.baseUrl = v;
			chrome.storage.local.set({ baseUrl: v }).then(renderAll);
		});

		chrome.storage.onChanged.addListener(function (changes, area) {
			if (area !== "local") return;
			if (changes.recent) state.recent = changes.recent.newValue || [];
			if (changes.activity) state.activity = changes.activity.newValue || {};
			if (changes.collapsed) {
				state.collapsed = changes.collapsed.newValue || {};
				applyAccordion();
			}
			if (changes.favorites) {
				state.favorites = changes.favorites.newValue || {};
				renderFavRelated();
			}
			if (changes.recent || changes.activity) {
				renderResults();
				renderRecent();
				renderDays();
				renderSummary();
			}
		});
	}

	async function init() {
		wire();
		var data = await chrome.storage.local.get(["recent", "activity", "scan", "baseline", "baseUrl", "favorites", "pendingSince", "collapsed"]);
		state.collapsed = data.collapsed || {};
		setupAccordion();
		state.favorites = data.favorites || {};
		state.pendingSince = data.pendingSince || {};
		state.recent = data.recent || [];
		state.activity = data.activity || {};
		state.scan = data.scan || null;
		state.baseline = data.baseline || null;
		state.baseUrl = data.baseUrl || "";
		renderAll();
		$("q").focus();

		try { state.handle = (await idbGet("repo")) || null; } catch (e) { state.handle = null; }
		var perm = await updateRepoButtons();
		if (perm === "granted") runScan();
		else if (state.scan && !state.handle) $("scanStatus").textContent = "Last scan " + ago(state.scan.at) + ".";

		// Keep relative times fresh.
		setInterval(function () { renderRecent(); renderChanges(); renderFavorites(); renderPending(); }, 60000);
	}

	// Exposed for automated tests (scan a mock directory handle).
	window.__myday = { scanRepo: scanRepo, saveScan: saveScan, renderAll: renderAll, buildSummary: buildSummary, toggleFavorite: toggleFavorite, computePending: computePending, inspectPackage: inspectPackage, buildPackage: buildPackage, state: state };

	init();
})();
