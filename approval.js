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
	async function compute(git, commits, bases, onProgress) {
		var versions = new Map();
		async function ver(sha) {
			if (!sha) return "";
			if (!versions.has(sha)) versions.set(sha, versionOf(await git.blob(sha)));
			return versions.get(sha);
		}
		var first = { pending: {}, approved: {} };
		var lastDir = {};
		for (var i = 0; i < commits.length; i++) {
			var c = commits[i];
			var clients = await git.resolve(c.tree, "clients");
			if (!clients) continue;
			for (var b = 0; b < bases.length; b++) {
				var base = bases[b];
				var dir = await git.resolve(clients, base);
				if (!dir || lastDir[base] === dir) continue;
				lastDir[base] = dir;
				for (var s = 0; s < 2; s++) {
					var status = s ? "approved" : "pending";
					var v = await ver(await git.resolve(dir, status + "/isiText.js"));
					var k = base + "|" + v;
					if (v && !(k in first[status])) first[status][k] = c.time;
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
			rows.push({ base: base, client: parts[0], id: parts[parts.length - 1], version: k.slice(cut + 1), days: Math.round((a - p) / DAY * 10) / 10, approvedAt: a });
		});
		return rows.sort(function (x, y) { return y.approvedAt - x.approvedAt; });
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

	window.ApprovalStats = { compute: compute, summarize: summarize, signature: signature };
})();
