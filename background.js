importScripts("downloader.js");

/* ---------------------------- My Day ---------------------------- */
const RECENT_MAX = 10;
const ACTIVITY_DAYS = 45;

function dayKey(ts) {
	const d = new Date(ts);
	return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

async function applyActivity(evt) {
	const isi = evt.isi || {};
	if (!isi.key) return;
	const { activity = {}, recent = [] } = await chrome.storage.local.get(["activity", "recent"]);

	const day = dayKey(evt.at);
	const today = (activity[day] = activity[day] || { isis: {} });
	const e = (today.isis[isi.key] = today.isis[isi.key] || {
		isiID: isi.isiID, client: isi.client, brand: isi.brand, status: isi.status,
		versions: [], views: 0, downloads: {}, firstAt: evt.at
	});
	e.lastAt = evt.at;
	e.url = isi.url || e.url;
	if (isi.version && e.versions.indexOf(isi.version) < 0) e.versions.push(isi.version);
	if (evt.type === "view") e.views++;
	if (evt.type === "download") {
		const dl = (e.downloads[evt.kind] = e.downloads[evt.kind] || { count: 0, options: 0, images: 0 });
		dl.count++;
		dl.options = Math.max(dl.options, evt.options || 0);
		dl.images += evt.images || 0;
	}

	if (evt.type === "package") {
		const pk = (e.packages = e.packages || { count: 0, names: [] });
		pk.count++;
		if (evt.kind && pk.names.indexOf(evt.kind) < 0) pk.names.push(evt.kind);
	}

	const cutoff = dayKey(Date.now() - ACTIVITY_DAYS * 86400000);
	Object.keys(activity).forEach((k) => { if (k < cutoff) delete activity[k]; });

	const prev = recent.find((r) => r.key === isi.key);
	const entry = Object.assign({}, prev || {}, {
		key: isi.key, isiID: isi.isiID, client: isi.client, brand: isi.brand, status: isi.status,
		version: isi.version || (prev && prev.version) || "", url: isi.url || (prev && prev.url) || "", at: evt.at
	});
	const nextRecent = [entry].concat(recent.filter((r) => r.key !== isi.key)).slice(0, RECENT_MAX);

	await chrome.storage.local.set({ activity, recent: nextRecent });
}

// Serialize writes so events from several viewer tabs don't overwrite each other.
let activityQueue = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
	if (!msg || msg.type !== "__trayExtActivity") return;
	activityQueue = activityQueue
		.then(() => applyActivity(msg.evt || {}))
		.catch((err) => console.error("[Tray Thumbnail Downloader] activity", err));
	activityQueue.then(() => sendResponse({ ok: true }));
	return true;
});

// Toolbar icon (or the panel's buttons) opens or focuses an extension page.
// With a query (e.g. Time Machine for one ISI) an open tab is pointed at it.
async function openPage(page, query) {
	const base = chrome.runtime.getURL(page);
	const url = base + (query ? "?" + query : "");
	try {
		const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
		const open = contexts.find((c) => c.documentUrl && c.documentUrl.startsWith(base) && c.tabId >= 0);
		if (open) {
			const tab = await chrome.tabs.update(open.tabId, query ? { active: true, url } : { active: true });
			if (tab && tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
			return;
		}
	} catch (e) { /* fall through and open a new tab */ }
	await chrome.tabs.create({ url });
}
function openMyDay() { return openPage("myday.html"); }

const PAGES = { myday: "myday.html", timemachine: "timemachine.html", mission: "mission.html", release: "release.html" };
chrome.action.onClicked.addListener(() => { openMyDay(); });
chrome.runtime.onMessage.addListener((msg) => {
	if (!msg) return;
	if (msg.type === "__trayExtOpenMyDay") openMyDay();
	if (msg.type === "__trayExtOpenPage" && PAGES[msg.page]) {
		openPage(PAGES[msg.page], msg.key ? "key=" + encodeURIComponent(msg.key) : "");
	}
});

/* ------------------- Release rehearsal (Release ISI page) -------------------
 * The Release page stores the would-be APPROVED files in the Cache API under
 * https://rehearsal.invalid/… and opens them from chrome-extension://<id>/__rehearsal/…
 * so the previews can run without writing anything to the repo.
 */
const REHEARSAL_PREFIX = "/__rehearsal/";
const REHEARSAL_MIME = {
	html: "text/html", htm: "text/html", js: "text/javascript", css: "text/css", json: "application/json",
	png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp",
	woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", txt: "text/plain", mp4: "video/mp4"
};

self.addEventListener("fetch", (event) => {
	const url = new URL(event.request.url);
	if (url.origin !== location.origin || !url.pathname.startsWith(REHEARSAL_PREFIX)) return;
	event.respondWith((async () => {
		const cache = await caches.open("rehearsal");
		const hit = await cache.match("https://rehearsal.invalid/" + url.pathname.slice(REHEARSAL_PREFIX.length));
		if (!hit) return new Response("Not in the rehearsal: " + url.pathname, { status: 404 });
		const ext = (url.pathname.split(".").pop() || "").toLowerCase();
		return new Response(await hit.arrayBuffer(), { headers: { "Content-Type": REHEARSAL_MIME[ext] || "application/octet-stream" } });
	})());
});
