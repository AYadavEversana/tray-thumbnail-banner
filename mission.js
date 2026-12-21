/*
 * Mission Control – a full-screen live wall for the team TV: KPIs, the pending
 * pipeline by age, a release radar, live activity from the viewer panels and a
 * per-client board. Updates instantly from chrome.storage, rescans the repo
 * folder every few minutes (if access was granted) and celebrates new approvals.
 * Also: rotating scenes, a "needs attention" list, approval speed from git history,
 * desktop alerts, light/large display modes and an unattended kiosk mode.
 */
(function () {
	"use strict";

	var DAY = 86400000;
	var RESCAN_MS = 5 * 60000;
	var ROTATE_MS = 30000;
	var SCENES = [
		{ id: "overview", name: "Overview", panels: ["pipelinePanel", "radarPanel", "feedPanel", "clientsPanel"] },
		{ id: "attention", name: "Attention", panels: ["attentionPanel", "speedPanel", "radarPanel"] },
		{ id: "developers", name: "Developers", panels: ["buildersPanel", "workloadPanel", "specialistsPanel"] },
		{ id: "team", name: "Team", panels: ["feedPanel", "clientsPanel", "speedPanel", "radarPanel"] }
	];
	var state = {
		scan: null, pendingSince: {}, activity: {}, favorites: {}, seen: null, handle: null, scanning: false, shown: {},
		settings: { theme: "dark", large: false, rotate: false, notify: false }, scene: 0, sceneAt: Date.now(),
		client: "", baseUrl: "", recent: [], kiosk: false, notified: {}, approval: null, approvalMsg: "", approvalBusy: false, ready: false
	};

	function $(id) { return document.getElementById(id); }
	function el(tag, cls, text) {
		var e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text != null) e.textContent = text;
		return e;
	}
	function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
	function dayKey(ts) {
		var d = new Date(ts);
		return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
	}
	function daysSince(ts) { return Math.max(0, Math.floor((startOfDay(Date.now()) - startOfDay(ts)) / DAY)); }
	function fmtTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
	function shortDate(ts) { return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" }); }
	function ago(ts) {
		var m = Math.round((Date.now() - ts) / 60000);
		if (m < 1) return "just now";
		if (m < 60) return m + " min ago";
		var h = Math.round(m / 60);
		return h < 24 ? h + " h ago" : Math.round(h / 24) + " d ago";
	}
	function cmpVer(a, b) {
		var x = String(a || "").split(/[.\-]/), y = String(b || "").split(/[.\-]/);
		for (var i = 0; i < Math.max(x.length, y.length); i++) {
			var p = parseInt(x[i], 10) || 0, q = parseInt(y[i], 10) || 0;
			if (p !== q) return p < q ? -1 : 1;
		}
		return 0;
	}
	function isis() { return state.scan ? state.scan.isis : {}; }
	function keysBy(status) {
		return Object.keys(isis()).filter(function (k) {
			var it = isis()[k];
			return it.status === status && (!state.client || (it.client || "Other") === state.client);
		});
	}

	function setClient(name) {
		state.client = name || "";
		var chip = $("filterChip");
		chip.hidden = !state.client;
		chip.textContent = state.client ? "Filtered: " + state.client + " ✕" : "";
		renderAll();
	}

	/* ------------------------------ clock ------------------------------ */
	function tick() {
		var now = new Date();
		$("clock").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
		$("dateLine").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
		var old = state.scan && Date.now() - state.scan.at > 3 * RESCAN_MS;
		$("scanAge").textContent = state.scanning ? "scanning repo…" : state.scan ? (old ? "⚠ repo scanned " + ago(state.scan.at) + " – data may be stale" : "repo scanned " + ago(state.scan.at)) : "no repo scan yet";
		$("scanAge").classList.toggle("stale", !!old && !state.scanning);
	}

	/* ------------------------------ data ------------------------------ */
	function pendingList() {
		return keysBy("pending").map(function (k) {
			var it = isis()[k];
			var ps = state.pendingSince[k];
			var since = ps && ps.at ? ps.at : it.mtime;
			var approved = isis()[k.replace(/\/pending$/, "/approved")] || null;
			var c = approved && it.version && approved.version ? cmpVer(it.version, approved.version) : 1;
			return { key: k, it: it, since: since, days: since ? daysSince(since) : 0, approved: approved, stale: !!approved && c <= 0, cmp: c };
		}).sort(function (a, b) { return (a.since || 0) - (b.since || 0); });
	}

	// Latest dated history row per approved ISI = its release date.
	function releases() {
		return keysBy("approved").map(function (k) {
			var it = isis()[k];
			var h = it.history;
			return h && h.ts ? { key: k, it: it, ts: h.ts, version: h.version || it.version } : null;
		}).filter(Boolean).sort(function (a, b) { return b.ts - a.ts; });
	}

	function today() {
		var day = state.activity[dayKey(Date.now())];
		return day ? day.isis : {};
	}

	/* ------------------------------ KPIs ------------------------------ */
	function setKpi(k, value, foot, tone) {
		var box = document.querySelector('.kpi[data-k="' + k + '"]');
		var num = box.querySelector(".num");
		var prev = state.shown[k];
		state.shown[k] = value;
		box.classList.remove("good", "warn", "bad");
		if (tone) box.classList.add(tone);
		box.querySelector(".foot").textContent = foot || "";
		if (typeof value !== "number") { num.textContent = value; return; }
		if (prev === value) { num.textContent = String(value); return; }
		countUp(num, typeof prev === "number" ? prev : 0, value);
		if (typeof prev === "number") {
			box.classList.remove("bump");
			void box.offsetWidth;
			box.classList.add("bump");
		}
	}

	function countUp(node, from, to) {
		var t0 = performance.now(), dur = 900;
		(function frame(t) {
			var p = Math.min(1, (t - t0) / dur);
			var e = 1 - Math.pow(1 - p, 3);
			node.textContent = String(Math.round(from + (to - from) * e));
			if (p < 1) requestAnimationFrame(frame);
		})(t0);
	}

	function renderKpis() {
		var hasScan = !!state.scan;
		var live = keysBy("approved").length;
		var pend = pendingList();
		var old = pend.filter(function (p) { return p.days >= 7; }).length;
		var week = releases().filter(function (r) { return r.ts >= startOfDay(Date.now()) - 6 * DAY; });
		var t = today();
		var tk = Object.keys(t);
		var images = 0, packages = 0, pkgNames = [];
		tk.forEach(function (k) {
			var e = t[k];
			Object.keys(e.downloads || {}).forEach(function (kind) { images += e.downloads[kind].images || 0; });
			if (e.packages) { packages += e.packages.count; pkgNames.push(e.isiID); }
		});
		setKpi("live", hasScan ? live : "–", hasScan ? Object.keys(isis()).length + " ISI folders in total" : "Connect the repo in My Day");
		setKpi("pending", hasScan ? pend.length : "–", !hasScan ? "" : old ? old + " waiting 7+ days" : pend.length ? "none older than a week" : "queue is clear 🎉",
			!hasScan ? "" : old ? "bad" : pend.some(function (p) { return p.days >= 3; }) ? "warn" : "good");
		setKpi("week", hasScan ? week.length : "–", week.slice(0, 3).map(function (r) { return r.it.isiID; }).join(", "), week.length ? "good" : "");
		setKpi("touched", tk.length, tk.length ? tk.map(function (k) { return t[k].isiID; }).slice(0, 3).join(", ") + (tk.length > 3 ? "…" : "") : "nothing yet today");
		setKpi("images", images, images ? "tray + top-to-bottom PNGs" : "");
		setKpi("packages", packages, pkgNames.slice(0, 3).join(", "), packages ? "good" : "");
	}

	/* ------------------------------ panels ------------------------------ */
	function renderPipeline() {
		var box = $("pipeline");
		box.textContent = "";
		var list = pendingList();
		$("pipeCount").textContent = state.scan ? "(" + list.length + ")" : "";
		if (!state.scan) { box.appendChild(el("div", "empty", "Connect the repo folder in My Day to see the pending queue.")); return; }
		if (!list.length) { box.appendChild(el("div", "empty big", "Nothing pending. All clear 🎉")); return; }
		list.forEach(function (p) {
			var tone = p.days >= 7 ? "bad" : p.days >= 3 ? "warn" : "good";
			var card = el("div", "pcard " + tone + (p.stale ? " stale" : ""));
			var top = el("div", "ptop");
			top.appendChild(el("span", "pid", p.it.isiID));
			top.appendChild(el("span", "pver", "v" + (p.it.version || "?")));
			card.appendChild(top);
			card.appendChild(el("div", "pmeta", [p.it.client, p.it.brand].filter(Boolean).join(" / ")));
			var bar = el("div", "age");
			var fill = el("div", "fill");
			fill.style.width = Math.max(4, Math.min(100, (p.days / 14) * 100)) + "%";
			bar.appendChild(fill);
			card.appendChild(bar);
			var foot = el("div", "pfoot");
			foot.appendChild(el("span", "days", p.days === 0 ? "today" : p.days + (p.days === 1 ? " day" : " days")));
			foot.appendChild(el("span", "vs", !p.approved ? "new – no approved yet" :
				p.cmp === 0 ? "⚠ same version as approved" : p.cmp < 0 ? "⚠ older than approved v" + p.approved.version : "approved is v" + p.approved.version));
			card.appendChild(foot);
			if (state.favorites[p.key]) card.appendChild(el("span", "fav", "★"));
			box.appendChild(card);
		});
	}

	function renderRadar() {
		var radar = $("radar");
		radar.textContent = "";
		var rel = releases();
		var start = startOfDay(Date.now()) - 29 * DAY;
		var counts = new Array(30).fill(0);
		rel.forEach(function (r) {
			var i = Math.round((startOfDay(r.ts) - start) / DAY);
			if (i >= 0 && i < 30) counts[i]++;
		});
		var max = Math.max(1, Math.max.apply(null, counts));
		counts.forEach(function (c, i) {
			var col = el("div", "col" + (i === 29 ? " today" : ""));
			var b = el("div", "bar");
			b.style.height = (c ? 12 + (c / max) * 88 : 3) + "%";
			if (c) b.appendChild(el("span", "n", String(c)));
			col.title = shortDate(start + i * DAY) + ": " + c + " approved";
			col.appendChild(b);
			radar.appendChild(col);
		});
		var ul = $("releases");
		ul.textContent = "";
		if (!state.scan) return;
		rel.slice(0, 7).forEach(function (r) {
			var li = el("li");
			li.appendChild(el("span", "rid", r.it.isiID));
			li.appendChild(el("span", "rver", "v" + r.version));
			li.appendChild(el("span", "rdate", daysSince(r.ts) === 0 ? "today" : shortDate(r.ts)));
			ul.appendChild(li);
		});
		if (!rel.length) ul.appendChild(el("li", "empty", "No dated approvals in history.htm yet."));
	}

	function renderFeed() {
		var ul = $("feed");
		ul.textContent = "";
		var items = [];
		[0, 1].forEach(function (back) {
			var day = state.activity[dayKey(Date.now() - back * DAY)];
			if (!day) return;
			Object.keys(day.isis).forEach(function (k) { items.push({ e: day.isis[k], back: back }); });
		});
		if (state.client) {
			var ids = {};
			Object.keys(isis()).forEach(function (k) { if ((isis()[k].client || "Other") === state.client) ids[isis()[k].isiID] = 1; });
			items = items.filter(function (x) { return ids[x.e.isiID]; });
		}
		items.sort(function (a, b) { return (b.e.lastAt || 0) - (a.e.lastAt || 0); });
		if (!items.length) { ul.appendChild(el("li", "empty", "Open an ISI viewer and activity appears here live.")); return; }
		items.slice(0, 30).forEach(function (x) {
			var e = x.e, bits = [];
			if (e.views) bits.push("viewed " + e.views + "×");
			var imgs = 0;
			Object.keys(e.downloads || {}).forEach(function (k) { imgs += e.downloads[k].images || 0; });
			if (imgs) bits.push(imgs + " images");
			if (e.packages) bits.push("📦 " + e.packages.names.join(", "));
			var li = el("li", x.back ? "old" : (Date.now() - (e.lastAt || 0) < 10 * 60000 ? "fresh" : ""));
			li.appendChild(el("span", "ft", x.back ? "yest." : fmtTime(e.lastAt)));
			li.appendChild(el("span", "fid", e.isiID));
			li.appendChild(el("span", "fst " + (e.status || ""), e.status || ""));
			li.appendChild(el("span", "fwhat", bits.join(" · ")));
			ul.appendChild(li);
		});
	}

	function renderClients() {
		var box = $("clients");
		box.textContent = "";
		if (!state.scan) { box.appendChild(el("div", "empty", "Waiting for a repo scan.")); return; }
		var by = {};
		Object.keys(isis()).forEach(function (k) {
			var it = isis()[k], c = it.client || "Other";
			var row = (by[c] = by[c] || { name: c, approved: 0, pending: 0 });
			if (it.status === "pending") row.pending++; else row.approved++;
		});
		var rows = Object.keys(by).map(function (k) { return by[k]; })
			.sort(function (a, b) { return (b.pending - a.pending) || ((b.approved + b.pending) - (a.approved + a.pending)); });
		var max = Math.max.apply(null, rows.map(function (r) { return r.approved + r.pending; }));
		rows.forEach(function (r) {
			var row = el("div", "crow");
			row.appendChild(el("span", "cname", r.name));
			var bar = el("div", "cbar");
			var a = el("div", "ca"); a.style.width = (r.approved / max) * 100 + "%";
			var p = el("div", "cp"); p.style.width = (r.pending / max) * 100 + "%";
			bar.appendChild(a); bar.appendChild(p);
			row.appendChild(bar);
			row.appendChild(el("span", "cnum", r.approved + (r.pending ? " · " + r.pending + " pending" : "")));
			row.title = "Click to list " + r.name + "'s ISIs and filter the board";
			row.style.cursor = "pointer";
			row.classList.toggle("on", state.client === r.name);
			row.addEventListener("click", function () {
				if (state.client === r.name) { setClient(""); closeProfile(); return; }
				setClient(r.name);
				openClient(r.name);
			});
			box.appendChild(row);
		});
	}

	function renderTicker() {
		var bits = [];
		var pend = pendingList();
		pend.filter(function (p) { return p.stale; }).forEach(function (p) {
			bits.push("⚠ " + p.it.isiID + " pending v" + p.it.version + (p.cmp === 0 ? " is the same version as approved" : " is older than approved v" + p.approved.version));
		});
		pend.filter(function (p) { return p.days >= 7; }).forEach(function (p) {
			bits.push("⏰ " + p.it.isiID + " has been waiting " + p.days + " days");
		});
		releases().slice(0, 3).forEach(function (r) {
			bits.push("✅ " + r.it.isiID + " v" + r.version + " approved " + (daysSince(r.ts) === 0 ? "today" : shortDate(r.ts)));
		});
		Object.keys(state.favorites).forEach(function (k) {
			var it = isis()[k];
			if (it) bits.push("★ " + it.isiID + " " + it.status + " v" + it.version);
		});
		if (!bits.length) bits.push("All systems nominal.");
		var text = bits.join("     •     ");
		var t = $("tickerText");
		if (t.textContent !== text) {
			t.textContent = text;
			t.style.animationDuration = Math.max(25, text.length / 6) + "s";
		}
	}

	function fmtDays(d) { return d < 1 ? "<1 d" : (Math.round(d * 10) / 10) + " d"; }

	function renderAttention() {
		var ul = $("attention");
		ul.textContent = "";
		var rows = [];
		pendingList().forEach(function (p) {
			var chips = [], sev = 0;
			if (p.days >= 7) { chips.push({ t: "waiting " + p.days + " days", c: "bad" }); sev = 3; }
			else if (p.days >= 3) { chips.push({ t: "aging: " + p.days + " days", c: "warn" }); sev = 2; }
			if (p.stale) {
				chips.push({ t: p.cmp === 0 ? "same version as approved" : "older than approved v" + p.approved.version, c: "bad" });
				sev = 3;
			}
			if (!p.approved && p.days >= 3) chips.push({ t: "no approved version yet", c: "warn" });
			if (!chips.length) return;
			var score = p.days + (p.stale ? 20 : 0) + (state.favorites[p.key] ? 5 : 0);
			rows.push({ p: p, chips: chips, sev: sev, score: score });
		});
		rows.sort(function (a, b) { return b.score - a.score; });
		$("attnCount").textContent = state.scan ? "(" + rows.length + ")" : "";
		if (!state.scan) { ul.appendChild(el("li", "empty", "Connect the repo folder in My Day.")); return; }
		if (!rows.length) { ul.appendChild(el("li", "empty big", "Nothing needs attention 🎉")); return; }
		rows.forEach(function (r) {
			var li = el("li");
			li.appendChild(el("span", "sev " + (r.sev >= 3 ? "bad" : "warn")));
			var mid = el("div");
			var top = el("div");
			top.appendChild(el("span", "aid", r.p.it.isiID));
			top.appendChild(el("span", "aver", "v" + (r.p.it.version || "?")));
			if (state.favorites[r.p.key]) top.appendChild(el("span", "fav2", " ★"));
			mid.appendChild(top);
			mid.appendChild(el("div", "ameta", [r.p.it.client, r.p.it.brand].filter(Boolean).join(" / ")));
			var chips = el("div", "chips");
			r.chips.forEach(function (c) { chips.appendChild(el("span", "chip " + c.c, c.t)); });
			mid.appendChild(chips);
			li.appendChild(mid);
			var d = el("div", "adays " + (r.p.days >= 7 ? "bad" : r.p.days >= 3 ? "warn" : ""), String(r.p.days));
			d.appendChild(el("small", "", r.p.days === 1 ? "day" : "days"));
			li.appendChild(d);
			ul.appendChild(li);
		});
	}

	function renderSpeed() {
		var box = $("speed");
		box.textContent = "";
		var a = state.approval;
		if (!a || !a.rows.length) {
			$("speedWindow").textContent = "";
			box.appendChild(el("div", "empty", state.approvalMsg || (state.approvalBusy ? "Reading git history…" :
				"Approval timing appears once the repo root folder is connected in My Day.")));
			return;
		}
		var sum = window.ApprovalStats.summarize(a.rows, 90, Date.now());
		$("speedWindow").textContent = sum.windowDays ? "· last " + sum.windowDays + " days" : "· all time";
		var big = el("div", "sbig");
		[[fmtDays(sum.median), "median pending → approved"], [fmtDays(sum.avg), "average"], [String(sum.count), "versions measured"]].forEach(function (x) {
			var cell = el("div");
			cell.appendChild(el("div", "v", x[0]));
			cell.appendChild(el("div", "l", x[1]));
			big.appendChild(cell);
		});
		box.appendChild(big);
		box.appendChild(el("div", "sub2", "Average by client (slowest first)"));
		var max = Math.max.apply(null, sum.perClient.map(function (c) { return c.avg; }).concat([1]));
		sum.perClient.slice(0, 6).forEach(function (c) {
			var row = el("div", "sbar" + (c.avg >= 7 ? " slow" : ""));
			row.appendChild(el("span", "cname", c.client));
			var tr = el("div", "track"), f = el("div", "fill");
			f.style.width = Math.max(4, (c.avg / max) * 100) + "%";
			tr.appendChild(f);
			row.appendChild(tr);
			row.appendChild(el("span", "n", fmtDays(c.avg) + " · " + c.count));
			box.appendChild(row);
		});
		box.appendChild(el("div", "sub2", "Slowest approvals"));
		sum.slowest.forEach(function (r) {
			var row = el("div", "slow-row");
			row.appendChild(el("b", "", r.id + " v" + r.version));
			row.appendChild(el("span", "", fmtDays(r.days)));
			box.appendChild(row);
		});
		if (state.approvalMsg) box.appendChild(el("div", "empty", state.approvalMsg));
	}

	function devData() {
		var a = state.approval;
		if (!a || !a.events || !a.events.length) return null;
		var bases = pendingList().map(function (p) { return p.key.replace(/\/pending$/, ""); });
		var devs = window.ApprovalStats.devStats(a, bases, Date.now()).filter(function (d) { return d.builds + d.updates > 0; });
		return devs.length ? { a: a, devs: devs } : null;
	}

	function emptyDev(box) {
		box.textContent = "";
		box.appendChild(el("div", "empty", state.approvalMsg || (state.approvalBusy ? "Reading git history…" :
			"Developer stats appear once the repo root folder is connected in My Day.")));
	}

	function spark(months, max) {
		var s = el("span", "spark");
		months.forEach(function (n) {
			var i = el("i");
			i.style.height = (n ? Math.max(12, (n / max) * 100) : 6) + "%";
			if (n) i.classList.add("on");
			s.appendChild(i);
		});
		s.title = "Builds + updates per month, last 6 months: " + months.join(", ");
		return s;
	}

	function topOf(devs, field) {
		var best = null;
		devs.forEach(function (d) { if (d[field] && (!best || d[field] > best[field])) best = d; });
		return best;
	}

	function renderBuilders() {
		var box = $("builders");
		var dd = devData();
		if (!dd) { $("buildersNote").textContent = ""; emptyDev(box); return; }
		var devs = dd.devs;
		box.textContent = "";
		$("buildersNote").textContent = "· " + devs.reduce(function (n, d) { return n + d.builds; }, 0) + " ISIs built";
		var stars = el("div", "stars");
		[["Developer of the week", topOf(devs, "week"), "week"], ["Developer of the month", topOf(devs, "month"), "month"]].forEach(function (x) {
			var c = el("div", "star");
			c.appendChild(el("small", "", "🏆 " + x[0]));
			c.appendChild(el("b", "", x[1] ? x[1].name : "—"));
			c.appendChild(el("span", "", x[1] ? x[1][x[2]] + " builds + updates" : "no activity"));
			stars.appendChild(c);
		});
		box.appendChild(stars);
		var maxM = Math.max.apply(null, devs.map(function (d) { return Math.max.apply(null, d.months); }).concat([1]));
		var max = Math.max(devs[0].builds, 1);
		devs.forEach(function (d, i) {
			var row = el("div", "dev-row");
			row.tabIndex = 0;
			row.title = "Click for " + d.name + "'s profile";
			row.appendChild(el("span", "rank", String(i + 1)));
			var mid = el("div", "dev-mid");
			var top = el("div", "dev-top");
			top.appendChild(el("b", "", d.name));
			if (d.streak > 1) top.appendChild(el("span", "chip warn", "🔥 " + d.streak + " week streak"));
			if (d.pending) top.appendChild(el("span", "chip", d.pending + " pending now"));
			mid.appendChild(top);
			var tr = el("div", "track"), f = el("div", "fill");
			f.style.width = Math.max(4, (d.builds / max) * 100) + "%";
			tr.appendChild(f);
			mid.appendChild(tr);
			var bits = [d.updates + " updates", d.reworks + " reworks"];
			if (d.authored) bits.push(d.approved + "/" + d.authored + " approved" + (d.approved ? " · median " + fmtDays(d.medianDays) : ""));
			mid.appendChild(el("small", "", bits.join(" · ")));
			row.appendChild(mid);
			row.appendChild(spark(d.months, maxM));
			var n = el("div", "dev-n", String(d.builds));
			n.appendChild(el("small", "", d.builds === 1 ? "build" : "builds"));
			row.appendChild(n);
			row.addEventListener("click", function () { openProfile(d.key); });
			row.addEventListener("keydown", function (e) { if (e.key === "Enter") openProfile(d.key); });
			box.appendChild(row);
		});
	}

	function renderWorkload() {
		var box = $("workload");
		var dd = devData();
		if (!dd) { emptyDev(box); return; }
		box.textContent = "";
		var list = dd.devs.filter(function (d) { return d.pending; }).sort(function (a, b) { return b.pending - a.pending; });
		var known = list.reduce(function (n, d) { return n + d.pending; }, 0);
		var total = pendingList().length;
		$("workloadNote").textContent = "· " + total + " pending";
		if (!list.length) { box.appendChild(el("div", "empty", "No pending ISIs can be matched to a developer.")); return; }
		var max = list[0].pending;
		list.forEach(function (d) {
			var row = el("div", "sbar" + (d.pending === max && list.length > 1 ? " slow" : ""));
			row.appendChild(el("span", "cname", d.name));
			var tr = el("div", "track"), f = el("div", "fill");
			f.style.width = Math.max(6, (d.pending / max) * 100) + "%";
			tr.appendChild(f);
			row.appendChild(tr);
			row.appendChild(el("span", "n", String(d.pending)));
			box.appendChild(row);
		});
		if (total > known) box.appendChild(el("div", "sub2", (total - known) + " pending without a known developer"));
		var free = dd.devs.filter(function (d) { return !d.pending && d.last >= Date.now() - 60 * 864e5; });
		if (free.length) box.appendChild(el("div", "sub2", "Free capacity: " + free.map(function (d) { return d.name; }).join(", ")));
	}

	function renderSpecialists() {
		var box = $("specialists");
		var a = state.approval;
		if (!a || !a.events || !a.events.length) { emptyDev(box); return; }
		box.textContent = "";
		var list = window.ApprovalStats.clientStats(a);
		var singles = list.filter(function (c) { return c.devCount === 1; }).length;
		$("specialistsNote").textContent = singles ? "· " + singles + " with one developer" : "";
		list.forEach(function (c) {
			var row = el("div", "spec-row");
			row.appendChild(el("b", "", c.client));
			var who = el("span", "who", c.top + " · " + Math.round(c.share * 100) + "%");
			row.appendChild(who);
			if (c.devCount === 1) row.appendChild(el("span", "chip bad", "⚠ one developer"));
			else row.appendChild(el("span", "chip", c.devCount + " developers"));
			row.title = c.soleIsis + " of " + c.isiCount + " ISIs were only ever worked on by one person";
			box.appendChild(row);
		});
	}

	function renderDevs() {
		renderBuilders();
		renderWorkload();
		renderSpecialists();
	}

	function openProfile(k) {
		var dd = devData();
		if (!dd) return;
		var d = dd.devs.filter(function (x) { return x.key === k; })[0];
		if (!d) return;
		state.profile = k;
		var box = $("profileBody");
		box.textContent = "";
		$("profileName").textContent = d.name;
		var grid = el("div", "pstats");
		[[d.builds, "initial builds"], [d.updates, "updates"], [d.reworks, "reworks"],
			[d.approved + "/" + d.authored, "versions approved"], [d.approved ? fmtDays(d.medianDays) : "–", "median to approve"],
			[d.streak ? d.streak + " wk" : "–", "streak"]].forEach(function (x) {
			var c = el("div", "pstat");
			c.appendChild(el("div", "v", String(x[0])));
			c.appendChild(el("div", "l", x[1]));
			grid.appendChild(c);
		});
		box.appendChild(grid);
		var maxM = Math.max.apply(null, d.months.concat([1]));
		var tl = el("div", "ptrend");
		var now = new Date();
		d.months.forEach(function (n, i) {
			var col = el("div", "pcol");
			var bar = el("i");
			bar.style.height = (n ? Math.max(8, (n / maxM) * 100) : 3) + "%";
			col.appendChild(el("span", "", String(n || "")));
			col.appendChild(bar);
			col.appendChild(el("small", "", new Date(now.getFullYear(), now.getMonth() - (5 - i), 1).toLocaleDateString(undefined, { month: "short" })));
			tl.appendChild(col);
		});
		box.appendChild(el("div", "sub2", "Builds + updates per month"));
		box.appendChild(tl);
		box.appendChild(el("div", "sub2", "Clients"));
		var cl = el("div", "pclients");
		d.clientList.forEach(function (c) { cl.appendChild(el("span", "chip", c + " · " + d.clients[c])); });
		box.appendChild(cl);
		box.appendChild(el("div", "sub2", "Timeline"));
		d.events.slice().sort(function (x, y) { return y.time - x.time; }).slice(0, 60).forEach(function (e) {
			var r = el("div", "tl-row " + e.kind);
			r.appendChild(el("span", "k", e.kind));
			r.appendChild(el("b", "", e.id));
			r.appendChild(el("span", "c", e.client));
			r.appendChild(el("span", "t", new Date(e.time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })));
			box.appendChild(r);
		});
		$("profile").hidden = false;
	}

	/* ------------------------------ row actions ------------------------------ */
	function deriveBase(url) {
		var i = (url || "").indexOf("/clients/");
		return i >= 0 ? url.slice(0, i + 1) : "";
	}

	function viewerBase() {
		if (state.baseUrl) return state.baseUrl;
		for (var i = 0; i < state.recent.length; i++) {
			var b = deriveBase(state.recent[i].url);
			if (b) return b;
		}
		return "";
	}

	// Activity keys may not be repo keys, so fall back to matching by ISI id.
	function resolveKey(key, id) {
		if (isis()[key]) return key;
		var hit = Object.keys(isis()).filter(function (k) { return isis()[k].isiID === id; });
		return hit.filter(function (k) { return isis()[k].status === "pending"; })[0] || hit[0] || "";
	}

	function addActions(row, key, id) {
		var k = resolveKey(key, id), it = isis()[k];
		if (!it) return;
		var box = el("span", "acts");
		var base = viewerBase();
		var add = function (label, title, fn) {
			var b = el("button", "act", label);
			b.type = "button";
			b.title = title;
			b.addEventListener("click", function (e) { e.stopPropagation(); fn(); });
			box.appendChild(b);
		};
		if (base && k.split("/").length > 2) {
			add("Open", "Open the screenshot preview", function () {
				chrome.tabs.create({ url: base + "clients/" + k.split("/").map(encodeURIComponent).join("/") + "/lib/toptobottomviewer/index.htm?isiID=" + encodeURIComponent(it.isiID) + (it.version ? "&isiVer=" + encodeURIComponent(it.version) : "") });
			});
		}
		if (it.status === "pending") {
			add("Release", "Open the Release page for this ISI (preview, rehearse, release)", function () {
				chrome.tabs.create({ url: chrome.runtime.getURL("release.html?isi=" + encodeURIComponent(k.replace(/\/pending$/, ""))) });
			});
		}
		row.appendChild(box);
	}

	// Click a KPI card to list the ISIs behind its number in the side panel.
	function kpiRows(k) {
		var t = today(), rows = [];
		var fromKey = function (key, extra) {
			var it = isis()[key] || {};
			return { key: key, id: it.isiID || key, client: it.client || key.split("/")[0], extra: extra || (it.version ? "v" + it.version : "") };
		};
		if (k === "live") rows = keysBy("approved").map(function (key) { return fromKey(key); });
		else if (k === "pending") rows = pendingList().map(function (p) { return fromKey(p.key, (p.it.version ? "v" + p.it.version + " · " : "") + p.days + "d pending"); });
		else if (k === "week") rows = releases().filter(function (r) { return r.ts >= startOfDay(Date.now()) - 6 * DAY; }).map(function (r) {
			return fromKey(r.key, "v" + r.version + " · " + new Date(r.ts).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
		});
		else Object.keys(t).forEach(function (key) {
			var e = t[key], n = 0;
			Object.keys(e.downloads || {}).forEach(function (kind) { n += e.downloads[kind].images || 0; });
			if (k === "images" && !n) return;
			if (k === "packages" && !e.packages) return;
			rows.push({ key: key, id: e.isiID, client: e.client || key.split("/")[0], extra: k === "images" ? n + " images" : k === "packages" ? e.packages.count + " package(s)" : "" });
		});
		return rows.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
	}

	function openKpi(k) {
		var box = $("profileBody"), rows = kpiRows(k);
		state.profile = "";
		box.textContent = "";
		$("profileName").textContent = document.querySelector('.kpi[data-k="' + k + '"] .label').textContent + " · " + rows.length;
		if (!rows.length) box.appendChild(el("div", "sub2", "Nothing to show yet."));
		rows.forEach(function (r) {
			var row = el("div", "tl-row");
			row.appendChild(el("b", "", r.id));
			row.appendChild(el("span", "c", r.client));
			row.appendChild(el("span", "t", r.extra));
			addActions(row, r.key, r.id);
			box.appendChild(row);
		});
		$("profile").hidden = false;
	}

	function openClient(name) {
		var box = $("profileBody");
		state.profile = "";
		box.textContent = "";
		var list = Object.keys(isis()).filter(function (k) { return (isis()[k].client || "Other") === name; })
			.map(function (k) { return { key: k, it: isis()[k] }; })
			.sort(function (a, b) { return (a.it.status === "pending" ? 0 : 1) - (b.it.status === "pending" ? 0 : 1) || (a.it.isiID < b.it.isiID ? -1 : 1); });
		$("profileName").textContent = name + " · " + list.length + " ISIs";
		list.forEach(function (x) {
			var row = el("div", "tl-row " + (x.it.status === "pending" ? "update" : ""));
			row.appendChild(el("span", "k", x.it.status === "pending" ? "pending" : "live"));
			row.appendChild(el("b", "", x.it.isiID));
			row.appendChild(el("span", "t", x.it.version ? "v" + x.it.version : ""));
			addActions(row, x.key, x.it.isiID);
			box.appendChild(row);
		});
		$("profile").hidden = false;
	}

	function closeProfile() { state.profile = ""; $("profile").hidden = true; }

	// Celebrate when a developer reaches a new build milestone (the first run only records them).
	function checkMilestones() {
		var dd = devData();
		if (!dd) return;
		var seen = state.milestones, fresh = !seen, next = {}, hit = null;
		seen = seen || {};
		dd.devs.forEach(function (d) {
			var lvl = window.ApprovalStats.milestone(d.builds);
			next[d.key] = lvl;
			if (!fresh && lvl > (seen[d.key] || 0)) hit = { d: d, lvl: lvl };
		});
		if (fresh || hit) {
			state.milestones = next;
			chrome.storage.local.set({ devMilestones: next });
		}
		if (hit) celebrate(hit.d.name + " reached " + hit.lvl + " initial builds!", "Milestone unlocked");
	}

	async function refreshApproval() {
		if (state.approvalBusy || !state.handle || !state.scan || !window.GitRepo) return;
		if ((await permission()) !== "granted") return;
		if (state.handle.name === "clients") {
			state.approvalMsg = "Connect the repo root folder (the one that holds .git) in My Day to measure approval speed.";
			renderSpeed();
			renderDevs();
			return;
		}
		state.approvalBusy = true;
		renderSpeed();
		renderDevs();
		try {
			var bases = {};
			Object.keys(isis()).forEach(function (k) { bases[k.replace(/\/(approved|pending)$/, "")] = 1; });
			var fresh = await window.ApprovalStats.refresh(state.handle, Object.keys(bases), state.approval);
			if (fresh !== state.approval) {
				state.approval = fresh;
				await chrome.storage.local.set({ approvalStats: fresh });
			}
			state.approvalMsg = "";
		} catch (err) {
			state.approvalMsg = "Approval speed unavailable: " + (err && err.message ? err.message : err);
		} finally {
			state.approvalBusy = false;
			renderSpeed();
			renderDevs();
			checkMilestones();
		}
	}

	/* ------------------------------ scenes ------------------------------ */
	function applyScene(i) {
		state.scene = (i + SCENES.length) % SCENES.length;
		state.sceneAt = Date.now();
		var sc = SCENES[state.scene];
		document.querySelector("main").dataset.scene = sc.id;
		document.querySelectorAll("main .panel").forEach(function (p) { p.hidden = sc.panels.indexOf(p.id) < 0; });
		document.querySelectorAll("#scenes button").forEach(function (b, n) { b.classList.toggle("on", n === state.scene); });
		document.querySelectorAll(".scroller").forEach(function (s) { s.scrollTop = 0; s._scroll = null; });
	}

	function attentionCount() {
		return pendingList().filter(function (p) { return p.days >= 3 || p.stale; }).length;
	}

	function rotating() { return state.kiosk || state.settings.rotate; }

	function rotateTick() {
		var bar = $("rotateBar");
		bar.hidden = !rotating();
		if (!rotating()) return;
		var p = Math.min(1, (Date.now() - state.sceneAt) / ROTATE_MS);
		bar.firstElementChild.style.width = p * 100 + "%";
		if (p < 1) return;
		var next = state.scene + 1;
		if (SCENES[next % SCENES.length].id === "attention" && !attentionCount()) next++;
		applyScene(next);
	}

	/* ------------------------------ settings ------------------------------ */
	function applySettings() {
		document.body.classList.toggle("light", state.settings.theme === "light");
		document.documentElement.classList.toggle("large", !!state.settings.large);
		$("themeBtn").classList.toggle("on", state.settings.theme === "light");
		$("largeBtn").classList.toggle("on", !!state.settings.large);
		$("rotateBtn").classList.toggle("on", !!state.settings.rotate);
		$("notifyBtn").classList.toggle("on", !!state.settings.notify);
		$("kioskBtn").classList.toggle("on", state.kiosk);
	}

	function saveSettings() {
		applySettings();
		chrome.storage.local.set({ missionSettings: state.settings });
	}

	/* ------------------------------ desktop alerts ------------------------------ */
	var iconUrl = "";
	function icon() {
		if (iconUrl) return iconUrl;
		var c = document.createElement("canvas");
		c.width = c.height = 128;
		var g = c.getContext("2d");
		var grad = g.createLinearGradient(0, 0, 128, 128);
		grad.addColorStop(0, "#14b8a6");
		grad.addColorStop(1, "#7c3aed");
		g.fillStyle = grad;
		g.fillRect(0, 0, 128, 128);
		g.font = "80px sans-serif";
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.fillText("🛰", 64, 70);
		iconUrl = c.toDataURL("image/png");
		return iconUrl;
	}

	function notify(id, title, message) {
		try {
			chrome.notifications.create(id, { type: "basic", iconUrl: icon(), title: title, message: message, priority: 1 });
		} catch (e) { /* notifications unavailable */ }
	}

	// Alert keys remember what was already announced, so each event fires once.
	function alertKeys() {
		var out = [];
		pendingList().forEach(function (p) {
			if (p.days >= 7) out.push({ k: "old|" + p.key + "|" + (p.since ? startOfDay(p.since) : 0), text: "⏰ " + p.it.isiID + " has been pending " + p.days + " days" });
			if (p.stale) out.push({ k: "stale|" + p.key + "|" + p.it.version, text: "⚠ " + p.it.isiID + " pending v" + p.it.version + (p.cmp === 0 ? " is the same version as approved" : " is older than approved v" + p.approved.version) });
		});
		return out;
	}

	function checkAlerts(baseline) {
		if (!state.settings.notify || !state.ready) return;
		var fresh = alertKeys().filter(function (a) { return !state.notified[a.k]; });
		if (!fresh.length) return;
		fresh.forEach(function (a) { state.notified[a.k] = Date.now(); });
		chrome.storage.local.set({ missionNotified: state.notified });
		if (baseline) return;
		if (fresh.length <= 3) fresh.forEach(function (a) { notify(a.k, "Mission Control", a.text); });
		else notify("batch|" + Date.now(), "Mission Control", fresh.length + " ISIs need attention:\n" + fresh.slice(0, 3).map(function (a) { return a.text; }).join("\n"));
	}

	function toggleNotify() {
		state.settings.notify = !state.settings.notify;
		saveSettings();
		if (state.settings.notify) {
			checkAlerts(true);
			notify("on", "Mission Control alerts are on", "You'll be notified about ISIs pending 7+ days, version mismatches and new approvals while this page is open.");
		}
	}

	/* ------------------------------ kiosk ------------------------------ */
	var wake = null, idleTimer = 0;
	async function holdScreen() {
		try { if (navigator.wakeLock && state.kiosk && !wake) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", function () { wake = null; }); } } catch (e) { wake = null; }
	}

	function setKiosk(on) {
		state.kiosk = on;
		document.body.classList.toggle("kiosk", on);
		var u = new URL(location.href);
		if (on) u.searchParams.set("kiosk", "1"); else u.searchParams.delete("kiosk");
		history.replaceState(null, "", u);
		if (on) {
			holdScreen();
			if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {});
			state.sceneAt = Date.now();
			updateNotice();
		} else {
			if (wake) { wake.release(); wake = null; }
			if (document.fullscreenElement) document.exitFullscreen();
			$("kioskHint").hidden = true;
			document.body.classList.remove("idle");
		}
		applySettings();
		rotateTick();
	}

	function wakeKiosk() {
		document.body.classList.remove("idle");
		clearTimeout(idleTimer);
		if (state.kiosk) idleTimer = setTimeout(function () { document.body.classList.add("idle"); }, 3000);
	}

	function renderAll() {
		renderKpis();
		renderPipeline();
		renderAttention();
		renderSpeed();
		renderDevs();
		renderRadar();
		renderFeed();
		renderClients();
		renderTicker();
		tick();
		checkAlerts();
	}

	/* ------------------------------ celebrations ------------------------------ */
	function approvedVersions(scan) {
		var out = {};
		if (!scan) return out;
		Object.keys(scan.isis).forEach(function (k) {
			var it = scan.isis[k];
			if (it.status === "approved") out[k] = it.version || "";
		});
		return out;
	}

	// New approved ISIs or version bumps since the wall last looked.
	async function checkReleases() {
		if (!state.scan) return;
		var now = approvedVersions(state.scan);
		var seen = state.seen;
		var wins = [];
		if (seen) {
			Object.keys(now).forEach(function (k) {
				if (!(k in seen) || (now[k] && seen[k] && cmpVer(now[k], seen[k]) > 0)) {
					wins.push({ isiID: state.scan.isis[k].isiID, version: now[k], isNew: !(k in seen) });
				}
			});
		}
		state.seen = now;
		await chrome.storage.local.set({ missionSeen: now });
		if (wins.length) {
			if (state.settings.notify) notify("rel|" + Date.now(), "🚀 New approved version", wins.slice(0, 3).map(function (w) { return w.isiID + " v" + w.version; }).join(", ") + (wins.length > 3 ? " +" + (wins.length - 3) + " more" : ""));
			celebrate("🚀 " + wins[0].isiID + " v" + wins[0].version + (wins[0].isNew ? " is live" : " approved"),
				wins.length > 1 ? "+" + (wins.length - 1) + " more: " + wins.slice(1).map(function (w) { return w.isiID; }).join(", ") : "New approved version in the repo");
		}
	}

	function celebrate(title, sub) {
		var box = $("celebrate");
		$("celebrateTitle").textContent = title;
		$("celebrateSub").textContent = sub || "";
		box.hidden = false;
		box.classList.remove("show");
		void box.offsetWidth;
		box.classList.add("show");
		confetti($("confetti"), 4200);
		clearTimeout(state.celebrateTimer);
		state.celebrateTimer = setTimeout(function () { box.hidden = true; }, 6000);
	}

	function confetti(canvas, dur) {
		var w = canvas.width = innerWidth, h = canvas.height = innerHeight;
		var ctx = canvas.getContext("2d");
		var colors = ["#5ee6d0", "#a78bfa", "#facc15", "#fb7185", "#60a5fa", "#4ade80"];
		var parts = [];
		for (var i = 0; i < 260; i++) {
			parts.push({
				x: w / 2 + (Math.random() - 0.5) * 200, y: h * 0.55,
				vx: (Math.random() - 0.5) * 22, vy: -8 - Math.random() * 18,
				r: 4 + Math.random() * 6, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4,
				c: colors[i % colors.length]
			});
		}
		var t0 = performance.now();
		(function frame(t) {
			ctx.clearRect(0, 0, w, h);
			parts.forEach(function (p) {
				p.vy += 0.45; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
				ctx.save();
				ctx.translate(p.x, p.y);
				ctx.rotate(p.a);
				ctx.fillStyle = p.c;
				ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
				ctx.restore();
			});
			if (t - t0 < dur) requestAnimationFrame(frame);
			else ctx.clearRect(0, 0, w, h);
		})(t0);
	}

	/* ------------------------------ repo rescans ------------------------------ */
	async function loadHandle() {
		try { state.handle = (await window.IsiRepo.idbGet("repo")) || null; } catch (e) { state.handle = null; }
		await updateNotice();
	}

	async function permission() {
		if (!state.handle) return "none";
		try { return await state.handle.queryPermission({ mode: "read" }); } catch (e) { return "denied"; }
	}

	async function updateNotice() {
		var n = $("notice"), perm = await permission();
		n.hidden = true;
		n.onclick = null;
		if (perm === "none") {
			n.hidden = false;
			n.textContent = state.scan ? "Showing the last My Day scan. Connect the repo folder in My Day for automatic rescans." :
				"Connect your repo folder in My Day to light up the wall.";
		} else if (perm !== "granted") {
			n.hidden = false;
			n.textContent = "Click here to allow repo access, so the wall rescans every 5 minutes.";
			n.onclick = async function () {
				if ((await state.handle.requestPermission({ mode: "read" })) === "granted") { n.hidden = true; rescan(); }
			};
		}
		$("rescanBtn").hidden = perm !== "granted";
		var hint = $("kioskHint");
		hint.hidden = !(state.kiosk && perm !== "granted");
		if (!hint.hidden) hint.textContent = perm === "none" ? "Connect the repo folder in My Day to light up the wall." : "Tap anywhere to reconnect the repo folder.";
		return perm;
	}

	async function rescan() {
		if (state.scanning || (await permission()) !== "granted") return;
		state.scanning = true;
		tick();
		try {
			var found = await window.IsiRepo.scanRepo(state.handle, function () {});
			var stored = await chrome.storage.local.get(["scan", "baseline", "pendingSince"]);
			var next = window.IsiRepo.nextScan(stored, found, state.handle.name, Date.now());
			// storage.onChanged re-renders the wall.
			await chrome.storage.local.set({ scan: next.scan, baseline: next.baseline, pendingSince: next.pendingSince });
			refreshApproval();
		} catch (err) {
			$("notice").hidden = false;
			$("notice").textContent = "Rescan failed: " + (err && err.message ? err.message : err);
		} finally {
			state.scanning = false;
			tick();
		}
	}

	/* ------------------------------ auto-scroll ------------------------------ */
	// Long lists drift slowly so the whole queue is visible on a wall screen.
	function autoScroll() {
		document.querySelectorAll(".scroller").forEach(function (s) {
			if (s.matches(":hover") || s.scrollHeight <= s.clientHeight + 4) return;
			var st = s._scroll || (s._scroll = { dir: 1, wait: 60 });
			if (st.wait > 0) { st.wait--; return; }
			s.scrollTop += st.dir;
			if (s.scrollTop + s.clientHeight >= s.scrollHeight - 1 || s.scrollTop <= 0) { st.dir = -st.dir; st.wait = 80; }
		});
	}

	/* ------------------------------ digest ------------------------------ */
	function buildDigest() {
		var d = new Date(), pend = pendingList(), wk = releases().filter(function (r) { return r.ts >= startOfDay(Date.now()) - 6 * DAY; });
		var stuck = pend.filter(function (p) { return p.days >= 7; });
		var line = function (p) { return "• " + p.it.isiID + " v" + (p.it.version || "?") + " – " + (p.days === 0 ? "today" : p.days + "d") + (p.stale ? " ⚠ not newer than approved" : ""); };
		var out = ["📊 ISI status – " + d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + (state.client ? " (" + state.client + ")" : "")];
		out.push("", "Live (approved): " + keysBy("approved").length + " · Pending: " + pend.length + " · Approved in last 7 days: " + wk.length);
		out.push("", "✅ Approved in last 7 days (" + wk.length + ")");
		out = out.concat(wk.length ? wk.map(function (r) { return "• " + r.it.isiID + " v" + r.version + " – " + shortDate(r.ts); }) : ["• none"]);
		out.push("", "⏳ Pending (" + pend.length + ")");
		out = out.concat(pend.length ? pend.map(line) : ["• none – queue is clear 🎉"]);
		if (stuck.length) {
			out.push("", "⏰ Waiting 7+ days (" + stuck.length + ")");
			out = out.concat(stuck.map(line));
		}
		return out.join("\n");
	}

	async function copyDigest() {
		var b = $("digestBtn"), text = buildDigest();
		try { await navigator.clipboard.writeText(text); b.textContent = "✓"; }
		catch (e) { b.textContent = "✕"; }
		setTimeout(function () { b.textContent = "📋"; }, 1500);
	}

	/* ------------------------------ init ------------------------------ */
	function toggleFullscreen() {
		if (document.fullscreenElement) document.exitFullscreen();
		else document.documentElement.requestFullscreen().catch(function () {});
	}

	async function init() {
		var data = await chrome.storage.local.get(["scan", "pendingSince", "activity", "favorites", "missionSeen", "missionSettings", "missionNotified", "approvalStats", "devMilestones", "recent", "baseUrl"]);
		state.recent = data.recent || [];
		state.baseUrl = data.baseUrl || "";
		state.settings = Object.assign(state.settings, data.missionSettings || {});
		state.notified = data.missionNotified || {};
		state.approval = data.approvalStats || null;
		state.milestones = data.devMilestones || null;
		state.kiosk = new URLSearchParams(location.search).get("kiosk") === "1";
		document.body.classList.toggle("kiosk", state.kiosk);
		SCENES.forEach(function (sc, i) {
			var b = el("button", "", sc.name);
			b.type = "button";
			b.addEventListener("click", function () { applyScene(i); });
			$("scenes").appendChild(b);
		});
		applySettings();
		applyScene(0);
		state.scan = data.scan || null;
		state.pendingSince = data.pendingSince || {};
		state.activity = data.activity || {};
		state.favorites = data.favorites || {};
		state.seen = data.missionSeen || null;
		renderAll();
		await checkReleases();
		await loadHandle();
		state.ready = true;
		if (state.kiosk) { holdScreen(); wakeKiosk(); updateNotice(); }
		refreshApproval();

		chrome.storage.onChanged.addListener(function (changes, area) {
			if (area !== "local") return;
			var relevant = false;
			if (changes.missionSettings && changes.missionSettings.newValue) { state.settings = Object.assign(state.settings, changes.missionSettings.newValue); applySettings(); }
			if (changes.scan) { state.scan = changes.scan.newValue || null; relevant = true; }
			if (changes.pendingSince) { state.pendingSince = changes.pendingSince.newValue || {}; relevant = true; }
			if (changes.favorites) { state.favorites = changes.favorites.newValue || {}; relevant = true; }
			if (changes.activity) {
				var before = packagesToday(state.activity);
				state.activity = changes.activity.newValue || {};
				var after = packagesToday(state.activity);
				if (after.count > before.count) celebrate("📦 " + after.last + " packaged", "Zip built and ready to send");
				relevant = true;
			}
			if (relevant) renderAll();
			if (changes.scan) { checkReleases(); updateNotice(); }
		});

		$("fsBtn").addEventListener("click", toggleFullscreen);
		$("rotateBtn").addEventListener("click", function () { state.settings.rotate = !state.settings.rotate; state.sceneAt = Date.now(); saveSettings(); });
		$("notifyBtn").addEventListener("click", toggleNotify);
		$("themeBtn").addEventListener("click", function () { state.settings.theme = state.settings.theme === "light" ? "dark" : "light"; saveSettings(); });
		$("profileClose").addEventListener("click", closeProfile);
		document.querySelectorAll(".kpi").forEach(function (box) {
			box.title = "Click to see which ISIs";
			box.addEventListener("click", function () { openKpi(box.dataset.k); });
		});
		$("largeBtn").addEventListener("click", function () { state.settings.large = !state.settings.large; saveSettings(); });
		$("kioskBtn").addEventListener("click", function () { setKiosk(!state.kiosk); });
		document.addEventListener("mousemove", wakeKiosk);
		document.addEventListener("visibilitychange", function () {
			if (document.hidden) return;
			holdScreen();
			if (state.scan && Date.now() - state.scan.at > RESCAN_MS) permission().then(function (p) { if (p === "granted") rescan(); });
		});
		$("digestBtn").addEventListener("click", copyDigest);
		$("filterChip").addEventListener("click", function () { setClient(""); });
		// In kiosk mode a click anywhere restores what a browser restart or sleep may have revoked.
		document.addEventListener("click", async function (e) {
			if (!state.kiosk || e.target.closest("nav")) return;
			if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {});
			if (state.handle && (await permission()) === "prompt") {
				if ((await state.handle.requestPermission({ mode: "read" })) === "granted") { updateNotice(); rescan(); }
			}
		});
		$("rescanBtn").addEventListener("click", rescan);
		document.addEventListener("keydown", function (e) {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			var k = e.key.toLowerCase();
			if (k === "f") toggleFullscreen();
			else if (k === "r") $("rotateBtn").click();
			else if (k === "n") toggleNotify();
			else if (k === "t") $("themeBtn").click();
			else if (k === "l") $("largeBtn").click();
			else if (k === "escape") { if ($("profile").hidden && state.client) setClient(""); else closeProfile(); }
			else if (k === "k") setKiosk(!state.kiosk);
			else if (/^[1-9]$/.test(k) && +k <= SCENES.length) applyScene(+k - 1);
		});
		setInterval(rotateTick, 250);
		setInterval(tick, 1000);
		setInterval(autoScroll, 50);
		setInterval(renderAll, 60000);
		setInterval(function () { updateNotice().then(function (p) { if (p === "granted") rescan(); }); }, RESCAN_MS);
		if ((await permission()) === "granted" && (!state.scan || Date.now() - state.scan.at > RESCAN_MS)) rescan();
	}

	function packagesToday(activity) {
		var day = activity[dayKey(Date.now())], count = 0, last = "", lastAt = 0;
		if (day) Object.keys(day.isis).forEach(function (k) {
			var e = day.isis[k];
			if (!e.packages) return;
			count += e.packages.count;
			if ((e.lastAt || 0) >= lastAt) { lastAt = e.lastAt || 0; last = e.isiID; }
		});
		return { count: count, last: last };
	}

	// Exposed for automated tests.
	window.__mission = { state: state, renderAll: renderAll, celebrate: celebrate, checkReleases: checkReleases, applyScene: applyScene, refreshApproval: refreshApproval, checkAlerts: checkAlerts, setKiosk: setKiosk, rotateTick: rotateTick, alertKeys: alertKeys };

	init();
})();
