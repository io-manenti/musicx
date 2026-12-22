// mobile/lib/metadata.js
// Pure JS Binary Metadata, Track Number & Embedded Album Cover Extractor:
// - ID3v2.2 / ID3v2.3 / ID3v2.4 (.mp3, .wav, .aiff) -> APIC / PIC cover bytes + TIT2, TPE1, TALB, TRCK, TPOS
// - MP4 / M4A / M4B ISO Base Media (.m4a, .m4b, .mp4) -> ilst -> covr + ©nam, ©ART, ©alb, trkn, disk
// - FLAC (.flac) -> METADATA_BLOCK_PICTURE (block type 6)

const BASE64_CHARS =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function uint8ToBase64(bytes) {
	let result = "";
	const len = bytes.length;
	let i = 0;
	while (i < len) {
		const b1 = bytes[i++] ?? 0;
		const b2 = i < len ? bytes[i++] : Number.NaN;
		const b3 = i < len ? bytes[i++] : Number.NaN;

		const c1 = b1 >> 2;
		const c2 = ((b1 & 3) << 4) | (Number.isNaN(b2) ? 0 : b2 >> 4);
		const c3 = Number.isNaN(b2)
			? 64
			: ((b2 & 15) << 2) | (Number.isNaN(b3) ? 0 : b3 >> 6);
		const c4 = Number.isNaN(b3) ? 64 : b3 & 63;

		result +=
			BASE64_CHARS.charAt(c1) +
			BASE64_CHARS.charAt(c2) +
			(c3 === 64 ? "=" : BASE64_CHARS.charAt(c3)) +
			(c4 === 64 ? "=" : BASE64_CHARS.charAt(c4));
	}
	return result;
}

// Parse track & disc number from filename when tags are absent (e.g. "01 - Intro.mp3", "1-04 Song.flac", "Track 07.wav")
export function parseTrackNumberFromFilename(filename = "") {
	const base = filename.replace(/\.[^/.]+$/, "").trim();
	// Pattern: "1-03 Title" or "02-05 Title" (Disc-Track)
	const discTrackMatch = base.match(
		/^(\d{1,2})\s*[-_.]\s*(\d{1,3})(?:\s|[-_.]|$)/,
	);
	if (discTrackMatch) {
		return {
			discNumber: Number.parseInt(discTrackMatch[1], 10) || 1,
			trackNumber: Number.parseInt(discTrackMatch[2], 10) || 0,
		};
	}
	// Pattern: "01 - Title", "01. Title", "01_Title", "01 Title"
	const leadingMatch = base.match(/^(\d{1,3})(?:\s*[-_.)]|\s+)/);
	if (leadingMatch) {
		return {
			discNumber: 1,
			trackNumber: Number.parseInt(leadingMatch[1], 10) || 0,
		};
	}
	// Pattern: "Track 04" or "Chapter 02"
	const wordMatch = base.match(/(?:track|chapter|part|pt)\s*(\d{1,3})/i);
	if (wordMatch) {
		return {
			discNumber: 1,
			trackNumber: Number.parseInt(wordMatch[1], 10) || 0,
		};
	}
	return { discNumber: 1, trackNumber: 0 };
}

// Sort tracks in authentic album order (Disc -> Track Number -> Natural Filename/Title order)
export function sortAlbumTracks(tracks = []) {
	return [...tracks].sort((a, b) => {
		const discA = Number(a.discNumber) || 1;
		const discB = Number(b.discNumber) || 1;
		if (discA !== discB) return discA - discB;

		const trkA = Number(a.trackNumber) || 0;
		const trkB = Number(b.trackNumber) || 0;
		if (trkA > 0 && trkB > 0 && trkA !== trkB) return trkA - trkB;
		if (trkA > 0 && trkB === 0) return -1;
		if (trkB > 0 && trkA === 0) return 1;

		const nameA = a.filename || a.title || "";
		const nameB = b.filename || b.title || "";
		return nameA.localeCompare(nameB, undefined, {
			numeric: true,
			sensitivity: "base",
		});
	});
}

