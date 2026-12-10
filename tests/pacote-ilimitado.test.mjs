/**
 * Pacote ilimitado de 3 meses no /api/assinar (sem chamar o Asaas de verdade).
 * Confere: cobrança única parcelada em 3x (POST /payments, nunca /subscriptions), aceite do termo obrigatório,
 * referência que o webhook do sistema lê, e que os planos por assinatura continuam como em produção.
 * Rodar: node tests/pacote-ilimitado.test.mjs
 */
import { mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "assinar-pacote-"));
copyFileSync(join(raiz, "functions/api/assinar.js"), join(tmp, "assinar.mjs"));
const { onRequestPost, montarPayloads, PLANOS, TERMO_VERSAO, referenciaPacote, hojeSaoPaulo, ErroValidacao, _limparTravas } =
  await import(pathToFileURL(join(tmp, "assinar.mjs")).href);

const env = { ASAAS_KEY: "chave-de-teste" };
const dig = (v) => String(v || "").replace(/\D/g, "");

function asaasFalso(estado, opcoes = {}) {
  const chamadas = [];
  let seq = 0;
  const responder = (status, corpo) =>
    new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (url, init = {}) => {
    const metodo = (init.method || "GET").toUpperCase();
    const u = new URL(url);
    const caminho = u.pathname.replace(/^\/v3/, "");
    const corpo = init.body ? JSON.parse(init.body) : null;
    chamadas.push({ metodo, caminho, corpo });
    if (metodo === "GET" && caminho === "/customers") {
      const q = u.searchParams;
      let lista = estado.customers;
      if (q.get("cpfCnpj")) lista = lista.filter((c) => dig(c.cpfCnpj) === q.get("cpfCnpj"));
      if (q.get("email")) lista = lista.filter((c) => (c.email || "").toLowerCase() === q.get("email").toLowerCase());
      if (q.get("mobilePhone")) lista = lista.filter((c) => dig(c.mobilePhone) === dig(q.get("mobilePhone")));
      return responder(200, { data: lista });
    }
    if (metodo === "GET" && caminho === "/subscriptions") {
      const q = u.searchParams;
      return responder(200, { data: estado.subscriptions.filter((s) => s.customer === q.get("customer") && s.status === "ACTIVE") });
    }
    if (metodo === "POST" && caminho === "/customers") {
      const c = { id: "cus_" + ++seq, ...corpo };
      estado.customers.push(c);
      return responder(200, c);
    }
    if (metodo === "POST" && caminho.startsWith("/customers/")) return responder(200, { id: caminho.split("/")[2] });
    if (metodo === "POST" && caminho === "/subscriptions") {
      const s = { id: "sub_" + ++seq, status: "ACTIVE", ...corpo };
      estado.subscriptions.push(s);
      return responder(200, s);
    }
    if (metodo === "POST" && caminho === "/payments") {
      if (opcoes.cartaoRecusado) return responder(400, { errors: [{ code: "invalid_creditCard", description: "Transação não autorizada." }] });
      const p = { id: "pay_" + ++seq, status: "CONFIRMED", installment: "inst_" + seq, ...corpo };
      (estado.payments ||= []).push(p);
      return responder(200, p);
    }
    return responder(404, { errors: [{ code: "not_found" }] });
  };
  return chamadas;
}

const posts = (chamadas, caminho) => chamadas.filter((c) => c.metodo === "POST" && c.caminho === caminho);

async function chamar(corpo) {
  const r = await onRequestPost({
    request: new Request("https://www.nphairexpress.com.br/api/assinar", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "200.1.2.3" },
      body: JSON.stringify(corpo),
    }),
    env,
  });
  return { status: r.status, corpo: await r.json() };
}

const entrada = (extra = {}) => ({
  plano: "ilim3_cm",
  nome: "Cliente Teste Silva",
  cpf: "390.533.447-05",
  email: "cliente.nova@exemplo.com",
  celular: "(11) 91111-2222",
  aceite_termo: true,
  cartao: { numero: "4111 1111 1111 1111", nomeTitular: "CLIENTE T SILVA", mesValidade: "12", anoValidade: "30", ccv: "123" },
  ...extra,
});

