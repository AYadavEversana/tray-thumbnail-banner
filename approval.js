/*
 * Approval speed: how long a version sits in pending before the same version shows
 * up in approved, measured from the repo's git history (read-only, via gitreader.js).
 */
(function () {
	"use strict";

	var DAY = 86400000;

	function versionOf(bytes) {
		var m = /\bisiVer\s*=\s*["']([^"']+)["']/.exec(new TextDecoder().decode(bytes));
		return m ? m[1] : "";
	}

	// A cheap fingerprint of the refs, so results are recomputed only when history moves.
	function signature(refs) {
		var s = Object.keys(refs).sort().map(function (k) { return k + refs[k]; }).join("|");
		var h = 5381;
		for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
		return String(h) + ":" + Object.keys(refs).length;
	}

	// bases: ["Taiho/TAI_LON_HCP", ...] (paths below clients/).
	// Returns approval rows plus developer events: "build" (pending folder created),
	// "update" (pending version changed) and "rework" (same version edited again).
	async function compute(git, commits, bases, onProgress) {
		var versions = new Map();
		async function ver(sha) {
			if (!sha) return "";
			if (!versions.has(sha)) versions.set(sha, versionOf(await git.blob(sha)));
			return versions.get(sha);
		}
		var first = { pending: {}, approved: {} };
		var firstBy = {};
		var lastDir = {};
		var built = {}, lastSha = {}, lastVer = {};
		var events = [], touch = [];
		function note(base, kind, c) {
			var parts = base.split("/");
			events.push({ base: base, client: parts[0], id: parts[parts.length - 1], kind: kind, author: c.author, time: c.time });
		}
		for (var i = 0; i < commits.length; i++) {
			var c = commits[i];
			var clients = await git.resolve(c.tree, "clients");
			if (!clients) continue;
			var real = c.parents.length < 2 && c.author;
			for (var b = 0; b < bases.length; b++) {
				var base = bases[b];
				var dir = await git.resolve(clients, base);
				if (!dir || lastDir[base] === dir) continue;
				lastDir[base] = dir;
				if (real) touch.push({ base: base, time: c.time, author: c.author, msg: String(c.message || "").split("\n")[0].slice(0, 160) });
				for (var s = 0; s < 2; s++) {
					var status = s ? "approved" : "pending";
					var sha = await git.resolve(dir, status + "/isiText.js");
					var v = await ver(sha);
					var k = base + "|" + v;
					if (v && !(k in first[status])) {
						first[status][k] = c.time;
						if (!s) firstBy[k] = c.author || "";
					}
					if (s) continue;
					// The first commit (merges excluded) with a pending folder is the initial build.
					if (!(base in built)) {
						if (real && await git.resolve(dir, "pending")) {
							built[base] = true;
							note(base, "build", c);
							lastSha[base] = sha;
							lastVer[base] = v;
						}
					} else if (sha && sha !== lastSha[base]) {
						if (real) note(base, v !== lastVer[base] ? "update" : "rework", c);
						lastSha[base] = sha;
						lastVer[base] = v;
					}
				}
			}
			if (onProgress && i % 20 === 0) onProgress(i, commits.length);
		}
		var rows = [];
		Object.keys(first.approved).forEach(function (k) {
			var p = first.pending[k];
			var a = first.approved[k];
			if (p == null || a < p) return;
			var cut = k.lastIndexOf("|");
			var base = k.slice(0, cut), parts = base.split("/");
			rows.push({ base: base, client: parts[0], id: parts[parts.length - 1], version: k.slice(cut + 1), days: Math.round((a - p) / DAY * 10) / 10, approvedAt: a, author: firstBy[k] || "" });
		});
		var authored = {};
		Object.keys(first.pending).forEach(function (k) {
			var who = firstBy[k];
			if (who) authored[who] = (authored[who] || 0) + 1;
		});
		var owners = {};
		Object.keys(lastVer).forEach(function (base) {
			var who = firstBy[base + "|" + lastVer[base]];
			if (who) owners[base] = who;
		});
		return { rows: rows.sort(function (x, y) { return y.approvedAt - x.approvedAt; }), events: events, authored: authored, owners: owners, touch: touch };
	}

	function medianOf(list) {
		if (!list.length) return 0;
		var s = list.slice().sort(function (a, b) { return a - b; });
		var m = s.length >> 1;
		return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
	}

	function weekIndex(t) { return Math.floor(t / DAY / 7 + 3 / 7); }

	// Names are compared case-insensitively; no other merging is done.
	function key(name) { return String(name).trim().toLowerCase(); }

	// Per-developer figures. pendingBases: ISIs that are pending right now.
	function devStats(data, pendingBases, now) {
		var map = {};
		function get(name) {
			var k = key(name);
			return map[k] = map[k] || {
				key: k, name: String(name).trim(), builds: 0, updates: 0, reworks: 0, last: 0,
				week: 0, month: 0, months: [0, 0, 0, 0, 0, 0], clients: {}, weeks: {},
				authored: 0, approved: 0, days: [], pending: 0, events: []
			};
		}
		var nowD = new Date(now), thisMonth = nowD.getFullYear() * 12 + nowD.getMonth();
		(data.events || []).forEach(function (e) {
			var d = get(e.author);
			d.events.push(e);
			if (e.kind === "rework") { d.reworks++; return; }
			if (e.kind === "build") d.builds++; else d.updates++;
			d.clients[e.client] = (d.clients[e.client] || 0) + 1;
			if (e.time > d.last) d.last = e.time;
			if (e.time >= now - 7 * DAY) d.week++;
			if (e.time >= now - 30 * DAY) d.month++;
			var t = new Date(e.time), back = thisMonth - (t.getFullYear() * 12 + t.getMonth());
			if (back >= 0 && back < 6) d.months[5 - back]++;
			d.weeks[weekIndex(e.time)] = 1;
		});
		Object.keys(data.authored || {}).forEach(function (n) { get(n).authored += data.authored[n]; });
		(data.rows || []).forEach(function (r) { if (r.author) { var d = get(r.author); d.approved++; d.days.push(r.days); } });
		var owners = data.owners || {};
		(pendingBases || []).forEach(function (b) { if (owners[b]) get(owners[b]).pending++; });
		var w = weekIndex(now);
		return Object.keys(map).map(function (k) {
			var d = map[k];
			d.medianDays = medianOf(d.days);
			d.rate = d.authored ? Math.min(1, d.approved / d.authored) : 0;
			var i = d.weeks[w] ? w : w - 1, n = 0;
			while (d.weeks[i]) { n++; i--; }
			d.streak = n;
			d.clientList = Object.keys(d.clients).sort(function (a, b) { return d.clients[b] - d.clients[a]; });
			return d;
		}).sort(function (a, b) { return b.builds - a.builds || (b.builds + b.updates) - (a.builds + a.updates); });
	}

	// Who knows which client: contributors per client, flagging single-developer clients.
	function clientStats(data) {
		var map = {};
		(data.events || []).forEach(function (e) {
			if (e.kind === "rework") return;
			var c = map[e.client] = map[e.client] || { client: e.client, devs: {}, total: 0, isis: {} };
			var k = key(e.author);
			c.devs[k] = c.devs[k] || { name: e.author.trim(), n: 0 };
			c.devs[k].n++;
			c.total++;
			(c.isis[e.base] = c.isis[e.base] || {})[k] = 1;
		});
		return Object.keys(map).map(function (k) {
			var c = map[k];
			var list = Object.keys(c.devs).map(function (x) { return c.devs[x]; }).sort(function (a, b) { return b.n - a.n; });
			var bases = Object.keys(c.isis);
			return {
				client: c.client, total: c.total, top: list[0].name, share: list[0].n / c.total, devCount: list.length,
				isiCount: bases.length, soleIsis: bases.filter(function (b) { return Object.keys(c.isis[b]).length === 1; }).length
			};
		}).sort(function (a, b) { return (a.devCount - b.devCount) || (b.total - a.total); });
	}

	// Highest milestone reached for a number of initial builds.
	var MILESTONES = [5, 10, 25, 50, 100, 200];
	function milestone(n) {
		var m = 0;
		MILESTONES.forEach(function (x) { if (n >= x) m = x; });
		return m;
	}

	// Reads the repo's git history (or returns `cached` when nothing changed).
	async function refresh(handle, bases, cached, onProgress) {
		var git = await window.GitRepo.open(handle);
		var refs = await git.refs({ exclude: /^refs\/(agents|stash)\b/ });
		var sig = signature(refs) + "|" + bases.length + "|v4";
		if (cached && cached.sig === sig) return cached;
		var commits = await git.commits(refs);
		var res = await compute(git, commits, bases, onProgress);
		return { sig: sig, at: Date.now(), rows: res.rows, events: res.events, authored: res.authored, owners: res.owners, touch: res.touch };
	}

	function median(list) {
		if (!list.length) return 0;
		var s = list.slice().sort(function (a, b) { return a - b; });
		var m = s.length >> 1;
		return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
	}

	// Summary over approvals in the last `windowDays` (falls back to all time when empty).
	function summarize(rows, windowDays, now) {
		var cutoff = now - windowDays * DAY;
		var recent = rows.filter(function (r) { return r.approvedAt >= cutoff; });
		var used = recent.length ? recent : rows;
		var clients = {};
		used.forEach(function (r) { (clients[r.client] = clients[r.client] || []).push(r.days); });
		var perClient = Object.keys(clients).map(function (k) {
			var d = clients[k];
			return { client: k, count: d.length, avg: d.reduce(function (a, b) { return a + b; }, 0) / d.length };
		}).sort(function (a, b) { return b.avg - a.avg; });
		var days = used.map(function (r) { return r.days; });
		return {
			count: used.length,
			windowDays: recent.length ? windowDays : 0,
			median: median(days),
			avg: days.length ? days.reduce(function (a, b) { return a + b; }, 0) / days.length : 0,
			sameDay: used.filter(function (r) { return r.days < 1; }).length,
			perClient: perClient,
			slowest: used.slice().sort(function (a, b) { return b.days - a.days; }).slice(0, 4)
		};
	}

	window.ApprovalStats = { compute: compute, summarize: summarize, devStats: devStats, clientStats: clientStats, milestone: milestone, signature: signature, refresh: refresh };
})();
