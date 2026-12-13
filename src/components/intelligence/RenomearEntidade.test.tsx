import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EntidadeCatalogo } from "../../types/catalogo";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo } from "../../utils/catalogoEntidades";
import { normalizeEntityStem } from "../../utils/entityNormalization";
import { antesEDepoisDoNome, conferirNomeNovo } from "../../utils/renomearEntidade";
import { AvisosDoNome, ConfirmacaoDoNome } from "./RenomearEntidadeAcoes";

const agora = "2026-03-01T10:00:00.000Z";
let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(tipo: "setor" | "sistema", nome: string): EntidadeCatalogo {
  return criarEntidadeCatalogo(
    { tipo, id: idEntidadeCatalogo(tipo, nome, "sec-1"), nome, nomeNormalizado: normalizeEntityStem(nome, tipo), definicao: "d", popiId: "p1", secretariaId: "sec-1" },
    { organizacaoId: "org-a", uid: "u1", agoraIso: agora }
  );
}

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

console.log("\n== Tela de renomear ==");

check("a confirmação mostra 'O nome era:' e 'Vai virar:' com os dois nomes e o que muda", () => {
  const e = { ...ent("setor", "Compras"), validacao: { ...ent("setor", "Compras").validacao, status: "validada" as const } };
  const h = html(<ConfirmacaoDoNome antesDepois={antesEDepoisDoNome(e, "Suprimentos")} />);
  assert.match(h, /O nome era:/);
  assert.match(h, /Vai virar:/);
  assert.match(h, /data-testid="renomear-era">Compras</);
  assert.match(h, /data-testid="renomear-vira">Suprimentos</);
  assert.match(h, /sinônimo/);
  assert.match(h, /volta para &quot;a validar&quot;/);
});

check("confirmação de entidade que já estava a validar não fala em voltar a validar", () => {
  const h = html(<ConfirmacaoDoNome antesDepois={antesEDepoisDoNome(ent("setor", "Compras"), "Suprimentos")} />);
  assert.doesNotMatch(h, /renomear-volta-a-validar/);
});

check("duplicata no mesmo tipo bloqueia e oferece a fusão", () => {
  const a = ent("sistema", "SAP");
  const b = ent("sistema", "Protheus");
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, b]), a, "Protheus");
  const h = html(<AvisosDoNome conferencia={c} aoSugerirFusao={() => {}} />);
  assert.match(h, /Este nome já existe/);
  assert.match(h, /fundir as duas/);
  assert.match(h, /data-testid="renomear-ir-para-fusao"/);
  assert.match(h, /Fundir com &quot;Protheus&quot;/);
});

check("mesmo nome em outro tipo vira só um aviso, sem pedir fusão", () => {
  const a = ent("sistema", "Portal");
  const outro = ent("setor", "Atendimento");
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, outro]), a, "Atendimento");
  const h = html(<AvisosDoNome conferencia={c} aoSugerirFusao={() => {}} />);
  assert.match(h, /data-testid="renomear-aviso-outro-tipo"/);
  assert.doesNotMatch(h, /renomear-duplicata|renomear-ir-para-fusao/);
});

check("nome inválido mostra o problema", () => {
  const a = ent("sistema", "SAP");
  const h = html(<AvisosDoNome conferencia={conferirNomeNovo(agruparCatalogoPorTipo([a]), a, "")} />);
  assert.match(h, /role="alert"[^>]*data-testid="renomear-problema">Escreva o nome novo/);
});

console.log(`\n${ok} verificações ok`);
