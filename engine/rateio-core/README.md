# Motor do Rateio GD (Rust → WebAssembly)

Motor do módulo **Rateio base** (`/admin/rateio-gd`). Regras do rateio ALFA (carga mínima 90%,
performance < 80%, zerar saldo > 12 meses, UC em 2 usinas, soma 100% com 2 casas, mínimo 0,01%),
método otimizado e fórmula clássica, projeção de saldo e validação regulatória (Lei 14.300/2022,
REN 1.000/2021).

O wasm já compilado fica em `public/rateio-gd/pkg/` (o build do Next não precisa de Rust).
Para recompilar depois de mudar o motor:

```bash
cd engine/rateio-core && cargo test
wasm-pack build --release --target web --out-dir /tmp/pkg --out-name rateio_core --no-typescript
npx -p binaryen wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext /tmp/pkg/rateio_core_bg.wasm -o ../../public/rateio-gd/pkg/rateio_core_bg.wasm
cp /tmp/pkg/rateio_core.js ../../public/rateio-gd/pkg/
```

e suba o número `V` em `src/app/admin/rateio-gd/route.ts` para furar o cache.
