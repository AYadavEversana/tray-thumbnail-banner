/*
 * ISI checklists for My Day: initial build, update for review, release and the
 * Firefox-only fast track. Ticks are saved per ISI + checklist + version; a few
 * items are ticked automatically from the last repo scan. Based on the team's
 * "_HOW TO" documents.
 */
(function () {
	"use strict";

	function num(v) { return String(v || "").split(".").map(function (x) { return parseInt(x, 10) || 0; }); }
	function newer(a, b) {
		var x = num(a), y = num(b);
		for (var i = 0; i < Math.max(x.length, y.length); i++) {
			if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
		}
		return false;
	}

	// Automatic checks: return true (ticked), or false (not yet). ctx = { pending, approved } scan items.
	var AUTO = {
		pendingExists: function (c) { return !!c.pending; },
		versionBumped: function (c) { return !!c.pending && !!c.approved && newer(c.pending.version, c.approved.version); },
		historyHasVersion: function (c) {
			var it = c.pending || c.approved;
			return !!it && !!it.history && !!it.version && it.history.version === it.version;
		},
		promoted: function (c) { return !c.pending && !!c.approved; },
		approvedDated: function (c) {
			return !!c.approved && !!c.approved.history && !!c.approved.history.ts && c.approved.history.version === c.approved.version;
		}
	};

	var TEMPLATES = [
		{
			id: "build", name: "Initial build", sections: [
				{ name: "Setup", items: [
					{ id: "b1", t: "Update the local repo in VS Code Source Control" },
					{ id: "b2", t: "Assign the ISI ID (CLIENT_BRAND_AUDIENCE) and create the client / brand folder" },
					{ id: "b3", t: "Add the “ISI Conversion” tag to the assignment card (if converting a traditional ISI)" }
				] },
				{ name: "Build the traditional ISI", items: [
					{ id: "b4", t: "isiText.js has the correct isiID and a first isiVer" },
					{ id: "b5", t: "Click tags and URLs are correct; prescribing information and site links open" },
					{ id: "b6", t: "Fonts load and the logo and bullet SVGs show" },
					{ id: "b7", t: "Every banner size checked: tray, expanded, and the scroll behaviour (auto scroll, stop point, inline or overlay message)" },
					{ id: "b8", t: "config.js timing matches the startAutoscroll() timing" },
					{ id: "b9", t: "Text injections and show/hide options work" },
					{ id: "b10", t: "No stray special characters (dashes, long URLs)" },
					{ id: "b11", t: "Dev notes .txt lists every injection and show/hide option" },
					{ id: "b12", t: "history.htm lists the first row as “Initial build” with date, version and developer", auto: "historyHasVersion" }
				] },
				{ name: "Convert to Creatopy", items: [
					{ id: "c1", t: "Copy APPROVED to PENDING and copy the _VIEWER files (do NOT copy config, history or isiText)", auto: "pendingExists" },
					{ id: "c2", t: "NEW ISI.html: removed the features you don't need and matched the autoscroll duration to config" },
					{ id: "c3", t: "ISI ID and version console log is correct" },
					{ id: "c4", t: "All CSS is scoped with #isiHolder; SVGs converted (%23, utf8, quoted)" },
					{ id: "c5", t: ":root variables set (--collapsed-*, and --expanded-* if it expands)" },
					{ id: "c6", t: "No style= attributes left; stopText div removed; HTML has no VS Code problems" },
					{ id: "c7", t: "Click tags replaced with real URLs and target=\"_blank\"" },
					{ id: "c8", t: "“ISI VARIABLE INFORMATION” block pasted; every Span name matches its div ID" },
					{ id: "c9", t: "A function file exists for each custom function, named exactly like the function" },
					{ id: "c10", t: "Works in the Creatopy “ISI Test” project at every banner size" },
					{ id: "c11", t: "readme.txt added only if the project needs special instructions" }
				] },
				{ name: "Before review", items: [
					{ id: "r1", t: "Console version is correct in index.html, the screenshot preview and the Creatopy preview" },
					{ id: "r2", t: "Zipped pending (without “Creatopy zip” and dev notes) and updated the Banner Share pending preview" },
					{ id: "r3", t: "Sent to review and QC" }
				] }
			]
		},
		{
			id: "review", name: "Update for review", sections: [
				{ name: "Update", items: [
					{ id: "u1", t: "Version number increased in isiText.js", auto: "versionBumped" },
					{ id: "u2", t: "history.htm has a row for this version and its changes", auto: "historyHasVersion" },
					{ id: "u3", t: "Creatopy: duplicated the approved project, moved it to PENDING and renamed it with the new version" },
					{ id: "u4", t: "Creatopy: ISI layer embed HTML (and any function calls) updated" },
					{ id: "u5", t: "Published for GENERAL USE (HTML) and renamed with just dimensions" }
				] },
				{ name: "Verify", items: [
					{ id: "u6", t: "index.html: console version matches the version shown; show/hide options work" },
					{ id: "u7", t: "Screenshot preview: console version matches; inputs and REFRESH PAGE work" },
					{ id: "u8", t: "Creatopy preview (SHOW IN CREATOPY): console version matches; inputs and show/hide work" }
				] },
				{ name: "Share", items: [
					{ id: "u9", t: "Zipped pending files (without “Creatopy zip” and dev notes)" },
					{ id: "u10", t: "Banner Share pending preview updated (un-archive if needed) and all three pages re-checked" }
				] }
			]
		},
		{
			id: "release", name: "Release approved ISI", sections: [
				{ name: "Promote", items: [
					{ id: "p1", t: "Updated the local repo in VS Code Source Control" },
					{ id: "p2", t: "Deleted APPROVED and renamed PENDING to APPROVED", auto: "promoted" },
					{ id: "p3", t: "config.js says “approved” with the date" },
					{ id: "p4", t: "Text injections and show/hide options still match the dev notes" },
					{ id: "p5", t: "Dev notes .txt updated if an injection or show/hide was added or removed" }
				] },
				{ name: "Verify", items: [
					{ id: "v1", t: "index.html: console version matches the current version" },
					{ id: "v2", t: "Screenshot preview: console version matches; inputs appear after refresh" },
					{ id: "v3", t: "Creatopy preview: console version matches; inputs appear" },
					{ id: "v4", t: "history.htm has the approved date, file number and reviewers", auto: "approvedDated" }
				] },
				{ name: "Package", items: [
					{ id: "k1", t: "Zipped the approved files (no .txt, no “TheBrief zip”)" },
					{ id: "k2", t: "Banner Share: archived the PENDING preview and updated APPROVED with the zip" },
					{ id: "k3", t: "“Creatopy zip” folder: file names have the right version" },
					{ id: "k4", t: "All HTML in “Creatopy zip” renamed to .txt; function files present" },
					{ id: "k5", t: "Screenshots still accurate (opening text, header or size changes?)" },
					{ id: "k6", t: "Zipped as ISI_ID.v.1.0.0.zip and uploaded to the SharePoint Creatopy ISI library; old version deleted" },
					{ id: "k7", t: "Creatopy: pending project moved to APPROVED; the old approved project deleted" }
				] },
				{ name: "Publish", items: [
					{ id: "l1", t: "Copied isiText.js and dev notes to the ISI root; isiText.js renamed to ID_###.js (next number)" },
					{ id: "l2", t: "Banner_Templates: branch named by date + hour + minute; commit message has the ISI ID" },
					{ id: "l3", t: "Copied to the “approved” and “dev notes” folders" },
					{ id: "l4", t: "Peer check done, or pull request created" },
					{ id: "l5", t: "Release written up in the assignment card" }
				] }
			]
		},
		{
			id: "firefox", name: "Firefox-only fix", sections: [
				{ name: "Only if the Firefox fix is the ONLY change (otherwise use the normal process)", items: [
					{ id: "f1", t: "Confirmed there are no other revisions in this assignment" },
					{ id: "f2", t: "TheBrief HTML: removed any gsap <link> from <head>" },
					{ id: "f3", t: "Added the <head-data> block with the gsap and ScrollToPlugin scripts after </head> and before <body>" },
					{ id: "f4", t: "Updated the code and increased the version number", auto: "versionBumped" },
					{ id: "f5", t: "Updated TheBrief and the banner share preview" },
					{ id: "f6", t: "history.htm updated", auto: "historyHasVersion" },
					{ id: "f7", t: "Released for use (review and QC may be bypassed)" }
				] }
			]
		}
	];

	var store = {};
	var scan = null;

	function $(id) { return document.getElementById(id); }
	function el(tag, cls, text) {
		var e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text != null) e.textContent = text;
		return e;
	}

	function bases() {
		var map = {};
		Object.keys(scan ? scan.isis : {}).forEach(function (k) {
			var b = k.replace(/\/(approved|pending)$/, "");
			var it = scan.isis[k];
			if (!map[b]) map[b] = { base: b, id: it.isiID, client: it.client };
		});
		return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
	}

	function context(base) {
		var isis = scan ? scan.isis : {};
		return { pending: isis[base + "/pending"] || null, approved: isis[base + "/approved"] || null };
	}

	function recordKey(base, tpl, ctx) {
		var it = ctx.pending || ctx.approved;
		return base + "|" + tpl.id + "|" + (it && it.version ? it.version : "");
	}

	function itemsOf(tpl) {
		var out = [];
		tpl.sections.forEach(function (s) { s.items.forEach(function (i) { out.push(i); }); });
		return out;
	}

	function isDone(item, rec, ctx) { return !!(rec.done && rec.done[item.id]) || !!(item.auto && AUTO[item.auto](ctx)); }

	function save() { return chrome.storage.local.set({ checklists: store }); }

	function toText(base, tpl, rec, ctx) {
		var lines = [tpl.name + " – " + base.id + (ctx.pending || ctx.approved ? " v" + (ctx.pending || ctx.approved).version : "")];
		tpl.sections.forEach(function (s) {
			lines.push("", s.name);
			s.items.forEach(function (i) { lines.push((isDone(i, rec, ctx) ? "[x] " : "[ ] ") + i.t); });
		});
		return lines.join("\n");
	}

	function render() {
		var sel = $("clIsi"), host = $("clBody");
		var keep = sel.value, list = bases();
		sel.textContent = "";
		host.textContent = "";
		if (!list.length) {
			sel.disabled = true;
			host.appendChild(el("div", "hint", "Connect the repo folder first, then pick an ISI."));
			return;
		}
		sel.disabled = false;
		list.forEach(function (b) {
			var o = el("option", null, b.id + (b.client ? "  (" + b.client + ")" : ""));
			o.value = b.base;
			sel.appendChild(o);
		});
		var pending = Object.keys(scan.isis).filter(function (k) { return /\/pending$/.test(k); })[0];
		sel.value = keep && list.some(function (b) { return b.base === keep; }) ? keep : (pending ? pending.replace(/\/pending$/, "") : list[0].base);

		var base = list.filter(function (b) { return b.base === sel.value; })[0];
		var tpl = TEMPLATES.filter(function (t) { return t.id === $("clType").value; })[0] || TEMPLATES[0];
		var ctx = context(base.base);
		var rkey = recordKey(base.base, tpl, ctx);
		var rec = store[rkey] || { done: {}, at: 0 };
		var all = itemsOf(tpl);
		var count = all.filter(function (i) { return isDone(i, rec, ctx); }).length;

		var bar = el("div", "clbar"), fill = el("i");
		fill.style.width = Math.round((count / all.length) * 100) + "%";
		bar.appendChild(fill);
		host.appendChild(bar);
		host.appendChild(el("div", "hint", count + " of " + all.length + " done" + (count === all.length ? " – all finished ✓" : "") +
			". Ticks are saved for this ISI and version; “auto” items are read from the last repo scan."));

		tpl.sections.forEach(function (s) {
			var h = el("div", "clsec");
			var done = s.items.filter(function (i) { return isDone(i, rec, ctx); }).length;
			h.appendChild(el("b", "", s.name));
			h.appendChild(el("span", "count", done + "/" + s.items.length));
			host.appendChild(h);
			s.items.forEach(function (i) {
				var row = el("label", "clitem");
				var cb = document.createElement("input");
				cb.type = "checkbox";
				var auto = !!(i.auto && AUTO[i.auto](ctx));
				cb.checked = isDone(i, rec, ctx);
				cb.disabled = auto;
				cb.addEventListener("change", function () {
					rec.done[i.id] = cb.checked ? 1 : 0;
					if (!cb.checked) delete rec.done[i.id];
					rec.at = Date.now();
					store[rkey] = rec;
					save();
					render();
				});
				row.appendChild(cb);
				row.appendChild(el("span", cb.checked ? "t done" : "t", i.t));
				if (i.auto) row.appendChild(el("em", "auto" + (auto ? " on" : ""), "auto"));
				host.appendChild(row);
			});
		});

		var tools = el("div", "toolbar");
		var copy = el("button", "", "Copy as text");
		copy.type = "button";
		copy.addEventListener("click", function () {
			navigator.clipboard.writeText(toText(base, tpl, rec, ctx)).then(function () { $("clStatus").textContent = "Copied ✓"; });
			setTimeout(function () { $("clStatus").textContent = ""; }, 2500);
		});
		var reset = el("button", "", "Reset this checklist");
		reset.type = "button";
		reset.addEventListener("click", function () { delete store[rkey]; save(); render(); });
		tools.appendChild(copy);
		tools.appendChild(reset);
		tools.appendChild(el("span", "hint", ""));
		host.appendChild(tools);
	}

	async function init() {
		var typeSel = $("clType");
		TEMPLATES.forEach(function (t) {
			var o = el("option", null, t.name);
			o.value = t.id;
			typeSel.appendChild(o);
		});
		var data = await chrome.storage.local.get(["scan", "checklists"]);
		scan = data.scan || null;
		store = data.checklists || {};
		$("clIsi").addEventListener("change", render);
		typeSel.addEventListener("change", render);
		chrome.storage.onChanged.addListener(function (changes, area) {
			if (area !== "local") return;
			if (changes.scan) { scan = changes.scan.newValue || null; render(); }
			if (changes.checklists && JSON.stringify(changes.checklists.newValue || {}) !== JSON.stringify(store)) {
				store = changes.checklists.newValue || {};
				render();
			}
		});
		render();
		var q = new URLSearchParams(location.search);
		if (q.get("cl") && TEMPLATES.some(function (t) { return t.id === q.get("cl"); })) typeSel.value = q.get("cl");
		if (q.get("isi")) $("clIsi").value = q.get("isi");
		if (q.get("cl") || q.get("isi")) {
			render();
			$("checklist").scrollIntoView();
		}
	}

	window.__checklist = { TEMPLATES: TEMPLATES, AUTO: AUTO, newer: newer, toText: toText };
	if ($("clType")) init();
})();
