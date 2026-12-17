// Descadastro dos e-mails do Clube. Abrir o link só mostra a página; quem confirma é o botão (ou o "cancelar inscrição" do próprio e-mail).
const pagina = (miolo, status = 200) => new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>NP Hair Express</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f3f1ee;font-family:Arial,sans-serif;text-align:center;color:#111"><main style="padding:32px;max-width:420px">${miolo}</main></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
const token = (u) => { const t = new URL(u).searchParams.get("t") || ""; return /^[0-9a-f-]{36}$/i.test(t) ? t : null; };
export const onRequestGet = ({ request }) => token(request.url)
  ? pagina('<h1 style="font-size:26px">Não quer mais receber nossos e-mails?</h1><form method="post"><button style="margin-top:12px;padding:16px 26px;border:0;border-radius:8px;background:#111;color:#fff;font-size:17px;cursor:pointer">Parar de receber</button></form>')
  : pagina('<h1 style="font-size:26px">Este link não é válido.</h1>', 400);
export async function onRequestPost({ request }) {
  const t = token(request.url);
  if (!t) return pagina('<h1 style="font-size:26px">Este link não é válido.</h1>', 400);
  const r = await fetch("https://ewxiaxsmohxuabcmxuyc.supabase.co/functions/v1/email-sair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t }) }).catch(() => null);
  return r && r.ok ? pagina('<h1 style="font-size:26px">Pronto. Você não vai mais receber nossos e-mails.</h1>') : pagina('<h1 style="font-size:26px">Não deu certo agora. Tente de novo em alguns minutos.</h1>', 502);
}
