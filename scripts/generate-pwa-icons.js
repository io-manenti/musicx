// Script para gerar todos os icones do MusicX (mobile assets + PWA icons).
// Icone: fundo roxo flat (#7B1FA2) com nota musical flat preenchida apenas em branco (#FFFFFF).

const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");

const MOBILE_ASSETS = path.join(__dirname, "..", "mobile", "assets");
const PWA_ICONS = path.join(__dirname, "..", "server", "public", "icons");
const PUBLIC_DIR = path.join(__dirname, "..", "server", "public");

// Cor principal: #7B1FA2 (R: 123, G: 31, B: 162)
const BG = { r: 123, g: 31, b: 162, alpha: 1 };

// Nota musical dupla (beamed eighth notes) flat, apenas em branco (#FFFFFF)
const FLAT_WHITE_NOTE = `
  <g fill="#FFFFFF">
    <path d="M395 278 L732 212 C748 209 762 221 762 238 L762 322 L395 388 Z" />
    <rect x="395" y="278" width="44" height="395" rx="12" />
    <rect x="718" y="218" width="44" height="395" rx="12" />
    <ellipse cx="348" cy="686" rx="88" ry="66" transform="rotate(-18 348 686)" />
    <ellipse cx="671" cy="624" rx="88" ry="66" transform="rotate(-18 671 624)" />
  </g>`;

function createMusicXCircleSvg(size = 1024) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">
  <circle cx="512" cy="512" r="512" fill="#7B1FA2" />
  ${FLAT_WHITE_NOTE}
</svg>`;
}

function createMusicXRoundedSvg(size = 1024) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">
  <rect width="1024" height="1024" rx="224" fill="#7B1FA2" />
  ${FLAT_WHITE_NOTE}
</svg>`;
}

function createMusicXFullBleedSvg(size = 1024) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">
  <rect width="1024" height="1024" fill="#7B1FA2" />
  ${FLAT_WHITE_NOTE}
</svg>`;
}

function createMusicXForegroundNoteSvg(size = 1024) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">
  <g transform="translate(512 512) scale(0.66) translate(-512 -512)">
    ${FLAT_WHITE_NOTE}
  </g>
</svg>`;
}

const CIRCLE_ICONS = [
	{ size: 192, file: "icon-192.png" },
	{ size: 512, file: "icon-512.png" },
	{ size: 32, file: "favicon-32.png" },
	{ size: 16, file: "favicon-16.png" },
];

async function main() {
	fs.mkdirSync(MOBILE_ASSETS, { recursive: true });
	fs.mkdirSync(PWA_ICONS, { recursive: true });

	const circleSvg = Buffer.from(createMusicXCircleSvg(1024));
	const roundedSvg = Buffer.from(createMusicXRoundedSvg(1024));
	const fullBleedSvg = Buffer.from(createMusicXFullBleedSvg(1024));
	const foregroundNoteSvg = Buffer.from(createMusicXForegroundNoteSvg(1024));

	// 1) mobile/assets/icon.png & splash.png (1024x1024 rounded flat purple + white note)
	await sharp(roundedSvg)
		.resize(1024, 1024)
		.png()
		.toFile(path.join(MOBILE_ASSETS, "icon.png"));
	console.log("gerado mobile/assets/icon.png 1024x1024");

	await sharp(roundedSvg)
		.resize(1024, 1024)
		.png()
		.toFile(path.join(MOBILE_ASSETS, "splash.png"));
	console.log("gerado mobile/assets/splash.png 1024x1024");

	// 2) mobile/assets/adaptive-icon.png & monochrome-icon.png (1024x1024 flat white note on transparent bg)
	await sharp(foregroundNoteSvg)
		.resize(1024, 1024)
		.png()
		.toFile(path.join(MOBILE_ASSETS, "adaptive-icon.png"));
	console.log("gerado mobile/assets/adaptive-icon.png 1024x1024");

	await sharp(foregroundNoteSvg)
		.resize(1024, 1024)
		.png()
		.toFile(path.join(MOBILE_ASSETS, "monochrome-icon.png"));
	console.log("gerado mobile/assets/monochrome-icon.png 1024x1024");

	// 3) mobile/assets/favicon.png & server/public/favicon.png (48x48)
	await sharp(circleSvg)
		.resize(48, 48)
		.png()
		.toFile(path.join(MOBILE_ASSETS, "favicon.png"));
	await sharp(circleSvg)
		.resize(48, 48)
		.png()
		.toFile(path.join(PUBLIC_DIR, "favicon.png"));
	console.log("gerado favicon.png 48x48");

	// 4) Circular PWA icons & favicons in server/public/icons
	for (const { size, file } of CIRCLE_ICONS) {
		await sharp(circleSvg)
			.resize(size, size, {
				fit: "contain",
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			})
			.png()
			.toFile(path.join(PWA_ICONS, file));
		console.log("gerado", file, `${size}x${size}`);
	}

	// 5) Apple touch icon (180x180 full-bleed flat purple + white note)
	await sharp(fullBleedSvg)
		.resize(180, 180)
		.png()
		.toFile(path.join(PWA_ICONS, "apple-touch-icon.png"));
	console.log("gerado apple-touch-icon.png 180x180");

	// 6) Maskable 512x512 with safe zone on flat #7B1FA2 background
	const inner = 410;
	const resizedNote = await sharp(circleSvg)
		.resize(inner, inner, {
			fit: "contain",
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		})
		.png()
		.toBuffer();

	await sharp({
		create: { width: 512, height: 512, channels: 4, background: BG },
	})
		.composite([{ input: resizedNote, gravity: "center" }])
		.png()
		.toFile(path.join(PWA_ICONS, "icon-maskable-512.png"));
	console.log("gerado icon-maskable-512.png 512x512 (safe zone ~80%)");
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
