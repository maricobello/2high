import { describe, expect, it } from "vitest";
import { paginaRateioGd } from "@/modules/rateio-gd/pagina";

describe("página do Rateio GD", () => {
  it("no site: sem o arquivo do aplicativo offline, com o painel e o conector", () => {
    const h = paginaRateioGd({ v: "9" });
    expect(h).not.toContain("offline.js");
    expect(h).toContain('href="/admin/rateio"');
    expect(h).toContain('id="btnClaude"');
    expect(h).toContain("/rateio-gd/app.js?v=9");
  });

  it("no aplicativo: carrega offline.js antes do app e tira o que precisa do servidor", () => {
    const h = paginaRateioGd({ v: "9", offline: true });
    const off = h.indexOf("/rateio-gd/offline.js?v=9");
    const app = h.indexOf("/rateio-gd/app.js?v=9");
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(app);
    // script comum (não module): roda antes do app.js, que é module (adiado)
    expect(h).toMatch(/<script src="\/rateio-gd\/offline\.js\?v=9"><\/script>/);
    expect(h).not.toContain('href="/admin/rateio"');
    expect(h).not.toContain('id="btnClaude"');
    expect(h).toContain('id="btnStack"');
  });

  it("o navegador só fala com quem entregou a página: sem envio para fora, tradutor ou corretor on-line", () => {
    for (const offline of [false, true]) {
      const h = paginaRateioGd({ v: "1", offline });
      const politica = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(h)?.[1] ?? "";
      expect(politica).toContain("default-src 'self'");
      expect(politica).toContain("connect-src 'self'");
      expect(politica).not.toMatch(/https?:|\*|'unsafe-eval'/);
      expect(h.indexOf("Content-Security-Policy")).toBeLessThan(h.indexOf("<link"));
      expect(h).toMatch(/<html[^>]* translate="no"/);
      expect(h).toContain('<meta name="google" content="notranslate">'); // só o translate="no" não impede o Edge de oferecer a tradução
      expect(h).toMatch(/<body[^>]* spellcheck="false" writingsuggestions="false"/);
    }
  });

  it("busca em formulário próprio: o Edge guarda no disco o texto de campo solto na página", () => {
    for (const offline of [false, true]) expect(paginaRateioGd({ v: "1", offline })).toMatch(/<form class="busca" role="search" autocomplete="off">\s*<input id="buscaQ"/);
  });

  it("sem textos da fase com sistema de origem e coleta", () => {
    for (const offline of [false, true]) {
      const h = paginaRateioGd({ v: "1", offline });
      expect(h).not.toMatch(/sistema de origem|robô|somente leitura|banco da Aferi/i);
    }
  });
});
