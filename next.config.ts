import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Otimizador (HiGHS em WebAssembly) usado no servidor pelo rateio automático do robô da base
  // jsPDF no servidor (dossiê em PDF pela rota e pelo MCP): fica fora do bundle
  serverExternalPackages: ["highs", "jspdf", "jspdf-autotable"],
  outputFileTracingIncludes: {
    "/api/admin/base/coleta": ["./node_modules/highs/build/**"],
    "/api/admin/base/rateio": ["./node_modules/highs/build/**"],
    "/api/cron/base": ["./node_modules/highs/build/**", "./public/rateio-gd/pkg/**"],
    "/api/admin/rateio-gd/automatico": ["./public/rateio-gd/pkg/**"],
    // dossiê em PDF no servidor: motor + fontes Geist
    "/api/rateio-gd/dossie": ["./public/rateio-gd/pkg/**", "./public/rateio-gd/vendor/fontes/**"],
    "/api/mcp/[[...chave]]": ["./public/rateio-gd/pkg/**", "./public/rateio-gd/vendor/fontes/**"],
    // o memorial é lido do arquivo em docs/ na hora de mostrar
    "/admin/rateio/memorial": ["./docs/memorial-de-calculo.md"],
  },
  // CSS do Tailwind embutido no HTML: elimina a requisição que bloqueia a renderização
  experimental: { inlineCss: true },
  // Foto do topo (gerada no Higgsfield): a Vercel baixa, otimiza (AVIF/WebP) e serve do próprio domínio
  images: {
    remotePatterns: [new URL("https://d8j0ntlcm91z4.cloudfront.net/user_300aA2A2UbIvp6ou5XtUmlVDLTR/**")],
    formats: ["image/avif", "image/webp"],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // módulo Rateio GD (estilo base): arquivos estáticos, fora dos buscadores
      { source: "/rateio-gd/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
