/*
 * Minimal read-only git object reader over a File System Access directory
 * handle (the repo's .git folder). Supports loose objects, pack v2 indexes,
 * OFS/REF deltas, packed-refs and annotated tags. Pack files are never read
 * whole: the .idx gives every object's offset, so each object is read with a
 * File.slice() and inflated with DecompressionStream.
 */
(function () {
	"use strict";

	var TYPES = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" };
	var CACHE_BYTES = 96 * 1024 * 1024;
	var utf8 = new TextDecoder();

	function toHex(bytes, off, len) {
		var s = "";
		for (var i = off; i < off + len; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
		return s;
	}

	async function inflate(blob) {
		var stream = blob.stream().pipeThrough(new DecompressionStream("deflate"));
		return new Uint8Array(await new Response(stream).arrayBuffer());
	}

	function readVarint(buf, pos) {
		var n = 0, shift = 0, c;
		do {
			c = buf[pos.i++];
			n += (c & 0x7f) * Math.pow(2, shift);
			shift += 7;
		} while (c & 0x80);
		return n;
	}

	function applyDelta(base, delta) {
		var pos = { i: 0 };
		var srcSize = readVarint(delta, pos);
		if (srcSize !== base.length) throw new Error("git delta base size mismatch");
		var out = new Uint8Array(readVarint(delta, pos));
		var o = 0;
		while (pos.i < delta.length) {
			var op = delta[pos.i++];
			if (op & 0x80) {
				var off = 0, size = 0;
				if (op & 0x01) off |= delta[pos.i++];
				if (op & 0x02) off |= delta[pos.i++] << 8;
				if (op & 0x04) off |= delta[pos.i++] << 16;
				if (op & 0x08) off = (off | (delta[pos.i++] << 24)) >>> 0;
				if (op & 0x10) size |= delta[pos.i++];
				if (op & 0x20) size |= delta[pos.i++] << 8;
				if (op & 0x40) size |= delta[pos.i++] << 16;
				if (size === 0) size = 0x10000;
				out.set(base.subarray(off, off + size), o);
				o += size;
			} else if (op) {
				out.set(delta.subarray(pos.i, pos.i + op), o);
				o += op;
				pos.i += op;
			} else {
				throw new Error("git delta: bad opcode");
			}
		}
		return out;
	}

	function Pack(name, file, idx) {
		var dv = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
		if (dv.getUint32(0) !== 0xff744f63 || dv.getUint32(4) !== 2) throw new Error(name + ": unsupported pack index");
		var n = dv.getUint32(8 + 255 * 4);
		var shaOff = 8 + 1024, crcOff = shaOff + n * 20, offOff = crcOff + n * 4, bigOff = offOff + n * 4;
		this.name = name;
		this.file = file;
		this.bySha = new Map();
		var offsets = new Float64Array(n);
		for (var i = 0; i < n; i++) {
			var o = dv.getUint32(offOff + i * 4);
			if (o & 0x80000000) {
				var j = (o & 0x7fffffff) * 8;
				o = dv.getUint32(bigOff + j) * 4294967296 + dv.getUint32(bigOff + j + 4);
			}
			offsets[i] = o;
			this.bySha.set(toHex(idx, shaOff + i * 20, 20), o);
		}
		this.offsets = offsets.sort();
		this.dataEnd = file.size - 20;
	}

	Pack.prototype.nextOffset = function (off) {
		var a = this.offsets, lo = 0, hi = a.length;
		while (lo < hi) {
			var mid = (lo + hi) >> 1;
			if (a[mid] <= off) lo = mid + 1; else hi = mid;
		}
		return lo < a.length ? a[lo] : this.dataEnd;
	};

	function GitRepo(gitDir) {
		this.dir = gitDir;
		this.packs = [];
		this.cache = new Map();
		this.cacheBytes = 0;
		this.parsed = new Map();
	}

	GitRepo.open = async function (root) {
		var gitDir;
		try { gitDir = await root.getDirectoryHandle(".git"); }
		catch (e) { throw new Error("No .git folder in “" + root.name + "”. Connect the Banners_TheBrief_ISIs folder itself (the one that holds .git and clients)."); }
		var repo = new GitRepo(gitDir);
		var objects = await gitDir.getDirectoryHandle("objects");
		repo.objects = objects;
		var packDir = null;
		try { packDir = await objects.getDirectoryHandle("pack"); } catch (e) { /* no packs */ }
		if (packDir) {
			for await (var h of packDir.values()) {
				if (h.kind !== "file" || !/\.idx$/.test(h.name)) continue;
				var base = h.name.replace(/\.idx$/, "");
				try {
					var idx = new Uint8Array(await (await h.getFile()).arrayBuffer());
					var pack = await (await packDir.getFileHandle(base + ".pack")).getFile();
					repo.packs.push(new Pack(base, pack, idx));
				} catch (e) { /* skip incomplete packs */ }
			}
		}
		return repo;
	};

	GitRepo.prototype.remember = function (key, obj) {
		this.cache.set(key, obj);
		this.cacheBytes += obj.data.length;
		if (this.cacheBytes > CACHE_BYTES) {
			// Drop the oldest half when the cache gets big.
			var drop = this.cache.size >> 1;
			for (var k of this.cache.keys()) {
				if (drop-- <= 0) break;
				this.cacheBytes -= this.cache.get(k).data.length;
				this.cache.delete(k);
			}
		}
		return obj;
	};

	GitRepo.prototype.readPacked = async function (pack, off) {
		var key = pack.name + "@" + off;
		var hit = this.cache.get(key);
		if (hit) return hit;
		var end = pack.nextOffset(off);
		var head = new Uint8Array(await pack.file.slice(off, Math.min(end, off + 64)).arrayBuffer());
		var c = head[0], type = (c >> 4) & 7, p = 1;
		while (c & 0x80) c = head[p++];
		var obj;
		if (type === 6) {
			c = head[p++];
			var rel = c & 0x7f;
			while (c & 0x80) { c = head[p++]; rel = (rel + 1) * 128 + (c & 0x7f); }
			var delta = await inflate(pack.file.slice(off + p, end));
			var base = await this.readPacked(pack, off - rel);
			obj = { type: base.type, data: applyDelta(base.data, delta) };
		} else if (type === 7) {
			var baseSha = toHex(head, p, 20);
			var d2 = await inflate(pack.file.slice(off + p + 20, end));
			var b2 = await this.read(baseSha);
			obj = { type: b2.type, data: applyDelta(b2.data, d2) };
		} else if (TYPES[type]) {
			obj = { type: TYPES[type], data: await inflate(pack.file.slice(off + p, end)) };
		} else {
			throw new Error("git: unknown object type " + type);
		}
		return this.remember(key, obj);
	};

	GitRepo.prototype.read = async function (sha) {
		for (var i = 0; i < this.packs.length; i++) {
			var off = this.packs[i].bySha.get(sha);
			if (off !== undefined) return this.readPacked(this.packs[i], off);
		}
		var hit = this.cache.get(sha);
		if (hit) return hit;
		var raw;
		try {
			var d = await this.objects.getDirectoryHandle(sha.slice(0, 2));
			raw = await inflate(await (await d.getFileHandle(sha.slice(2))).getFile());
		} catch (e) {
			throw new Error("git object " + sha.slice(0, 7) + " not found");
		}
		var nul = raw.indexOf(0);
		var type = utf8.decode(raw.subarray(0, nul)).split(" ")[0];
		return this.remember(sha, { type: type, data: raw.subarray(nul + 1) });
	};

	GitRepo.prototype.has = async function (sha) {
		try { await this.read(sha); return true; } catch (e) { return false; }
	};

	GitRepo.prototype.readCommit = async function (sha) {
		var key = "c:" + sha;
		if (this.parsed.has(key)) return this.parsed.get(key);
		var obj = await this.read(sha);
		if (obj.type === "tag") {
			var m = /^object ([0-9a-f]{40})/.exec(utf8.decode(obj.data));
			return m ? this.readCommit(m[1]) : null;
		}
		if (obj.type !== "commit") return null;
		var text = utf8.decode(obj.data);
		var split = text.indexOf("\n\n");
		var c = { sha: sha, tree: "", parents: [], author: "", time: 0, message: split >= 0 ? text.slice(split + 2).trim() : "" };
		(split >= 0 ? text.slice(0, split) : text).split("\n").forEach(function (line) {
			var sp = line.indexOf(" "), k = line.slice(0, sp), v = line.slice(sp + 1);
			if (k === "tree") c.tree = v;
			else if (k === "parent") c.parents.push(v);
			else if (k === "author" || k === "committer") {
				var m2 = /^(.*?) <[^>]*> (\d+)/.exec(v);
				if (m2) {
					if (k === "author") c.author = m2[1];
					c.time = Math.max(c.time, +m2[2] * 1000);
				}
			}
		});
		this.parsed.set(key, c);
		return c;
	};

	GitRepo.prototype.readTree = async function (sha) {
		var key = "t:" + sha;
		if (this.parsed.has(key)) return this.parsed.get(key);
		var obj = await this.read(sha);
		if (obj.type !== "tree") throw new Error("git: " + sha.slice(0, 7) + " is not a tree");
		var buf = obj.data, entries = [], i = 0;
		while (i < buf.length) {
			var sp = buf.indexOf(32, i), nul = buf.indexOf(0, sp);
			var mode = utf8.decode(buf.subarray(i, sp));
			entries.push({ mode: mode, name: utf8.decode(buf.subarray(sp + 1, nul)), sha: toHex(buf, nul + 1, 20), dir: mode === "40000" });
			i = nul + 21;
		}
		this.parsed.set(key, entries);
		return entries;
	};

	// Returns the sha of the entry at `path` ("a/b/c") under tree `sha`, or "".
	GitRepo.prototype.resolve = async function (sha, path) {
		var parts = typeof path === "string" ? path.split("/").filter(Boolean) : path;
		var key = "p:" + sha + ":" + parts.join("/");
		if (this.parsed.has(key)) return this.parsed.get(key);
		var result = sha;
		if (parts.length) {
			var entries = await this.readTree(sha);
			var hit = entries.filter(function (e) { return e.name === parts[0]; })[0];
			result = !hit ? "" : parts.length === 1 ? hit.sha : hit.dir ? await this.resolve(hit.sha, parts.slice(1)) : "";
		}
		this.parsed.set(key, result);
		return result;
	};

	// Every file under a tree, as { "sub/dir/name": sha }.
	GitRepo.prototype.listFiles = async function (sha, prefix, out) {
		out = out || {};
		var entries = await this.readTree(sha);
		for (var i = 0; i < entries.length; i++) {
			var e = entries[i], p = (prefix || "") + e.name;
			if (e.dir) await this.listFiles(e.sha, p + "/", out);
			else if (e.mode !== "160000") out[p] = e.sha;
		}
		return out;
	};

	GitRepo.prototype.refs = async function (opts) {
		opts = opts || {};
		var refs = {};
		var dir = this.dir;
		try {
			var packed = await (await (await dir.getFileHandle("packed-refs")).getFile()).text();
			packed.split("\n").forEach(function (line) {
				var m = /^([0-9a-f]{40}) (refs\/\S+)/.exec(line);
				if (m) refs[m[2]] = m[1];
			});
		} catch (e) { /* no packed refs */ }
		async function walk(d, prefix) {
			for await (var h of d.values()) {
				var name = prefix + h.name;
				if (h.kind === "directory") await walk(h, name + "/");
				else {
					var t = (await (await h.getFile()).text()).trim();
					if (/^[0-9a-f]{40}$/.test(t)) refs[name] = t;
				}
			}
		}
		try { await walk(await dir.getDirectoryHandle("refs"), "refs/"); } catch (e) { /* no refs dir */ }
		try {
			var head = (await (await (await dir.getFileHandle("HEAD")).getFile()).text()).trim();
			if (/^[0-9a-f]{40}$/.test(head)) refs.HEAD = head;
			else {
				var m2 = /^ref: (\S+)/.exec(head);
				if (m2 && refs[m2[1]]) { refs.HEAD = refs[m2[1]]; this.head = m2[1]; }
			}
		} catch (e) { /* no HEAD */ }
		if (opts.exclude) Object.keys(refs).forEach(function (k) { if (opts.exclude.test(k)) delete refs[k]; });
		return refs;
	};

	// All commits reachable from the given refs, oldest first.
	GitRepo.prototype.commits = async function (refs, onProgress) {
		var seen = new Set(), queue = [], out = [];
		Object.keys(refs).forEach(function (k) { queue.push(refs[k]); });
		while (queue.length) {
			var sha = queue.pop();
			if (seen.has(sha)) continue;
			seen.add(sha);
			var c;
			try { c = await this.readCommit(sha); } catch (e) { c = null; }
			if (!c) continue;
			out.push(c);
			if (onProgress && out.length % 25 === 0) onProgress(out.length);
			c.parents.forEach(function (p) { if (!seen.has(p)) queue.push(p); });
		}
		return out.sort(function (a, b) { return a.time - b.time; });
	};

	GitRepo.prototype.blob = async function (sha) {
		var obj = await this.read(sha);
		return obj.data;
	};

	// The sha git would give these bytes as a blob (used to match working-copy files).
	GitRepo.blobSha = async function (bytes) {
		var head = new TextEncoder().encode("blob " + bytes.length + "\0");
		var all = new Uint8Array(head.length + bytes.length);
		all.set(head, 0);
		all.set(bytes, head.length);
		var h = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
		return toHex(h, 0, 20);
	};

	window.GitRepo = GitRepo;
})();