let n = 0;
const ok = (nome) => console.log("ok " + ++n + " — " + nome);

// 1. tabela de planos: os 4 por assinatura como em produção + os 2 pacotes
assert.deepEqual(Object.keys(PLANOS).sort(), ["4cm", "4long", "8cm", "8long", "ilim3_cm", "ilim3_long"]);
assert.deepEqual([PLANOS["4cm"].valor, PLANOS["4long"].valor, PLANOS["8cm"].valor, PLANOS["8long"].valor], [197, 247, 347, 447]);
assert.deepEqual([PLANOS.ilim3_cm.valor, PLANOS.ilim3_cm.parcelas, PLANOS.ilim3_cm.pacote], [597, 3, "ilimitado_curto_medio"]);
assert.deepEqual([PLANOS.ilim3_long.valor, PLANOS.ilim3_long.parcelas, PLANOS.ilim3_long.pacote], [747, 3, "ilimitado_longo"]);
ok("planos antigos intactos e dois pacotes de 3 meses (597 e 747, 3 parcelas)");

// 2. payload do pacote: cobrança parcelada, sem assinatura
{
  const p = montarPayloads(entrada());
  assert.equal(p.subscription, undefined);
  assert.equal(p.pagamento.billingType, "CREDIT_CARD");
  assert.equal(p.pagamento.installmentCount, 3);
  assert.equal(p.pagamento.totalValue, 597);
  assert.equal(p.pagamento.value, undefined, "valor total vai em totalValue; o Asaas calcula a parcela");
  assert.equal(p.pagamento.dueDate, hojeSaoPaulo());
  assert.equal(p.pagamento.description, "Clube da Escova — pacote ilimitado 3 meses (curto/médio)");
  assert.equal(p.pagamento.creditCard.number, "4111111111111111");
  assert.equal(p.pagamento.creditCardHolderInfo.cpfCnpj, "39053344705");
  assert.match(p.pagamento.externalReference, /^clube_pacote\|ilimitado_curto_medio\|site\|2026-12-10-v1\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(p.pagamento.externalReference.length <= 100);
  const longo = montarPayloads(entrada({ plano: "ilim3_long" }));
  assert.equal(longo.pagamento.totalValue, 747);
  assert.ok(longo.pagamento.externalReference.startsWith("clube_pacote|ilimitado_longo|site|" + TERMO_VERSAO + "|"));
  assert.equal(referenciaPacote("ilimitado_longo", new Date("2026-12-10T15:04:05.678Z")), "clube_pacote|ilimitado_longo|site|2026-12-10-v1|2026-12-10T15:04:05Z");
  ok("payload do pacote: 3x no cartão, totalValue, referência com plano, origem, versão e hora do aceite");
}

// 3. sem aceite do termo não monta nem toca no Asaas
{
  for (const aceite of [undefined, false, "true", 1]) {
    assert.throws(() => montarPayloads(entrada({ aceite_termo: aceite })), ErroValidacao, "aceite " + aceite);
  }
  _limparTravas();
  const ch = asaasFalso({ customers: [], subscriptions: [] });
  const r = await chamar(entrada({ aceite_termo: false }));
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /aceita as regras/);
  assert.equal(ch.length, 0);
  ok("sem a caixa de aceite marcada: recusa 400 sem nenhuma chamada ao Asaas");
}

// 4. compra do pacote: cria cliente e UMA cobrança parcelada; nenhuma assinatura
{
  _limparTravas();
  const estado = { customers: [], subscriptions: [] };
  const ch = asaasFalso(estado);
  const r = await chamar(entrada());
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, { ok: true, id: "pay_2", pacote: true });
  assert.equal(posts(ch, "/subscriptions").length, 0);
  const [pg] = posts(ch, "/payments");
  assert.equal(posts(ch, "/payments").length, 1);
  assert.equal(pg.corpo.customer, "cus_1");
  assert.equal(pg.corpo.installmentCount, 3);
  assert.equal(pg.corpo.totalValue, 597);
  assert.equal(pg.corpo.remoteIp, "200.1.2.3");
  assert.equal(pg.corpo.cycle, undefined);
  assert.equal(pg.corpo.nextDueDate, undefined);
  ok("pacote curto/médio: 1 cobrança de R$ 597 em 3x, sem assinatura");
}