function readAscii(bytes, start, length) {
	let out = "";
	const end = Math.min(bytes.length, start + length);
	for (let i = start; i < end; i++) {
		if (bytes[i] === 0) break;
		out += String.fromCharCode(bytes[i]);
	}
	return out;
}

function normalizeMetaText(str) {
	return String(str || "")
		.replace(/\0/g, "")
		.replace(/\uFEFF/g, "")
		.normalize("NFC")
		.trim();
}

function decodeWindows1252(bytes) {
	try {
		if (typeof TextDecoder !== "undefined") {
			return new TextDecoder("windows-1252").decode(bytes);
		}
	} catch {}
	let latin = "";
	for (let i = 0; i < bytes.length; i++) {
		if (bytes[i] === 0) continue;
		latin += String.fromCharCode(bytes[i]);
	}
	return latin;
}

function decodeUtf16Bytes(bytes, bigEndian) {
	try {
		if (typeof TextDecoder !== "undefined") {
			return new TextDecoder(bigEndian ? "utf-16be" : "utf-16le").decode(bytes);
		}
	} catch {}
	let out = "";
	for (let i = 0; i + 1 < bytes.length; i += 2) {
		const code = bigEndian
			? (bytes[i] << 8) | bytes[i + 1]
			: bytes[i] | (bytes[i + 1] << 8);
		if (code !== 0) out += String.fromCharCode(code);
	}
	return out;
}

function decodeTextFrame(bytes, start, length) {
	if (length <= 1 || start + length > bytes.length) return "";
	const encoding = bytes[start];
	const payload = bytes.subarray(start + 1, start + length);

	if (encoding === 1) {
		if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
			return normalizeMetaText(decodeUtf16Bytes(payload.subarray(2), true));
		}
		if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
			return normalizeMetaText(decodeUtf16Bytes(payload.subarray(2), false));
		}
		const isBe =
			payload.length >= 2 && payload[0] === 0x00 && payload[1] !== 0x00;
		return normalizeMetaText(decodeUtf16Bytes(payload, isBe));
	}
	if (encoding === 2) {
		return normalizeMetaText(decodeUtf16Bytes(payload, true));
	}
	// encoding === 0 (ISO-8859-1 / Windows-1252) or encoding === 3 (UTF-8)
	return decodeUtf8OrLatin1(payload, 0, payload.length);
}

function readSynchsafeInt32(bytes, offset) {
	return (
		((bytes[offset] & 0x7f) << 21) |
		((bytes[offset + 1] & 0x7f) << 14) |
		((bytes[offset + 2] & 0x7f) << 7) |
		(bytes[offset + 3] & 0x7f)
	);
}

function readUInt32BE(bytes, offset) {
	return (
		((bytes[offset] << 24) >>> 0) +
		((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3])
	);
}

function readUInt64BE(bytes, offset) {
	const hi = readUInt32BE(bytes, offset);
	const lo = readUInt32BE(bytes, offset + 4);
	return hi * 4294967296 + lo;
}

function decodeUtf8OrLatin1(bytes, start, end) {
	const sub = bytes.subarray(start, end);
	let hasNonAscii = false;
	for (let i = 0; i < sub.length; i++) {
		if (sub[i] >= 0x80) {
			hasNonAscii = true;
			break;
		}
	}
	if (!hasNonAscii) {
		return normalizeMetaText(readAscii(sub, 0, sub.length));
	}
	try {
		if (typeof TextDecoder !== "undefined") {
			const strictUtf8 = new TextDecoder("utf-8", { fatal: true }).decode(sub);
			return normalizeMetaText(strictUtf8);
		}
	} catch {}
	return normalizeMetaText(decodeWindows1252(sub));
}

