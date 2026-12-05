// Define usuário e senha da conta de quem chama (a conta anônima vira conta com senha,
// sem perder coleção, baralhos e pontos). O "e-mail" é interno, derivado do apelido.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export const emailFor = (nick: string) => {
  const hex = Array.from(new TextEncoder().encode(nick.trim().toLowerCase())).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `u${hex}@jogador.limiar-jogo.vercel.app`;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return reply({ error: "Sessão inválida. Entre de novo." }, 401);
    const { password } = await req.json().catch(() => ({}));
    if (typeof password !== "string" || password.length < 6 || password.length > 72) return reply({ error: "A senha precisa ter de 6 a 72 caracteres." }, 400);
    const { data: prof } = await admin.from("profiles").select("nick").eq("id", user.id).maybeSingle();
    if (!prof) return reply({ error: "Crie o apelido antes da senha." }, 400);
    const { error } = await admin.auth.admin.updateUserById(user.id, { email: emailFor(prof.nick), password, email_confirm: true });
    if (error) {
      if (/already|registered|exists/i.test(error.message)) return reply({ error: "Já existe uma conta com senha para esse usuário." }, 409);
      return reply({ error: error.message }, 400);
    }
    return reply({ ok: true });
  } catch (e) {
    return reply({ error: String((e as Error)?.message || e) }, 500);
  }
});
