/**
 * Orquestra memória curta + IndexedDB validado por versão + snapshot gzip + leitura normal.
 */
import type { CatalogoPorTipo } from "../types/catalogo";
import type { RelacaoCatalogo } from "../types/relacao";
import type { MembroOrganizacao, POPI, Secretaria, UserProfile } from "../types";
import { isGlobalAdmin, isOrgAdmin } from "../permissions";
import {
  gravarSnapshotGzip,
  lerSnapshotGzip,
  lerVersoesOrganizacao,
  type TipoSnapshot,
} from "../firebaseMeta";
import { chaveCache, escopoDeCache, versaoBate, versoesZeradas, type CampoVersao, type LeituraVersoes, type VersoesOrganizacao } from "./orgMetaVersoes";
import { idbGet, idbSet, type RegistroCache } from "./idbCache";
import { dedupeAsync } from "./cache";
import { versaoNaoConfiavel } from "./versoesCacheEstado";

export interface AcessoCache {
  uid: string;
  perfil: UserProfile | null;
  membro: MembroOrganizacao | null;
}

export function acessoEhAdmin(acesso: AcessoCache): boolean {
  return isGlobalAdmin(acesso.perfil) || isOrgAdmin(acesso.membro);
}

export function escopoDoAcesso(acesso: AcessoCache): string {
  return escopoDeCache({
    admin: acessoEhAdmin(acesso),
    secretariaIds: acesso.membro?.secretaria_ids,
  });
}

interface ResultadoVersao {
  usavel: boolean;
  versoes: VersoesOrganizacao | null;
}

export interface DependenciasLeituraCache {
  lerVersoes: (orgId: string) => Promise<LeituraVersoes>;
  lerIdb: <T>(chave: string) => Promise<RegistroCache<T> | null>;
  gravarIdb: (registro: RegistroCache) => Promise<void>;
  lerSnapshot: <T>(orgId: string, tipo: TipoSnapshot, versaoEsperada: number) => Promise<T | null>;
  gravarSnapshot: (orgId: string, tipo: TipoSnapshot, versao: number, dados: unknown) => Promise<void>;
  versaoNaoConfiavel: (orgId: string, campo: CampoVersao) => boolean;
}

const dependenciasPadrao: DependenciasLeituraCache = {
  lerVersoes: lerVersoesOrganizacao,
  lerIdb: idbGet,
  gravarIdb: (registro) => idbSet(registro),
  lerSnapshot: lerSnapshotGzip,
  gravarSnapshot: async (orgId, tipo, versao, dados) => {
    await gravarSnapshotGzip(orgId, tipo, versao, dados);
  },
  versaoNaoConfiavel,
};

async function versoesParaCache(
  orgId: string,
  deps: DependenciasLeituraCache
): Promise<ResultadoVersao> {
  const leitura = await deps.lerVersoes(orgId);
  if (leitura.status === "ok") return { usavel: true, versoes: leitura.versoes };
  // Documento ausente com leitura permitida: versão base 0. permission-denied e erro desligam o cache.
  if (leitura.status === "ausente") return { usavel: true, versoes: versoesZeradas() };
  return { usavel: false, versoes: null };
}

async function lerIdbSeVersaoBate<T>(
  opts: {
    uid: string;
    orgId: string;
    escopo: string;
    tipo: string;
    versao: number;
  },
  deps: DependenciasLeituraCache
): Promise<T | null> {
  const registro = await deps.lerIdb<T>(chaveCache(opts));
  if (!registro) return null;
  if (registro.uid !== opts.uid || registro.orgId !== opts.orgId || registro.escopo !== opts.escopo) return null;
  if (!versaoBate(registro.versao, opts.versao)) return null;
  return registro.dados;
}

async function gravarIdb<T>(
  opts: {
    uid: string;
    orgId: string;
    escopo: string;
    tipo: string;
    versao: number;
    dados: T;
  },
  deps: DependenciasLeituraCache
): Promise<void> {
  await deps.gravarIdb({
    chave: chaveCache(opts),
    uid: opts.uid,
    orgId: opts.orgId,
    escopo: opts.escopo,
    tipo: opts.tipo,
    versao: opts.versao,
    dados: opts.dados,
    salvoEm: Date.now(),
  });
}

