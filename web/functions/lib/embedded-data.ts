/**
 * Serverio puslapio embedded duomenys: serverio JSON įdėtas į HTML
 * `<script type="application/json">` tag'ą. Client'as (ServerDetail) jį skaito
 * iškart po React boot — API round-trip critical path'e dingsta (PSI mobile LCP 6.3 s).
 * Botams share prerender'is lieka atskiras (share-meta.ts).
 */

export const EMBEDDED_SERVER_ELEMENT_ID = 'embedded-server';

/** Escape'inti JSON script tag'ui: `<` → `\u003c` — apsauga nuo `</script>` break-out. */
export function escapeJsonForScript(json: string): string {
  return json.replace(/</g, '\\u003c');
}

/** Įterpia script tag'ą prieš `</body>`; jei HTML neturi jo — append'ina pabaigoje. */
export function injectEmbeddedData(html: string, scriptTag: string): string {
  const idx = html.lastIndexOf('</body>');
  return idx === -1 ? html + scriptTag : html.slice(0, idx) + scriptTag + html.slice(idx);
}

/** Įterpia tag'ą prieš `</head>` (pvz., preconnect link'ai); jei `</head>` nėra — append'ina. */
export function injectHeadTag(html: string, tag: string): string {
  const idx = html.indexOf('</head>');
  return idx === -1 ? html + tag : html.slice(0, idx) + tag + html.slice(idx);
}

/**
 * Įterpia matomą SSR fallback turinį Į SPA šaknį (`<div id="root">…`),
 * kad JS nevykdantys crawler'iai ir pirminio HTML parseris matytų tekstą ir
 * nuorodas. React boot'as šį turinį pakeičia savo renderiu (createRoot).
 * Jei žymeklio nėra — append'ina pradžioje.
 *
 * KODĖL viduje, o ne `<noscript>` prieš šaknį: kai scripting įjungtas
 * (Google rendered DOM), `<noscript>` vaikai yra tekstas, ne elementai —
 * ten gyvenančios nuorodos rendered DOM'e nematytos kaip nuorodos.
 */
export function injectSsrFallback(html: string, markup: string): string {
  const marker = '<div id="root">';
  const idx = html.indexOf(marker);
  return idx === -1 ? markup + html : html.slice(0, idx + marker.length) + markup + html.slice(idx + marker.length);
}

/**
 * Pašalina statinio `index.html` SEO bloką prieš įterpiant puslapio meta.
 *
 * KODĖL: `web/index.html` turi globalų `<title>`, `description`, `og:*` ir
 * `twitter:*`. Jei jų nepašalintume, `/server/:id` HTML turėtų DVI skirtingas
 * reikšmes tą pačią dieną (globalią ir serverio), o crawler'is ima pirmą.
 * Liečiami tik žinomi vienos eilutės tag'ai; favicon/viewport/theme-color lieka.
 */
export function replaceStaticHeadSeo(html: string): string {
  return html
    .replace(/<title>[^<]*<\/title>\s*/i, '')
    .replace(
      /<meta\s+(?:name="(?:description|keywords)"|property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\s*/gi,
      ''
    )
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
}

export function buildEmbeddedServerScript(server: unknown): string {
  const json = escapeJsonForScript(JSON.stringify(server));
  return `<script type="application/json" id="${EMBEDDED_SERVER_ELEMENT_ID}">${json}</script>`;
}
