/**
 * Versões do cache por organização (`organizacoes/{org}/_meta/versoes`).
 * Uma leitura deste documento decide se o IndexedDB ainda vale.
 */

export const CAMPOS_VERSAO = [
  "catalogo_versao",
  "relacoes_versao",
  "intelligence_versao",
  "secretarias_versao",
  "popis_versao",
  "prompts_versao",
] as const;

export type CampoVersao = (typeof CAMPOS_VERSAO)[number];

export interface VersoesOrganizacao {
  catalogo_versao: number;
  relacoes_versao: number;
  intelligence_versao: number;
  secretarias_versao: number;
  popis_versao: number;
  prompts_versao: number;
  atualizado_em?: string;
}

export type LeituraVersoes =
  | { status: "ok"; versoes: VersoesOrganizacao }
  | { status: "ausente" }
  | { status: "negado" }
  | { status: "erro" };

export function versoesZeradas(): VersoesOrganizacao {
  return {
    catalogo_versao: 0,
    relacoes_versao: 0,
    intelligence_versao: 0,
    secretarias_versao: 0,
    popis_versao: 0,
    prompts_versao: 0,
  };
}

export function normalizarVersoes(data: Record<string, unknown> | null | undefined): VersoesOrganizacao {
  const base = versoesZeradas();
  if (!data) return base;
  for (const campo of CAMPOS_VERSAO) {
    const valor = data[campo];
    base[campo] = typeof valor === "number" && Number.isFinite(valor) ? valor : 0;
  }
  if (typeof data.atualizado_em === "string") base.atualizado_em = data.atualizado_em;
  return base;
}

/** Escopo de permissão: admin vê o catálogo inteiro; membro só o recorte das secretarias. */
export function escopoDeCache(opts: {
  admin: boolean;
  secretariaIds?: string[] | null;
}): string {
  if (opts.admin) return "admin";
  const ids = [...new Set(opts.secretariaIds || [])].filter(Boolean).sort();
  return ids.length === 0 ? "membro:nenhuma" : `membro:${ids.join(",")}`;
}

export function chaveCache(opts: {
  uid: string;
  orgId: string;
  escopo: string;
  tipo: string;
}): string {
  return `${opts.uid}|${opts.orgId}|${opts.escopo}|${opts.tipo}`;
}

export function versaoBate(cacheVersao: number | undefined, atual: number | undefined): boolean {
  return typeof cacheVersao === "number" && typeof atual === "number" && cacheVersao === atual && atual >= 0;
}

/** Conjunto ordenado e estável de ids, para a chave do cache não depender da ordem de entrada. */
export function chaveConjuntoIds(ids: readonly string[] | null | undefined): string {
  return [...new Set((ids || []).filter(Boolean))].sort().join(",");
}

/**
 * Snapshot só substitui o documento cabeça se ainda não existir ou se a versão
 * gravada for maior ou igual à que já está lá. Versão mais nova não é sobrescrita.
 */
export function snapshotPodeSobrescrever(
  versaoNova: number,
  versaoAtual: number | null | undefined
): boolean {
  if (!Number.isFinite(versaoNova) || versaoNova < 0) return false;
  if (versaoAtual == null || !Number.isFinite(versaoAtual)) return true;
  return versaoNova >= versaoAtual;
}

/**
 * Pontos de escrita que precisam subir a versão. O teste de regressão confere
 * que cada arquivo de gravação chama o bump correspondente.
 */
export const PONTOS_DE_ESCRITA: ReadonlyArray<{
  arquivo: string;
  simbolo: string;
  campos: CampoVersao[];
}> = [
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "atualizarValidacaoDeEntidades", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "salvarDefinicaoDaEntidade", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "reclassificarEntidade", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "renomearEntidade", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "desfazerRenomeacaoDaEntidade", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseFusaoCore.ts", simbolo: "fundirEntidadesNoBanco", campos: ["catalogo_versao", "relacoes_versao"] },
  { arquivo: "src/firebaseFusaoCore.ts", simbolo: "desfazerFusaoNoBanco", campos: ["catalogo_versao", "relacoes_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "sincronizarCatalogoDoPopi", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseCatalogo.ts", simbolo: "descartarPossivelDuplicata", campos: ["catalogo_versao"] },
  { arquivo: "src/firebaseRelacoes.ts", simbolo: "sincronizarRelacoesDoPopi", campos: ["relacoes_versao"] },
  { arquivo: "src/firebaseRelacoes.ts", simbolo: "sincronizarRelacoesCruzadas", campos: ["relacoes_versao"] },
  { arquivo: "src/firebaseRelacoes.ts", simbolo: "validarRelacaoDoGrafo", campos: ["relacoes_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "savePopiIntelligenceToFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "saveTransversalKnowledgeToFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "saveValidationToFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "deleteValidationFromFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "saveKgRunToFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "deletePopiIntelligenceFromFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseIntelligenceSync.ts", simbolo: "deleteDiagnosticsFromFirestore", campos: ["intelligence_versao"] },
  { arquivo: "src/firebaseSync.ts", simbolo: "saveSecretariaToFirestore", campos: ["secretarias_versao"] },
  { arquivo: "src/firebaseSync.ts", simbolo: "savePOPIToFirestore", campos: ["popis_versao", "intelligence_versao"] },
  { arquivo: "src/firebaseSync.ts", simbolo: "movePopiToOrganizacao", campos: ["popis_versao", "intelligence_versao"] },
  { arquivo: "src/firebaseSync.ts", simbolo: "deletePOPIFromFirestore", campos: ["popis_versao", "intelligence_versao"] },
];
