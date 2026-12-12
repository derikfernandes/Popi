import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo.js";
import type { KgCrossRelationDoc, KgEntityResolutionDoc, KgValidationDoc, PopiIntelligenceDoc } from "../types/intelligence.js";
import type { RelacaoCatalogo } from "../types/relacao.js";
import { agruparCatalogoPorTipo, planejarMigracaoCatalogo, tipoCatalogoRestrito } from "./catalogoEntidades.js";
import { buildDeterministicFirestoreId, normalizeEntityStem, normalizePlainText } from "./entityNormalization.js";
import {
  camposDeValidacaoDaRelacao,
  chaveDoGrafoDaRef,
  chaveNoDoGrafo,
  fundirRelacao,
  indexarCatalogo,
  montarBuscaPorChave,
  relacaoDeCruzada,
  relacoesDoPopi,
} from "./relacoesCatalogo.js";

const MAX_SINONIMOS = 100;
const UID_MIGRACAO = "migracao";

export interface EntradaMigracaoRelacoes {
  organizacaoId: string;
  analises: PopiIntelligenceDoc[];
  catalogoExistente: EntidadeCatalogo[];
  relacoesExistentes: RelacaoCatalogo[];
  cruzadas: KgCrossRelationDoc[];
  validacoes: KgValidationDoc[];
  resolucoes: KgEntityResolutionDoc[];
  agoraIso: string;
}

export interface AjusteDeEntidade {
  tipo: EntidadeCatalogo["tipo"];
  id: string;
  campos: Record<string, unknown>;
}

export interface AjusteDeRelacao {
  id: string;
  campos: Record<string, unknown>;
}

export interface RelatorioMigracaoRelacoes {
  organizacaoId: string;
  analises: number;
  entidadesNovas: number;
  entidadesAjustadas: number;
  relacoesNovas: number;
  relacoesAtualizadas: number;
  relacoesJaIguais: number;
  relacoesDoFormatoAntigo: number;
  relacoesDoFormatoAntigoSemEntidade: number;
  validacoesDeRelacaoMigradas: number;
  validacoesDeRelacaoSemPar: number;
  resolucoes: {
    total: number;
    sinonimosSomados: number;
    possiveisDuplicatasMarcadas: number;
    rejeitadasSemEfeito: number;
    validadasAplicadas: number;
    ignoradasPorVisibilidade: number;
    semEntidadeNoCatalogo: number;
  };
}

export interface PlanoMigracaoRelacoes {
  organizacaoId: string;
  entidadesCriar: EntidadeCatalogo[];
  entidadesAjustar: AjusteDeEntidade[];
  relacoesCriar: RelacaoCatalogo[];
  relacoesAtualizar: AjusteDeRelacao[];
  relatorio: RelatorioMigracaoRelacoes;
}

function chaveEnt(e: { tipo: string; id: string }): string {
  return `${e.tipo}/${e.id}`;
}

function unicos(lista: string[], max: number): string[] {
  return Array.from(new Set(lista)).slice(0, max);
}

/**
 * Aplica a política das resoluções antigas sobre o catálogo (cópias de trabalho):
 * - aponta para uma só entidade: soma os nomes como sinônimos;
 * - aponta para várias: marca as outras como "possível duplicata" da principal (não funde);
 * - rejeitada: não faz nada (as entidades continuam separadas);
 * - validada: a principal pendente passa a validada (origem humano).
 * Risco, controle e dado de secretarias diferentes nunca são ligados entre si.
 */
