/**
 * Ajuste 2: durante o lote, obterCatalogoParaIA devolve o catálogo em memória
 * mesmo depois do TTL curto do cache da sessão.
 */
import assert from "node:assert/strict";
import {
  definirLoteSincronizacaoParaTeste,
  guardarCatalogoEmCache,
  obterCatalogoParaIA,
  type LoteSincronizacaoCatalogo,
} from "../firebaseCatalogo.ts";
import { emptyCatalogoPorTipo } from "./catalogoEntidades.ts";
import type { UserProfile } from "../types.ts";
import type { EntidadeCatalogo } from "../types/catalogo.ts";

function entidade(id: string, nome: string): EntidadeCatalogo {
  return {
    id,
    nome,
    tipo: "setor",
    organizacao_id: "org-prefeitura-sjc",
    nome_normalizado: nome.toLowerCase(),
    sinonimos: [],
    sinonimos_normalizados: [],
    definicao: "",
    popi_ids: [],
    secretaria_ids: ["sec-a"],
    total_popis: 0,
    status_registro: "ativo",
    validacao: {
      status: "pendente",
      validado_por_uid: null,
      validado_por_nome: null,
      validado_em: null,
      observacao: null,
      origem: null,
    },
    criado_em: "2026-01-01T00:00:00.000Z",
    atualizado_em: "2026-01-01T00:00:00.000Z",
    atualizado_por: "u1",
    versao_schema: 1,
  } as EntidadeCatalogo;
}

async function main() {
  const perfil = { uid: "u-lote", active: true, role: "admin" } as UserProfile;
  const catalogoLote = emptyCatalogoPorTipo();
  catalogoLote.setor = [entidade("setor-lote", "Do lote")];
  const catalogoVelho = emptyCatalogoPorTipo();
  catalogoVelho.setor = [entidade("setor-velho", "Cache antigo")];

  guardarCatalogoEmCache("org-prefeitura-sjc", perfil, catalogoVelho);
  const lote: LoteSincronizacaoCatalogo = {
    organizacaoId: "org-prefeitura-sjc",
    acesso: { perfil, membro: null },
    catalogo: catalogoLote,
    relacoes: [],
    mudouCatalogo: false,
    mudouRelacoes: false,
  };
  definirLoteSincronizacaoParaTeste(lote);

  const agora = Date.now();
  const depoisDeCincoMin = agora + 6 * 60 * 1000;
  const realNow = Date.now;
  Date.now = () => depoisDeCincoMin;
  try {
    const obtido = await obterCatalogoParaIA("org-prefeitura-sjc", { perfil, membro: null });
    assert.equal(obtido?.setor[0]?.id, "setor-lote");
    assert.equal(obtido?.setor[0]?.nome, "Do lote");
  } finally {
    Date.now = realNow;
    definirLoteSincronizacaoParaTeste(null);
  }

  // Lote de outra organização não vaza o catálogo.
  definirLoteSincronizacaoParaTeste(lote);
  try {
    const outra = emptyCatalogoPorTipo();
    outra.setor = [entidade("setor-emp", "Emplog")];
    guardarCatalogoEmCache("org-emplog-mxjng87z", perfil, outra);
    const obtidoOutra = await obterCatalogoParaIA("org-emplog-mxjng87z", { perfil, membro: null });
    assert.equal(obtidoOutra?.setor[0]?.id, "setor-emp");
  } finally {
    definirLoteSincronizacaoParaTeste(null);
  }

  console.log("loteCatalogoIA: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
