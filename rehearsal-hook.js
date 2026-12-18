/*
 * Injected first into every page of a release rehearsal. Reports console
 * output, errors and the visible text to the Release page.
 */
(function () {
	"use strict";
	if (window.__rehHook) return;
	window.__rehHook = true;
	var path = location.pathname.replace(/^\/__rehearsal\//, "") + location.search;
	function send(m) {
		try { m.__rehearsal = true; m.from = path; window.top.postMessage(m, "*"); } catch (e) { /* ignore */ }
	}
	["log", "info", "warn", "error"].forEach(function (level) {
		var orig = console[level];
		console[level] = function () {
			try {
				send({ kind: "console", level: level, text: [].map.call(arguments, function (a) {
					if (typeof a === "string") return a;
					try { return JSON.stringify(a); } catch (e) { return String(a); }
				}).join(" ") });
			} catch (e) { /* ignore */ }
			return orig.apply(this, arguments);
		};
	});
	window.addEventListener("error", function (e) {
		send({ kind: "console", level: "error", text: e.message + (e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ")" : "") });
	});
	document.addEventListener("securitypolicyviolation", function (e) {
		send({ kind: "console", level: "error", text: "Blocked by CSP: " + e.violatedDirective + " " + e.blockedURI });
	});
	window.addEventListener("load", function () {
		setTimeout(function () { send({ kind: "dom", text: (document.body ? document.body.innerText : "").slice(0, 4000) }); }, 2500);
	});
})();