function aplicarResolucoes(
  trabalho: Map<string, EntidadeCatalogo>,
  resolucoes: KgEntityResolutionDoc[],
  validacoes: KgValidationDoc[],
  agoraIso: string,
  tocadas: Set<string>,
  rel: RelatorioMigracaoRelacoes["resolucoes"]
): void {
  const porChave = new Map<string, EntidadeCatalogo[]>();
  for (const ent of trabalho.values()) {
    if (ent.tipo === "procedimento" || ent.status_registro !== "ativo") continue;
    const chave = chaveNoDoGrafo(ent.tipo, ent.nome_normalizado);
    porChave.set(chave, [...(porChave.get(chave) || []), ent]);
  }
  const decisaoPorResolucao = new Map<string, KgValidationDoc>();
  for (const v of validacoes) {
    if ((v.target_kind as string) === "entity_resolution") decisaoPorResolucao.set(v.target_id, v);
  }

  for (const r of [...resolucoes].sort((a, b) => a.id.localeCompare(b.id))) {
    rel.total++;
    const decisao = decisaoPorResolucao.get(r.id);
    if (decisao?.status === "rejected") {
      rel.rejeitadasSemEfeito++;
      continue;
    }

    const membros = new Map<string, EntidadeCatalogo>();
    for (const chave of [...(r.member_normalized_keys || []), r.canonical_key]) {
      for (const ent of porChave.get(chave) || []) membros.set(chaveEnt(ent), ent);
    }
    if (membros.size === 0) {
      rel.semEntidadeNoCatalogo++;
      continue;
    }

    const doTipo = (r.entity_type && [...membros.values()].filter((m) => m.tipo === r.entity_type)) || [];
    const lista = (doTipo.length > 0 ? doTipo : [...membros.values()]).sort(
      (a, b) => (b.popi_ids?.length || 0) - (a.popi_ids?.length || 0) || a.id.localeCompare(b.id)
    );
    const principal =
      lista.find((e) => chaveNoDoGrafo(e.tipo, e.nome_normalizado) === r.canonical_key) || lista[0];
    const outras = lista.filter((e) => chaveEnt(e) !== chaveEnt(principal));

    // Nomes que a IA tinha juntado viram sinônimos da principal.
    const nomes = unicos([r.canonical_name, ...(r.aliases || [])].map((n) => String(n || "").trim()).filter(Boolean), 20);
    for (const nome of nomes) {
      const conhecido =
        normalizePlainText(nome) === normalizePlainText(principal.nome) ||
        (principal.sinonimos || []).some((s) => normalizePlainText(s) === normalizePlainText(nome));
      const ehNomeDeOutraEntidade = outras.some((o) => normalizePlainText(o.nome) === normalizePlainText(nome));
      if (conhecido || ehNomeDeOutraEntidade || (principal.sinonimos || []).length >= MAX_SINONIMOS) continue;
      principal.sinonimos = [...(principal.sinonimos || []), nome];
      principal.sinonimos_normalizados = unicos(
        [...(principal.sinonimos_normalizados || []), normalizeEntityStem(nome, principal.tipo)],
        MAX_SINONIMOS
      );
      tocadas.add(chaveEnt(principal));
      rel.sinonimosSomados++;
    }

    for (const outra of outras) {
      if (outra.possivel_duplicata_de) continue;
      if (tipoCatalogoRestrito(outra.tipo)) {
        const compartilha = (outra.secretaria_ids || []).some((s) => (principal.secretaria_ids || []).includes(s));
        if (!compartilha) {
          rel.ignoradasPorVisibilidade++;
          continue;
        }
      }
      outra.possivel_duplicata_de = {
        id: principal.id,
        tipo: principal.tipo,
        nome: principal.nome,
        motivo: (r.justification || "Equivalência sugerida pela análise anterior.").slice(0, 400),
      };
      tocadas.add(chaveEnt(outra));
      rel.possiveisDuplicatasMarcadas++;
    }

    if (decisao?.status === "validated" && principal.validacao?.status === "pendente") {
      principal.validacao = {
        status: "validada",
        validado_por_uid: decisao.validated_by || null,
        validado_por_nome: decisao.validated_by_name || null,
        validado_em: decisao.validated_at || agoraIso,
        observacao: decisao.note || null,
        origem: "humano",
      };
      tocadas.add(chaveEnt(principal));
      rel.validadasAplicadas++;
    }
  }
}

function chavesDeValidacao(rel: RelacaoCatalogo, indice: ReturnType<typeof indexarCatalogo>, trocas: Map<string, string>): string[] {
  const de = chaveDoGrafoDaRef(indice, rel.de);
  const para = chaveDoGrafoDaRef(indice, rel.para);
  if (!de || !para) return [];
  const direto = `${de}__${rel.tipo_relacao}__${para}`;
  const antigo = `${trocas.get(de) || de}__${rel.tipo_relacao}__${trocas.get(para) || para}`;
  const edgeKeys = Array.from(new Set([direto, antigo]));
  return edgeKeys.flatMap((k) => [buildDeterministicFirestoreId("rel", k), k]);
}

