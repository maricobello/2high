// Junta o jogo num HTML único (JS, CSS e fontes embutidos) em dist/index.html.
import { build } from "esbuild";
import { readFile, writeFile, mkdir, rm, cp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const read = (p, enc = "utf8") => readFile(join(root, p), enc);

const out = await build({
  entryPoints: [join(root, "src/main.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020", "safari15"],
  write: false,
  legalComments: "none",
});
const js = out.outputFiles[0].text;

let css = await read("style.css");
for (const f of ["display-600", "display-800", "body-400", "body-600", "body-700"]) {
  const b64 = (await read(`fonts/${f}.woff2`, null)).toString("base64");
  css = css.replace(`url(fonts/${f}.woff2)`, () => `url(data:font/woff2;base64,${b64})`);
}
if (css.includes("url(fonts/")) throw new Error("fonte não embutida");

const html = await read("index.html");
const STYLE = '<link rel="stylesheet" href="style.css">';
const SCRIPT = '<script type="module" src="src/main.js"></script>';
for (const t of [STYLE, SCRIPT]) if (!html.includes(t)) throw new Error(`index.html sem ${t}`);
const page = html.replace(STYLE, () => `<style>${css}</style>`).replace(SCRIPT, () => `<script>${js}</script>`);

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await writeFile(join(dist, "index.html"), page);
if (existsSync(join(root, "art"))) await cp(join(root, "art"), join(dist, "art"), { recursive: true });
// versões antigas, já montadas (ex.: /v1/)
if (existsSync(join(root, "versoes"))) await cp(join(root, "versoes"), dist, { recursive: true, filter: (f) => !/\.(md|patch)$/.test(f) });
console.log(`dist/index.html ${(page.length / 1024).toFixed(0)} KB`);
