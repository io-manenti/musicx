// Injeta tags de PWA e registro do Service Worker no index.html gerado pelo
// "expo export --platform web".
// Uso: node scripts/inject-pwa-into-expo.js <caminho-do-web-build>

const fs = require("node:fs");
const path = require("node:path");

const buildDir = process.argv[2];
if (!buildDir) {
	console.error(
		"Informe o diretorio do build web. Ex: node scripts/inject-pwa-into-expo.js mobile/dist",
	);
	process.exit(1);
}

const indexPath = path.join(buildDir, "index.html");
let html = fs.readFileSync(indexPath, "utf8");

const HEAD_TAGS = `
    <link rel="manifest" href="/manifest.json" />
    <meta name="theme-color" content="#7B1FA2" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="MusicX" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
`;

const SW_SCRIPT = `
    <script>
      if ('serviceWorker' in navigator) {
        window.addEventListener('load', function () {
          navigator.serviceWorker.register('/sw.js').catch(function (e) {
            console.error('Falha ao registrar SW:', e);
          });
        });
      }
    </script>
`;

if (!html.includes('rel="manifest"')) {
	html = html.replace("</head>", `${HEAD_TAGS}</head>`);
}
if (!html.includes("serviceWorker.register('/sw.js')")) {
	html = html.replace("</body>", `${SW_SCRIPT}</body>`);
}

fs.writeFileSync(indexPath, html);
console.log("PWA injetado em", indexPath);