/**
 * Monta, só em memória, tudo o que a migração gravaria para UMA organização.
 * Nunca altera nem apaga nada que já existe: só cria entidades e relações que faltam e
 * soma campos (sinônimos, aviso de possível duplicata, POPIs, evidências).
 */
export function planejarMigracaoRelacoes(entrada: EntradaMigracaoRelacoes): PlanoMigracaoRelacoes {
  const { organizacaoId, agoraIso } = entrada;
  const analises = entrada.analises.map((a) => ({ ...a, organizacao_id: organizacaoId }));

  const relatorio: RelatorioMigracaoRelacoes = {
    organizacaoId,
    analises: analises.length,
    entidadesNovas: 0,
    entidadesAjustadas: 0,
    relacoesNovas: 0,
    relacoesAtualizadas: 0,
    relacoesJaIguais: 0,
    relacoesDoFormatoAntigo: entrada.cruzadas.length,
    relacoesDoFormatoAntigoSemEntidade: 0,
    validacoesDeRelacaoMigradas: 0,
    validacoesDeRelacaoSemPar: 0,
    resolucoes: {
      total: 0,
      sinonimosSomados: 0,
      possiveisDuplicatasMarcadas: 0,
      rejeitadasSemEfeito: 0,
      validadasAplicadas: 0,
      ignoradasPorVisibilidade: 0,
      semEntidadeNoCatalogo: 0,
    },
  };

  // 1. Entidades que faltam (só cria; as que já existem ficam como estão).
  const derivado = planejarMigracaoCatalogo(analises, agoraIso).catalogoPorOrganizacao[organizacaoId] || [];
  const trabalho = new Map<string, EntidadeCatalogo>();
  const originais = new Map<string, EntidadeCatalogo>();
  for (const ent of entrada.catalogoExistente) {
    trabalho.set(chaveEnt(ent), structuredClone(ent));
    originais.set(chaveEnt(ent), ent);
  }
  const novas = new Set<string>();
  for (const ent of derivado) {
    if (trabalho.has(chaveEnt(ent))) continue;
    trabalho.set(chaveEnt(ent), ent);
    novas.add(chaveEnt(ent));
  }

  // 2. Resoluções antigas viram sinônimos, avisos de possível duplicata e validações.
  const tocadas = new Set<string>();
  aplicarResolucoes(trabalho, entrada.resolucoes, entrada.validacoes, agoraIso, tocadas, relatorio.resolucoes);

  const entidadesCriar = [...novas].map((k) => trabalho.get(k)!);
  const entidadesAjustar: AjusteDeEntidade[] = [];
  for (const chave of tocadas) {
    if (novas.has(chave)) continue;
    const antes = originais.get(chave);
    const depois = trabalho.get(chave);
    if (!antes || !depois) continue;
    const campos: Record<string, unknown> = {};
    for (const campo of ["sinonimos", "sinonimos_normalizados", "possivel_duplicata_de", "validacao"] as const) {
      if (JSON.stringify(antes[campo]) !== JSON.stringify(depois[campo])) campos[campo] = depois[campo];
    }
    if (Object.keys(campos).length === 0) continue;
    campos.atualizado_em = agoraIso;
    campos.atualizado_por = UID_MIGRACAO;
    entidadesAjustar.push({ tipo: depois.tipo, id: depois.id, campos });
  }
  entidadesAjustar.sort((a, b) => chaveEnt(a).localeCompare(chaveEnt(b)));
  relatorio.entidadesNovas = entidadesCriar.length;
  relatorio.entidadesAjustadas = entidadesAjustar.length;

  const catalogo: CatalogoPorTipo = agruparCatalogoPorTipo([...trabalho.values()]);
  const indice = indexarCatalogo(catalogo);

  // 3. Relações: das análises de cada POPI e do formato antigo entre procedimentos.
  const ctx = { organizacaoId, uid: UID_MIGRACAO, agoraIso };
  const juntas = new Map<string, RelacaoCatalogo>();
  const somar = (nova: RelacaoCatalogo) => {
    const atual = juntas.get(nova.id);
    if (!atual) {
      juntas.set(nova.id, nova);
      return;
    }
    const plano = fundirRelacao(atual, nova, agoraIso, UID_MIGRACAO);
    if (plano.acao === "atualizar") juntas.set(nova.id, { ...atual, ...plano.campos } as RelacaoCatalogo);
  };

  for (const intel of [...analises].sort((a, b) => a.popi_id.localeCompare(b.popi_id))) {
    for (const rel of relacoesDoPopi(intel, ctx)) somar(rel);
  }

  const procedimentos = new Map(analises.map((a) => [a.popi_id, { titulo: a.popi_title }]));
  const secretariaPorPopi = new Map(analises.map((a) => [a.popi_id, a.secretaria_id]));
  const base = {
    busca: montarBuscaPorChave(catalogo),
    indice,
    procedimentos,
    secretariaDoPopi: (id: string) => secretariaPorPopi.get(id),
  };
  for (const cruzada of [...entrada.cruzadas].sort((a, b) => a.id.localeCompare(b.id))) {
    const rel = relacaoDeCruzada(cruzada, base, { ...ctx, geradaPor: "migracao" });
    if (rel) somar(rel);
    else relatorio.relacoesDoFormatoAntigoSemEntidade++;
  }

  // 4. Validações humanas de relação (formato antigo) passam para o documento da relação.
  const validacoesPorId = new Map<string, KgValidationDoc>();
  for (const v of entrada.validacoes) {
    if (v.target_kind === "relation") validacoesPorId.set(v.target_id, v);
  }
  const trocas = new Map<string, string>();
  for (const r of entrada.resolucoes) {
    for (const membro of r.member_normalized_keys || []) trocas.set(membro, r.canonical_key);
  }
  const usadas = new Set<string>();
  const existentesPorId = new Map(entrada.relacoesExistentes.map((r) => [r.id, r]));
  const aplicarValidacao = (rel: RelacaoCatalogo): RelacaoCatalogo => {
    if (rel.validacao?.status !== "pendente") return rel;
    for (const id of chavesDeValidacao(rel, indice, trocas)) {
      const v = validacoesPorId.get(id);
      if (!v || (v.status !== "validated" && v.status !== "rejected")) continue;
      usadas.add(id);
      relatorio.validacoesDeRelacaoMigradas++;
      return {
        ...rel,
        ...(camposDeValidacaoDaRelacao(
          v.status === "validated" ? "validar" : "rejeitar",
          { uid: v.validated_by, nome: v.validated_by_name || "" },
          v.validated_at,
          v.note
        ) as Partial<RelacaoCatalogo>),
      } as RelacaoCatalogo;
    }
    return rel;
  };

  const relacoesCriar: RelacaoCatalogo[] = [];
  const relacoesAtualizar: AjusteDeRelacao[] = [];
  for (const rel of [...juntas.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const existente = existentesPorId.get(rel.id);
    if (!existente) {
      relacoesCriar.push(aplicarValidacao(rel));
      continue;
    }
    const plano = fundirRelacao(existente, rel, agoraIso, UID_MIGRACAO);
    const comValidacao = aplicarValidacao(existente);
    const campos: Record<string, unknown> = plano.acao === "atualizar" ? { ...plano.campos } : {};
    if (comValidacao !== existente) {
      campos.validacao = comValidacao.validacao;
      campos.atualizado_em = agoraIso;
      campos.atualizado_por = UID_MIGRACAO;
    }
    if (Object.keys(campos).length > 0) relacoesAtualizar.push({ id: rel.id, campos });
    else relatorio.relacoesJaIguais++;
  }
  relatorio.relacoesNovas = relacoesCriar.length;
  relatorio.relacoesAtualizadas = relacoesAtualizar.length;
  relatorio.validacoesDeRelacaoSemPar = [...validacoesPorId.keys()].filter((id) => !usadas.has(id)).length;

  return { organizacaoId, entidadesCriar, entidadesAjustar, relacoesCriar, relacoesAtualizar, relatorio };
}
