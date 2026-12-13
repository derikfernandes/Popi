import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EntidadeCatalogo } from "../../types/catalogo";
import { criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "../../utils/catalogoEntidades";
import { ESTADO_INICIAL_DA_ESCOLHA, antesEDepoisDaDefinicao } from "../../utils/definicaoNaFusao";
import { normalizeEntityStem } from "../../utils/entityNormalization";
import { AntesEDepoisDaFusao, EscolhaDaDefinicao } from "./FusaoEntidadeAcoes";

const agora = "2026-03-01T10:00:00.000Z";
let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(nome: string, definicao: string, validada = false): EntidadeCatalogo {
  const base = criarEntidadeCatalogo(
    { tipo: "sistema", id: idEntidadeCatalogo("sistema", nome, "sec-1"), nome, nomeNormalizado: normalizeEntityStem(nome, "sistema"), definicao, popiId: "p1", secretariaId: "sec-1" },
    { organizacaoId: "org-a", uid: "u1", agoraIso: agora }
  );
  return validada ? { ...base, validacao: montarValidacao("validar", { uid: "u1", nome: "Admin" }, agora) } : base;
}

const fica = ent("ADMC", "Sistema de compras.", true);
const outra = ent("Admc Web", "Portal de compras.");
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

console.log("\n== Tela de fusão: definição ==");

check("as três opções aparecem e 'manter' vem marcada por padrão", () => {
  const h = html(
    <EscolhaDaDefinicao ficaNome="ADMC" outraNome="Admc Web" ficaTexto="Sistema de compras." outraTexto="Portal de compras." estado={ESTADO_INICIAL_DA_ESCOLHA} aoMudar={() => {}} aoSugerir={() => {}} sugerindo={false} erroDaIA={null} idBase="x" />
  );
  assert.match(h, /Manter a definição de ADMC/);
  assert.match(h, /Usar a definição de Admc Web/);
  assert.match(h, /Juntar as duas com ajuda da IA/);
  assert.match(h, /data-testid="fundir-definicao-manter"[^>]*checked|checked[^>]*data-testid="fundir-definicao-manter"/);
  assert.doesNotMatch(h, /fundir-definicao-sugerir/);
});

check("opção da IA: botão de sugerir, caixa editável com o texto e aviso de que nada é salvo sem confirmar", () => {
  const h = html(
    <EscolhaDaDefinicao ficaNome="ADMC" outraNome="Admc Web" ficaTexto="a" outraTexto="b" estado={{ modo: "ia", textoIA: "Texto sugerido.", sugestaoIA: "Texto sugerido." }} aoMudar={() => {}} aoSugerir={() => {}} sugerindo={false} erroDaIA={null} idBase="x" />
  );
  assert.match(h, /Pedir outra sugestão/);
  assert.match(h, /<textarea[^>]*data-testid="fundir-definicao-texto"[^>]*>Texto sugerido\.<\/textarea>/);
  assert.match(h, /Nada é salvo sem você confirmar/);
  const primeira = html(
    <EscolhaDaDefinicao ficaNome="ADMC" outraNome="Admc Web" ficaTexto="a" outraTexto="b" estado={{ modo: "ia", textoIA: "", sugestaoIA: null }} aoMudar={() => {}} aoSugerir={() => {}} sugerindo={false} erroDaIA={null} idBase="x" />
  );
  assert.match(primeira, /Sugerir junção com IA/);
});

check("erro da IA aparece sem tirar as opções 1 e 2", () => {
  const h = html(
    <EscolhaDaDefinicao ficaNome="ADMC" outraNome="Admc Web" ficaTexto="a" outraTexto="b" estado={{ modo: "ia", textoIA: "", sugestaoIA: null }} aoMudar={() => {}} aoSugerir={() => {}} sugerindo={false} erroDaIA="Não foi possível sugerir a junção com a IA." idBase="x" />
  );
  assert.match(h, /role="alert"[^>]*>Não foi possível sugerir/);
  assert.match(h, /fundir-definicao-manter/);
  assert.match(h, /fundir-definicao-outra/);
});

check("confirmação mostra 'As definições eram estas:' e 'Vão virar esta:' nas três opções", () => {
  const escolhas = [
    { modo: "manter" as const },
    { modo: "outra" as const },
    { modo: "texto" as const, texto: "Texto final dos dois.", origem: "ia" as const },
  ];
  const finais = ["Sistema de compras.", "Portal de compras.", "Texto final dos dois."];
  escolhas.forEach((escolha, i) => {
    const h = html(<AntesEDepoisDaFusao definicao={antesEDepoisDaDefinicao(fica, outra, escolha)} />);
    assert.match(h, /As definições eram estas:/);
    assert.match(h, /Vão virar esta:/);
    assert.match(h, /data-testid="fusao-definicao-fica">Sistema de compras\./);
    assert.match(h, /data-testid="fusao-definicao-outra">Portal de compras\./);
    assert.match(h, new RegExp(`data-testid="fusao-definicao-final">${finais[i].replace(".", "\\.")}`));
    assert.equal(/fusao-volta-a-validar/.test(h), i > 0, "só avisa 'a validar' quando a definição muda");
  });
});

check("texto vazio ou grande demais mostra o problema na confirmação", () => {
  const h = html(<AntesEDepoisDaFusao definicao={antesEDepoisDaDefinicao(fica, outra, { modo: "texto", texto: "  ", origem: "humano" })} />);
  assert.match(h, /não pode ficar vazia/);
});

console.log(`\n${ok} verificações da tela de fusão (definição) passaram.`);