// 5. duplo envio do mesmo pacote: só 1 cobrança
{
  _limparTravas();
  const ch = asaasFalso({ customers: [], subscriptions: [] });
  const [a, b] = await Promise.all([chamar(entrada()), chamar(entrada())]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(posts(ch, "/payments").length, 1);
  const c = await chamar(entrada());
  assert.equal(c.status, 409, "reenvio dentro de 2 minutos também é barrado");
  assert.equal(posts(ch, "/payments").length, 1);
  ok("duplo envio e reenvio em 2 minutos: uma cobrança só");
}

// 6. cartão recusado: erro amigável e trava liberada
{
  _limparTravas();
  const ch = asaasFalso({ customers: [], subscriptions: [] }, { cartaoRecusado: true });
  const r = await chamar(entrada());
  assert.equal(r.status, 422);
  assert.match(r.corpo.erro, /Cartão recusado/);
  asaasFalso({ customers: [], subscriptions: [] });
  const de_novo = await chamar(entrada());
  assert.equal(de_novo.status, 200, "depois da recusa ela pode tentar de novo na hora");
  assert.ok(ch.length > 0);
  ok("cartão recusado no pacote: mensagem clara e nova tentativa liberada");
}

// 7. quem já tem assinatura ativa do Clube recebe o aviso antes de comprar o pacote
{
  _limparTravas();
  const estado = {
    customers: [{ id: "cus_ex", name: "Assinante Antiga", cpfCnpj: "39053344705", email: "outra@exemplo.com", mobilePhone: "11987654321" }],
    subscriptions: [{ id: "sub_ex", customer: "cus_ex", status: "ACTIVE", value: 197, description: "Clube da Escova — 4 escovas/mês (curto/médio)" }],
  };
  const ch = asaasFalso(estado);
  const r = await chamar(entrada());
  assert.equal(r.status, 409);
  assert.equal(r.corpo.ja_tem_assinatura, true);
  assert.equal(posts(ch, "/payments").length, 0);
  const r2 = await chamar(entrada({ confirmar_segundo_pacote: r.corpo.confirmacao }));
  assert.equal(r2.status, 200);
  assert.equal(posts(ch, "/payments").length, 1);
  assert.equal(posts(ch, "/payments")[0].corpo.customer, "cus_ex");
  ok("assinante atual: aviso primeiro, pacote só com a confirmação");
}

// 8. planos por assinatura seguem como em produção (assinatura mensal, sem exigir aceite)
for (const [plano, valor] of [["4cm", 197], ["4long", 247], ["8cm", 347], ["8long", 447]]) {
  _limparTravas();
  const estado = { customers: [], subscriptions: [] };
  const ch = asaasFalso(estado);
  const r = await chamar(entrada({ plano, aceite_termo: undefined }));
  assert.equal(r.status, 200, plano);
  assert.equal(r.corpo.pacote, undefined);
  assert.equal(posts(ch, "/payments").length, 0, plano);
  const [sub] = posts(ch, "/subscriptions");
  assert.equal(sub.corpo.value, valor);
  assert.equal(sub.corpo.cycle, "MONTHLY");
  assert.equal(sub.corpo.installmentCount, undefined);
  assert.equal(sub.corpo.externalReference, undefined);
}
ok("4cm, 4long, 8cm e 8long continuam criando assinatura mensal");

// 9. uma cobrança de pacote (sem assinatura) não vira "já tem assinatura" em compra de plano antigo
{
  _limparTravas();
  const estado = { customers: [{ id: "cus_p", cpfCnpj: "39053344705", email: "cliente.nova@exemplo.com", mobilePhone: "11911112222" }], subscriptions: [] };
  const ch = asaasFalso(estado);
  const r = await chamar(entrada({ plano: "4cm" }));
  assert.equal(r.status, 200);
  assert.equal(posts(ch, "/subscriptions").length, 1);
  ok("cliente só com pacote no histórico assina plano mensal sem aviso");
}

console.log("\nTODOS OS TESTES PASSARAM (" + n + " casos)");