function findAsciiBox(bytes, tag4, startOffset = 0) {
	const c0 = tag4.charCodeAt(0);
	const c1 = tag4.charCodeAt(1);
	const c2 = tag4.charCodeAt(2);
	const c3 = tag4.charCodeAt(3);
	const end = bytes.length - 4;
	for (let i = startOffset; i <= end; i++) {
		if (
			bytes[i] === c0 &&
			bytes[i + 1] === c1 &&
			bytes[i + 2] === c2 &&
			bytes[i + 3] === c3
		) {
			return i;
		}
	}
	return -1;
}

// Extract real M4B / MP4 chapters from moov atom bytes:
// Supports BOTH Nero/QuickTime 'chpl' chapter tables AND QuickTime 'trak' chapter text tracks!
export function parseMp4ChaptersFromMoovBytes(moovBytes, readFileSlice) {
	if (!moovBytes || moovBytes.length < 16) return [];

	// Method A: 'chpl' chapter table atom inside moov -> udta
	const chplIdx = findAsciiBox(moovBytes, "chpl", 4);
	if (chplIdx >= 4) {
		const chplStart = chplIdx - 4;
		const chplSize = readUInt32BE(moovBytes, chplStart);
		if (chplSize > 16 && chplStart + chplSize <= moovBytes.length) {
			const chpl = moovBytes.subarray(chplStart, chplStart + chplSize);
			// Layout (FFmpeg mov_read_chpl): version(1) flags(3) [v1: reserved(4)] count(1)
			const countPos = chpl[8] >= 1 ? 16 : 12;
			const count = chpl[countPos];
			let cPos = countPos + 1;
			const chapters = [];
			for (let idx = 0; idx < count && cPos + 9 <= chpl.length; idx++) {
				const start100ns = readUInt64BE(chpl, cPos);
				const startSec = Math.max(0, Math.round(start100ns / 10000000));
				const titleLen = chpl[cPos + 8];
				cPos += 9;
				if (cPos + titleLen > chpl.length) break;
				const title = decodeUtf8OrLatin1(chpl, cPos, cPos + titleLen);
				cPos += titleLen;
				if (title) {
					chapters.push({ index: chapters.length + 1, title, startSec });
				}
			}
			if (chapters.length > 0) return chapters;
		}
	}

	// Method B: QuickTime chapter text track ('trak' with 'text'/'tx3g' samples in mdat)
	if (typeof readFileSlice !== "function") return [];
	let searchPos = 8;
	while (searchPos + 8 <= moovBytes.length) {
		const trakIdx = findAsciiBox(moovBytes, "trak", searchPos);
		if (trakIdx < 4) break;
		const trakStart = trakIdx - 4;
		const trakSize = readUInt32BE(moovBytes, trakStart);
		if (trakSize < 16 || trakStart + trakSize > moovBytes.length) {
			searchPos = trakIdx + 4;
			continue;
		}
		const trak = moovBytes.subarray(trakStart, trakStart + trakSize);
		searchPos = trakStart + trakSize;

		const isTextTrack =
			findAsciiBox(trak, "text", 0) >= 0 || findAsciiBox(trak, "tx3g", 0) >= 0;
		if (!isTextTrack) continue;

		let timescale = 1000;
		const mdhdIdx = findAsciiBox(trak, "mdhd", 4);
		if (mdhdIdx >= 4) {
			const mdhdStart = mdhdIdx - 4;
			const ver = trak[mdhdStart + 8];
			timescale =
				ver === 1
					? readUInt32BE(trak, mdhdStart + 28)
					: readUInt32BE(trak, mdhdStart + 20);
		}

		const sampleDurations = [];
		const sttsIdx = findAsciiBox(trak, "stts", 4);
		if (sttsIdx >= 4) {
			const sttsStart = sttsIdx - 4;
			const entryCount = readUInt32BE(trak, sttsStart + 12);
			let p = sttsStart + 16;
			for (let i = 0; i < entryCount && p + 8 <= trak.length; i++) {
				const sCount = readUInt32BE(trak, p);
				const sDelta = readUInt32BE(trak, p + 4);
				for (let k = 0; k < sCount && sampleDurations.length < 2000; k++) {
					sampleDurations.push(sDelta);
				}
				p += 8;
			}
		}

		const chunkOffsets = [];
		const stcoIdx = findAsciiBox(trak, "stco", 4);
		const co64Idx = findAsciiBox(trak, "co64", 4);
		if (stcoIdx >= 4) {
			const stcoStart = stcoIdx - 4;
			const entryCount = readUInt32BE(trak, stcoStart + 12);
			let p = stcoStart + 16;
			for (let i = 0; i < entryCount && p + 4 <= trak.length; i++) {
				chunkOffsets.push(readUInt32BE(trak, p));
				p += 4;
			}
		} else if (co64Idx >= 4) {
			const co64Start = co64Idx - 4;
			const entryCount = readUInt32BE(trak, co64Start + 12);
			let p = co64Start + 16;
			for (let i = 0; i < entryCount && p + 8 <= trak.length; i++) {
				chunkOffsets.push(readUInt64BE(trak, p));
				p += 8;
			}
		}

		const sampleSizes = [];
		const stszIdx = findAsciiBox(trak, "stsz", 4);
		if (stszIdx >= 4) {
			const stszStart = stszIdx - 4;
			const uniformSize = readUInt32BE(trak, stszStart + 12);
			const sampleCount = readUInt32BE(trak, stszStart + 16);
			let p = stszStart + 20;
			for (let i = 0; i < sampleCount && i < 2000; i++) {
				if (uniformSize > 0) {
					sampleSizes.push(uniformSize);
				} else if (p + 4 <= trak.length) {
					sampleSizes.push(readUInt32BE(trak, p));
					p += 4;
				}
			}
		}

		const sampleOffsets = [];
		const stscIdx = findAsciiBox(trak, "stsc", 4);
		if (stscIdx >= 4 && chunkOffsets.length > 0) {
			const stscStart = stscIdx - 4;
			const entryCount = readUInt32BE(trak, stscStart + 12);
			const stscEntries = [];
			let p = stscStart + 16;
			for (let i = 0; i < entryCount && p + 12 <= trak.length; i++) {
				stscEntries.push({
					firstChunk: readUInt32BE(trak, p),
					samplesPerChunk: readUInt32BE(trak, p + 4),
				});
				p += 12;
			}
			let sampleIdx = 0;
			for (let cIdx = 0; cIdx < chunkOffsets.length; cIdx++) {
				const chunkNum = cIdx + 1;
				let spc = 1;
				for (const e of stscEntries) {
					if (chunkNum >= e.firstChunk) spc = e.samplesPerChunk;
				}
				let curOffset = chunkOffsets[cIdx];
				for (let s = 0; s < spc && sampleIdx < sampleSizes.length; s++) {
					sampleOffsets.push(curOffset);
					curOffset += sampleSizes[sampleIdx] || 0;
					sampleIdx++;
				}
			}
		}

		if (sampleOffsets.length > 0) {
			const chapters = [];
			let accTicks = 0;
			for (let i = 0; i < sampleOffsets.length; i++) {
				const startSec =
					timescale > 0 ? Math.max(0, Math.round(accTicks / timescale)) : 0;
				accTicks += sampleDurations[i] || 0;
				const off = sampleOffsets[i];
				const sz = Math.min(512, sampleSizes[i] || 256);
				if (off > 0 && sz >= 2) {
					try {
						const sBytes = readFileSlice(off, sz);
						if (sBytes && sBytes.length >= 2) {
							const strLen = (sBytes[0] << 8) | sBytes[1];
							if (strLen > 0 && 2 + strLen <= sBytes.length) {
								const title = decodeUtf8OrLatin1(sBytes, 2, 2 + strLen);
								if (title) {
									chapters.push({
										index: chapters.length + 1,
										title,
										startSec,
									});
								}
							}
						}
					} catch {}
				}
			}
			if (chapters.length > 0) return chapters;
		}
	}

	return [];
}

