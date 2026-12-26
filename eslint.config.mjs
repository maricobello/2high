import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // estúdio de vídeos (Remotion) tem dependências e checagem próprias
    "studio/**",
    // jogo PRUMO: projeto à parte, com testes próprios (jogo/README.md)
    "jogo/**",
    // módulo Rateio GD (estilo base): JS estático + motor Rust/wasm, fora do bundle do Next
    "public/rateio-gd/**",
    "engine/**",
    // aplicativo offline: recursos e executável gerados por desktop/build.mjs
    "desktop/resources/**",
    "desktop/dist/**",
    "desktop/launcher/target/**",
  ]),
]);

export default eslintConfig;
