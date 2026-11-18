/*
 * Minimal ZIP writer for the package builder. Entries are deflated with the
 * browser's CompressionStream when available (otherwise stored), file names
 * are UTF-8, and each entry keeps its source modified time. Folder entries
 * are added so the archive opens the same as one made by a desktop zip tool.
 */
(function (g) {
	"use strict";

	var table = null;
	function crc32(bytes) {
		if (!table) {
			table = new Uint32Array(256);
			for (var n = 0; n < 256; n++) {
				var c = n;
				for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
				table[n] = c >>> 0;
			}
		}
		var crc = 0xFFFFFFFF;
		for (var i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
		return (crc ^ 0xFFFFFFFF) >>> 0;
	}

	function dosTime(ts) {
		var d = new Date(ts || Date.now());
		var y = Math.max(1980, d.getFullYear());
		return {
			time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
			date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
		};
	}

	async function deflateRaw(bytes) {
		var cs = new CompressionStream("deflate-raw");
		var w = cs.writable.getWriter();
		w.write(bytes);
		w.close();
		return new Uint8Array(await new Response(cs.readable).arrayBuffer());
	}

	var canDeflate = typeof CompressionStream === "function";

	function header(size, fill) {
		var buf = new Uint8Array(size);
		fill(new DataView(buf.buffer));
		return buf;
	}

	/**
	 * entries: [{ name: "dir/file.ext", bytes: Uint8Array, mtime: ms }]
	 * Returns a Blob. Entries are written in the given order.
	 */
	async function build(entries, opts) {
		opts = opts || {};
		var enc = new TextEncoder();
		var parts = [], central = [];
		var offset = 0;
		var seenDirs = {};
		var all = [];

		entries.forEach(function (e) {
			if (opts.addFolders !== false) {
				var segs = e.name.split("/");
				for (var i = 1; i < segs.length; i++) {
					var d = segs.slice(0, i).join("/") + "/";
					if (!seenDirs[d]) { seenDirs[d] = 1; all.push({ name: d, bytes: new Uint8Array(0), mtime: e.mtime, dir: true }); }
				}
			}
			all.push(e);
		});

		for (var n = 0; n < all.length; n++) {
			var e = all[n];
			var nameBytes = enc.encode(e.name);
			var raw = e.bytes;
			var crc = e.dir ? 0 : crc32(raw);
			var method = 0, data = raw;
			if (!e.dir && canDeflate && raw.length > 64) {
				var z = await deflateRaw(raw);
				if (z.length < raw.length) { method = 8; data = z; }
			}
			var t = dosTime(e.mtime);
			var local = header(30 + nameBytes.length, function (v) {
				v.setUint32(0, 0x04034b50, true);
				v.setUint16(4, 20, true);
				v.setUint16(6, 0x0800, true);
				v.setUint16(8, method, true);
				v.setUint16(10, t.time, true);
				v.setUint16(12, t.date, true);
				v.setUint32(14, crc, true);
				v.setUint32(18, data.length, true);
				v.setUint32(22, raw.length, true);
				v.setUint16(26, nameBytes.length, true);
				v.setUint16(28, 0, true);
			});
			local.set(nameBytes, 30);
			var cen = header(46 + nameBytes.length, function (v) {
				v.setUint32(0, 0x02014b50, true);
				v.setUint16(4, 20, true);
				v.setUint16(6, 20, true);
				v.setUint16(8, 0x0800, true);
				v.setUint16(10, method, true);
				v.setUint16(12, t.time, true);
				v.setUint16(14, t.date, true);
				v.setUint32(16, crc, true);
				v.setUint32(20, data.length, true);
				v.setUint32(24, raw.length, true);
				v.setUint16(28, nameBytes.length, true);
				v.setUint32(38, e.dir ? 0x10 : 0, true);
				v.setUint32(42, offset, true);
			});
			cen.set(nameBytes, 46);
			central.push(cen);
			parts.push(local, data);
			offset += local.length + data.length;
		}

		var cenSize = 0;
		central.forEach(function (c) { cenSize += c.length; });
		var end = header(22, function (v) {
			v.setUint32(0, 0x06054b50, true);
			v.setUint16(8, all.length, true);
			v.setUint16(10, all.length, true);
			v.setUint32(12, cenSize, true);
			v.setUint32(16, offset, true);
		});
		return new Blob(parts.concat(central, [end]), { type: "application/zip" });
	}

	g.ZipBuilder = { build: build, crc32: crc32 };
})(window);