function extractImageSlice(payload) {
	const limit = Math.min(payload.length - 4, 256);
	for (let i = 0; i < limit; i++) {
		if (
			payload[i] === 0xff &&
			payload[i + 1] === 0xd8 &&
			payload[i + 2] === 0xff
		) {
			return {
				mime: "image/jpeg",
				ext: "jpg",
				data: payload.subarray(i),
			};
		}
		if (
			payload[i] === 0x89 &&
			payload[i + 1] === 0x50 &&
			payload[i + 2] === 0x4e &&
			payload[i + 3] === 0x47
		) {
			return {
				mime: "image/png",
				ext: "png",
				data: payload.subarray(i),
			};
		}
	}
	return null;
}

function parseID3v2(bytes) {
	if (bytes.length < 10 || readAscii(bytes, 0, 3) !== "ID3") return null;
	const version = bytes[3];
	const tagSize = readSynchsafeInt32(bytes, 6);
	const endOffset = Math.min(bytes.length, 10 + tagSize);

	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBytes: null,
		imageMime: null,
		imageExt: null,
	};
	let offset = 10;

	while (offset + 10 <= endOffset) {
		const frameId =
			version === 2 ? readAscii(bytes, offset, 3) : readAscii(bytes, offset, 4);
		if (!frameId || !/^[A-Z0-9]{3,4}$/.test(frameId)) break;

		let frameSize = 0;
		const headerLen = version === 2 ? 6 : 10;
		if (version === 2) {
			frameSize =
				(bytes[offset + 3] << 16) |
				(bytes[offset + 4] << 8) |
				bytes[offset + 5];
		} else if (version === 4) {
			frameSize = readSynchsafeInt32(bytes, offset + 4);
		} else {
			frameSize = readUInt32BE(bytes, offset + 4);
		}

		if (frameSize <= 0 || offset + headerLen + frameSize > bytes.length) break;
		const frameStart = offset + headerLen;

		if (frameId === "TIT2" || frameId === "TT2") {
			meta.title = decodeTextFrame(bytes, frameStart, frameSize) || meta.title;
		} else if (frameId === "TPE1" || frameId === "TP1") {
			meta.artist =
				decodeTextFrame(bytes, frameStart, frameSize) || meta.artist;
		} else if ((frameId === "TPE2" || frameId === "TP2") && !meta.artist) {
			meta.artist =
				decodeTextFrame(bytes, frameStart, frameSize) || meta.artist;
		} else if (frameId === "TALB" || frameId === "TAL") {
			meta.album = decodeTextFrame(bytes, frameStart, frameSize) || meta.album;
		} else if (frameId === "TRCK" || frameId === "TRK") {
			const rawTrk = decodeTextFrame(bytes, frameStart, frameSize);
			const num = Number.parseInt(String(rawTrk).split("/")[0], 10);
			if (num > 0) meta.trackNumber = num;
		} else if (frameId === "TPOS" || frameId === "TPA") {
			const rawDisc = decodeTextFrame(bytes, frameStart, frameSize);
			const num = Number.parseInt(String(rawDisc).split("/")[0], 10);
			if (num > 0) meta.discNumber = num;
		} else if ((frameId === "APIC" || frameId === "PIC") && !meta.imageBytes) {
			const payload = bytes.subarray(frameStart, frameStart + frameSize);
			const img = extractImageSlice(payload);
			if (img && img.data.length > 32) {
				meta.imageBytes = img.data;
				meta.imageMime = img.mime;
				meta.imageExt = img.ext;
			}
		}

		offset += headerLen + frameSize;
	}

	return meta;
}