const snapshotsEmVoo = new Set<string>();

export function agendarSnapshotAdmin(opts: {
  orgId: string;
  tipo: TipoSnapshot;
  versao: number;
  acesso: AcessoCache;
  dados: unknown;
  gravarSnapshot?: DependenciasLeituraCache["gravarSnapshot"];
}): void {
  if (!acessoEhAdmin(opts.acesso) || opts.versao < 0) return;
  const chave = `${opts.orgId}:${opts.tipo}:${opts.versao}`;
  if (snapshotsEmVoo.has(chave)) return;
  snapshotsEmVoo.add(chave);
  const gravar = opts.gravarSnapshot ?? dependenciasPadrao.gravarSnapshot;
  void (async () => {
    try {
      await gravar(opts.orgId, opts.tipo, opts.versao, opts.dados);
    } catch (err) {
      console.warn("Cache: snapshot em segundo plano falhou.", err);
    } finally {
      snapshotsEmVoo.delete(chave);
    }
  })();
}

export async function lerColecaoComCache<T>(opts: {
  orgId: string;
  acesso: AcessoCache;
  tipo: string;
  campoVersao: CampoVersao;
  snapshot?: TipoSnapshot;
  /** Snapshot completo só para admin. Usuário restrito nunca lê o snapshot da org. */
  snapshotSomenteAdmin?: boolean;
  carregarFirestore: () => Promise<T>;
  cacheavel?: (dados: T) => boolean;
}, deps: DependenciasLeituraCache = dependenciasPadrao): Promise<{ dados: T; origem: "idb" | "snapshot" | "firestore" | "firestore-sem-versao"; leiturasColecao: boolean }> {
  const { orgId, acesso, tipo, campoVersao } = opts;
  if (!orgId || !acesso.uid) {
    const dados = await opts.carregarFirestore();
    return { dados, origem: "firestore-sem-versao", leiturasColecao: true };
  }

  return dedupeAsync(`cache:${acesso.uid}:${orgId}:${escopoDoAcesso(acesso)}:${tipo}`, async () => {
    const incerto = deps.versaoNaoConfiavel(orgId, campoVersao);
    const { usavel, versoes } = await versoesParaCache(orgId, deps);
    const cacheConfiavel = usavel && !!versoes && !incerto;
    const escopo = escopoDoAcesso(acesso);
    const admin = acessoEhAdmin(acesso);

    if (cacheConfiavel && versoes) {
      const versao = versoes[campoVersao];
      const cached = await lerIdbSeVersaoBate<T>({
        uid: acesso.uid,
        orgId,
        escopo,
        tipo,
        versao,
      }, deps);
      if (cached !== null) {
        return { dados: cached, origem: "idb" as const, leiturasColecao: false };
      }

      const podeSnapshot =
        !!opts.snapshot &&
        versao >= 0 &&
        (!opts.snapshotSomenteAdmin || admin);
      if (podeSnapshot && opts.snapshot) {
        const snap = await deps.lerSnapshot<T>(orgId, opts.snapshot, versao);
        if (snap !== null) {
          await gravarIdb({ uid: acesso.uid, orgId, escopo, tipo, versao, dados: snap }, deps);
          return { dados: snap, origem: "snapshot" as const, leiturasColecao: false };
        }
      }
    }

    const dados = await opts.carregarFirestore();
    const podeGuardar = opts.cacheavel ? opts.cacheavel(dados) : true;
    if (cacheConfiavel && versoes && podeGuardar) {
      const versao = versoes[campoVersao] ?? 0;
      await gravarIdb({ uid: acesso.uid, orgId, escopo, tipo, versao, dados }, deps);
      if (opts.snapshot && admin) {
        agendarSnapshotAdmin({
          orgId,
          tipo: opts.snapshot,
          versao,
          acesso,
          dados,
          gravarSnapshot: deps.gravarSnapshot,
        });
      }
    }
    return {
      dados,
      origem: cacheConfiavel ? ("firestore" as const) : ("firestore-sem-versao" as const),
      leiturasColecao: true,
    };
  });
}

export type { CatalogoPorTipo, RelacaoCatalogo, POPI, Secretaria };
