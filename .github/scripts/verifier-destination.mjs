// Vérifie que la redirection du QR code fonctionne réellement après un changement de DESTINATION.
// 1. Lit DESTINATION dans index.html (version poussée) et vérifie que c'est une URL http(s) valide.
// 2. Attend que GitHub Pages serve bien cette nouvelle version (délai max configurable).
// 3. Vérifie que le site de destination répond.
// 4. Ouvre la page publiée dans un vrai navigateur (comme un téléphone qui scanne le QR)
//    et vérifie qu'il est bien redirigé vers DESTINATION.

import { readFileSync, appendFileSync } from "node:fs";

const PAGE_URL = process.env.PAGE_URL || "https://nochka85.github.io/testqr/";
const TIMEOUT_MIN = Number(process.env.TIMEOUT_MIN || 15);
const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const lignes = [];
const log = (m) => { console.log(m); lignes.push(m); };
const resume = (titre) => {
  const texte = `## ${titre}\n\n${lignes.map((l) => `- ${l}`).join("\n")}\n`;
  // Résumé affiché sur la page de l'exécution GitHub Actions
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, texte);
  // Copie réutilisée par l'étape de notification
  if (process.env.RESULTAT_FICHIER) appendFileSync(process.env.RESULTAT_FICHIER, texte);
};
const echec = (m) => {
  log(`❌ ${m}`);
  resume("❌ La redirection du QR code ne fonctionne pas");
  console.log(`::error title=Redirection QR code::${m}`);
  process.exit(1);
};
const avertir = (m) => { log(`⚠️ ${m}`); console.log(`::warning title=Redirection QR code::${m}`); };

function extraireDestination(html) {
  const m = html.match(/const\s+DESTINATION\s*=\s*(["'`])(.*?)\1\s*;/);
  return m ? m[2] : null;
}

// --- 1. DESTINATION dans le dépôt ---
const destination = extraireDestination(readFileSync("index.html", "utf8"));
if (!destination) echec("Impossible de trouver la ligne `const DESTINATION = \"...\";` dans index.html.");
let destUrl;
try { destUrl = new URL(destination); } catch { echec(`DESTINATION n'est pas une URL valide : \`${destination}\``); }
if (!/^https?:$/.test(destUrl.protocol)) echec(`DESTINATION doit commencer par http:// ou https:// : \`${destination}\``);
log(`DESTINATION dans le dépôt : ${destination}`);

// --- 2. Attendre la mise en ligne sur GitHub Pages ---
const fin = Date.now() + TIMEOUT_MIN * 60_000;
let enLigne = null;
while (true) {
  try {
    const r = await fetch(`${PAGE_URL}?verif=${Date.now()}`, { headers: { "Cache-Control": "no-cache" } });
    if (r.ok) enLigne = extraireDestination(await r.text());
  } catch (e) { console.log(`(page injoignable pour l'instant : ${e.message})`); }
  if (enLigne === destination) break;
  if (Date.now() > fin) {
    echec(`Après ${TIMEOUT_MIN} min, ${PAGE_URL} sert toujours \`${enLigne ?? "rien de lisible"}\` au lieu de \`${destination}\`. Le déploiement GitHub Pages a peut-être échoué.`);
  }
  console.log(`En ligne : ${enLigne ?? "?"} — attente du déploiement…`);
  await new Promise((r) => setTimeout(r, 20_000));
}
log(`✅ ${PAGE_URL} sert bien la nouvelle DESTINATION.`);

// --- 3. Le site de destination répond-il ? ---
try {
  const r = await fetch(destination, { redirect: "follow", headers: { "User-Agent": UA } });
  if (r.status < 400) log(`✅ La destination répond (HTTP ${r.status}).`);
  else if ([401, 403, 429].includes(r.status)) avertir(`La destination répond HTTP ${r.status} à un robot. Elle bloque peut-être les vérifications automatiques ; à confirmer à la main.`);
  else echec(`La destination répond HTTP ${r.status} : ${destination}`);
} catch (e) {
  echec(`La destination est injoignable (${e.cause?.code || e.message}) : ${destination}`);
}

// --- 4. Test de bout en bout dans un vrai navigateur ---
const { chromium } = await import("playwright");
const navigateur = await chromium.launch();
const page = await (await navigateur.newContext({ userAgent: UA })).newPage();
const navigations = [];
page.on("request", (req) => {
  if (req.isNavigationRequest() && req.frame() === page.mainFrame()) navigations.push(req.url());
});
try {
  await page.goto(PAGE_URL, { waitUntil: "commit", timeout: 30_000 });
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000 && !navigations.some((u) => new URL(u).host !== new URL(PAGE_URL).host)) {
    await page.waitForTimeout(250);
  }
} catch (e) { console.log(`(navigation : ${e.message})`); }
await navigateur.close();

const normaliser = (u) => { try { return new URL(u).href; } catch { return u; } };
if (navigations.map(normaliser).includes(normaliser(destination))) {
  log(`✅ Un navigateur qui ouvre ${PAGE_URL} est bien redirigé vers ${destination}.`);
} else {
  echec(`Le navigateur n'a pas été redirigé vers ${destination}. Navigations observées : ${navigations.join(" → ") || "aucune"}`);
}

resume("✅ La redirection du QR code fonctionne");
