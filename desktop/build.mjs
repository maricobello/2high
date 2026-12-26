// Build do aplicativo offline (Windows): node desktop/build.mjs [--sem-exe]
// 1. empacota desktop/offline.ts (carteira simulada + previsão, no lugar da API) para o navegador;
// 2. monta desktop/resources (página + public/rateio-gd + ícone);
// 3. compila desktop/launcher (Rust) para Windows, com os recursos embutidos → desktop/dist/RateioGD.exe.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = resolve(aqui, "..");
const res = join(aqui, "resources");
const dist = join(aqui, "dist");
const semExe = process.argv.includes("--sem-exe");

// versão da página igual à do site (furar o cache do WebView entre versões)
const rota = readFileSync(join(raiz, "src/app/admin/rateio-gd/route.ts"), "utf8");
const v = /const V = "([^"]+)"/.exec(rota)?.[1];
if (!v) throw new Error("versão V não encontrada em src/app/admin/rateio-gd/route.ts");

// módulos do servidor que o aplicativo não usa: banco, variáveis de ambiente e a trava server-only
const stubs = {
  "server-only": "export {};",
  "@/modules/db/postgres": "export const getSql = () => null;",
  "@/lib/env": "export const env = {};",
};
const apelidos = {
  name: "apelidos",
  setup(b) {
    b.onResolve({ filter: /^(server-only|@\/modules\/db\/postgres|@\/lib\/env)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: stubs[a.path], loader: "js" }));
    b.onResolve({ filter: /^@\// }, async (a) => {
      const r = await b.resolve("./" + a.path.slice(2), { resolveDir: join(raiz, "src"), kind: a.kind });
      return r.errors.length ? { errors: r.errors } : { path: r.path };
    });
  },
};

rmSync(res, { recursive: true, force: true });
mkdirSync(join(res, "rateio-gd"), { recursive: true });
cpSync(join(raiz, "public/rateio-gd"), join(res, "rateio-gd"), { recursive: true });
copyFileSync(join(raiz, "src/app/icon.svg"), join(res, "icon.svg"));

await build({
  entryPoints: [join(aqui, "offline.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  outfile: join(res, "rateio-gd/offline.js"),
  plugins: [apelidos],
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  logLevel: "warning",
});

const pagina = await build({
  entryPoints: [join(raiz, "src/modules/rateio-gd/pagina.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "warning",
});
const { paginaRateioGd } = await import("data:text/javascript;base64," + Buffer.from(pagina.outputFiles[0].text).toString("base64"));
writeFileSync(join(res, "index.html"), paginaRateioGd({ v, offline: true }));
console.log(`recursos prontos em ${res} (versão ${v})`);

if (!semExe) {
  const alvo = "x86_64-pc-windows-gnu";
  const manifesto = join(aqui, "launcher/Cargo.toml");
  execFileSync("cargo", ["build", "--release", "--target", alvo, "--manifest-path", manifesto], { stdio: "inherit" });
  mkdirSync(dist, { recursive: true });
  copyFileSync(join(aqui, "launcher/target", alvo, "release/rateio-gd.exe"), join(dist, "RateioGD.exe"));
  console.log(`executável: ${join(dist, "RateioGD.exe")}`);
}