function parseMP4Atoms(bytes) {
	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBytes: null,
		imageMime: null,
		imageExt: null,
	};
	const len = bytes.length;

	for (let i = 4; i < len - 16; i++) {
		const b0 = bytes[i];
		const b1 = bytes[i + 1];
		const b2 = bytes[i + 2];
		const b3 = bytes[i + 3];

		if (
			!meta.imageBytes &&
			b0 === 0x63 &&
			b1 === 0x6f &&
			b2 === 0x76 &&
			b3 === 0x72
		) {
			const atomSize = readUInt32BE(bytes, i - 4);
			if (atomSize > 16 && atomSize <= len - (i - 4)) {
				const slice = bytes.subarray(i + 4, i - 4 + atomSize);
				const img = extractImageSlice(slice);
				if (img && img.data.length > 32) {
					meta.imageBytes = img.data;
					meta.imageMime = img.mime;
					meta.imageExt = img.ext;
				}
			}
		}

		// 'trkn' atom (0x74 0x72 0x6B 0x6E) -> track number in MP4/M4A/M4B
		if (
			!meta.trackNumber &&
			b0 === 0x74 &&
			b1 === 0x72 &&
			b2 === 0x6b &&
			b3 === 0x6e &&
			i + 24 < len
		) {
			if (readAscii(bytes, i + 8, 4) === "data") {
				const trkNum = (bytes[i + 22] << 8) | bytes[i + 23];
				if (trkNum > 0 && trkNum < 1000) meta.trackNumber = trkNum;
			}
		}

		// 'disk' atom (0x64 0x69 0x73 0x6B) -> disc number in MP4/M4A/M4B
		if (
			b0 === 0x64 &&
			b1 === 0x69 &&
			b2 === 0x73 &&
			b3 === 0x6b &&
			i + 24 < len
		) {
			if (readAscii(bytes, i + 8, 4) === "data") {
				const dskNum = (bytes[i + 22] << 8) | bytes[i + 23];
				if (dskNum > 0 && dskNum < 100) meta.discNumber = dskNum;
			}
		}

		// 'aART', 'soar', 'soaa', 'sonm', 'soal' atoms (fast byte check first!)
		if (
			(b0 === 0x61 && b1 === 0x41 && b2 === 0x52 && b3 === 0x54) ||
			(b0 === 0x73 && b1 === 0x6f)
		) {
			const fourCC = String.fromCharCode(b0, b1, b2, b3);
			if (
				fourCC === "aART" ||
				fourCC === "soar" ||
				fourCC === "soaa" ||
				fourCC === "sonm" ||
				fourCC === "soal"
			) {
				const atomSize = readUInt32BE(bytes, i - 4);
				if (atomSize > 24 && atomSize < 2048 && i - 4 + atomSize <= len) {
					if (readAscii(bytes, i + 8, 4) === "data") {
						const dataSize = readUInt32BE(bytes, i + 4);
						const textLen = Math.max(0, dataSize - 16);
						const text = decodeUtf8OrLatin1(bytes, i + 20, i + 20 + textLen);
						if (text) {
							if (fourCC === "sonm" && !meta.title) meta.title = text;
							if (
								(fourCC === "aART" || fourCC === "soar" || fourCC === "soaa") &&
								!meta.artist
							) {
								meta.artist = text;
							}
							if (fourCC === "soal" && !meta.album) meta.album = text;
						}
					}
				}
			}
		}

		if (b0 === 0xa9) {
			const tag = String.fromCharCode(b1, b2, b3);
			if (tag === "nam" || tag === "ART" || tag === "alb") {
				const atomSize = readUInt32BE(bytes, i - 4);
				if (atomSize > 24 && atomSize < 2048 && i - 4 + atomSize <= len) {
					const dataMarker = readAscii(bytes, i + 8, 4);
					if (dataMarker === "data") {
						const dataSize = readUInt32BE(bytes, i + 4);
						const textLen = Math.max(0, dataSize - 16);
						const text = decodeUtf8OrLatin1(bytes, i + 20, i + 20 + textLen);
						if (text) {
							if (tag === "nam" && !meta.title) meta.title = text;
							if (tag === "ART" && !meta.artist) meta.artist = text;
							if (tag === "alb" && !meta.album) meta.album = text;
						}
					}
				}
			}
		}
	}

	if (
		meta.title ||
		meta.artist ||
		meta.album ||
		meta.trackNumber ||
		meta.imageBytes
	) {
		return meta;
	}
	return null;
}

