/*
 * Mission Control – a full-screen live wall for the team TV: KPIs, the pending
 * pipeline by age, a release radar, live activity from the viewer panels and a
 * per-client board. Updates instantly from chrome.storage, rescans the repo
 * folder every few minutes (if access was granted) and celebrates new approvals.
 */
(function () {
	"use strict";

	var DAY = 86400000;
	var RESCAN_MS = 5 * 60000;
	var state = { scan: null, pendingSince: {}, activity: {}, favorites: {}, seen: null, handle: null, scanning: false, shown: {} };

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
	function keysBy(status) { return Object.keys(isis()).filter(function (k) { return isis()[k].status === status; }); }

	/* ------------------------------ clock ------------------------------ */
	function tick() {
		var now = new Date();
		$("clock").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
		$("dateLine").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
		$("scanAge").textContent = state.scanning ? "scanning repo…" : state.scan ? "repo scanned " + ago(state.scan.at) : "no repo scan yet";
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

	function renderAll() {
		renderKpis();
		renderPipeline();
		renderRadar();
		renderFeed();
		renderClients();
		renderTicker();
		tick();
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

	/* ------------------------------ init ------------------------------ */
	function toggleFullscreen() {
		if (document.fullscreenElement) document.exitFullscreen();
		else document.documentElement.requestFullscreen().catch(function () {});
	}

	async function init() {
		var data = await chrome.storage.local.get(["scan", "pendingSince", "activity", "favorites", "missionSeen"]);
		state.scan = data.scan || null;
		state.pendingSince = data.pendingSince || {};
		state.activity = data.activity || {};
		state.favorites = data.favorites || {};
		state.seen = data.missionSeen || null;
		renderAll();
		await checkReleases();
		await loadHandle();

		chrome.storage.onChanged.addListener(function (changes, area) {
			if (area !== "local") return;
			var relevant = false;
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
		$("rescanBtn").addEventListener("click", rescan);
		document.addEventListener("keydown", function (e) {
			if (e.key === "f" || e.key === "F") toggleFullscreen();
		});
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
	window.__mission = { state: state, renderAll: renderAll, celebrate: celebrate, checkReleases: checkReleases };

	init();
})();