function parseFlac(bytes) {
	if (bytes.length < 8 || readAscii(bytes, 0, 4) !== "fLaC") return null;
	const meta = {
		title: null,
		artist: null,
		album: null,
		trackNumber: 0,
		discNumber: 1,
		imageBytes: null,
		imageMime: null,
		imageExt: null,
	};
	let offset = 4;

	while (offset + 4 <= bytes.length) {
		const header = bytes[offset];
		const isLast = (header & 0x80) !== 0;
		const blockType = header & 0x7f;
		const blockLen =
			(bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
		const blockStart = offset + 4;

		if (blockStart + blockLen > bytes.length) break;

		if (blockType === 6 && !meta.imageBytes) {
			const payload = bytes.subarray(blockStart, blockStart + blockLen);
			const img = extractImageSlice(payload);
			if (img && img.data.length > 32) {
				meta.imageBytes = img.data;
				meta.imageMime = img.mime;
				meta.imageExt = img.ext;
			}
		}

		offset = blockStart + blockLen;
		if (isLast) break;
	}
	return meta;
}

export function extractMetadataFromBytes(uint8Bytes) {
	if (!uint8Bytes || uint8Bytes.length < 16) return null;

	const id3 = parseID3v2(uint8Bytes);
	if (
		id3 &&
		(id3.imageBytes || id3.title || id3.artist || id3.album || id3.trackNumber)
	) {
		return id3;
	}

	const flac = parseFlac(uint8Bytes);
	if (flac?.imageBytes) {
		return flac;
	}

	const mp4 = parseMP4Atoms(uint8Bytes);
	if (mp4) {
		return mp4;
	}

	return null;
}

export function generateAlbumCoverSvgDataUri({
	title = "MusicX",
	artist = "Studio",
	album = "Album",
	mediaType = "music",
	seed = 0,
}) {
	const palettes = [
		["#7B1FA2", "#3B1054", "#00E676"],
		["#6A1B9A", "#250D38", "#69F0AE"],
		["#4A148C", "#1A1228", "#00C853"],
		["#8E24AA", "#2C1242", "#00E676"],
	];
	const idx =
		Math.abs(
			(title.charCodeAt(0) || 0) +
				(album.charCodeAt(0) || 0) +
				Number(seed || 0),
		) % palettes.length;
	const [c1, c2, accent] = palettes[idx];
	const safeAlbum = (album || title).replace(/[<>&"']/g, "").slice(0, 20);
	const safeArtist = (artist || "MusicX").replace(/[<>&"']/g, "").slice(0, 24);
	const iconPath =
		mediaType === "audiobook"
			? `<path d="M150 135C150 128 156 122 163 122H195V215H163C156 215 150 209 150 202V135ZM250 135C250 128 244 122 237 122H205V215H237C244 215 250 209 250 202V135Z" stroke="${accent}" stroke-width="6" fill="none"/>`
			: `<circle cx="200" cy="172" r="56" stroke="${accent}" stroke-width="5" fill="none"/><circle cx="200" cy="172" r="14" fill="${accent}"/>`;

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="400" height="400" rx="32" fill="url(#g)"/>
  ${iconPath}
  <text x="36" y="330" fill="#FFFFFF" font-family="Google Sans, sans-serif" font-size="22" font-weight="600">${safeAlbum}</text>
  <text x="36" y="358" fill="#D9A8FF" font-family="Google Sans, sans-serif" font-size="14" font-weight="500">${safeArtist}</text>
</svg>`;

	const bytes = new Uint8Array(svg.length);
	for (let i = 0; i < svg.length; i++) {
		bytes[i] = svg.charCodeAt(i) & 0xff;
	}
	return `data:image/svg+xml;base64,${uint8ToBase64(bytes)}`;
}
