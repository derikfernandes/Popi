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
import { chaveCache, escopoDeCache, versaoBate, type CampoVersao, type VersoesOrganizacao } from "./orgMetaVersoes";
import { idbGet, idbSet } from "./idbCache";
import { dedupeAsync } from "./cache";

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

async function versoesParaCache(orgId: string): Promise<ResultadoVersao> {
  const leitura = await lerVersoesOrganizacao(orgId);
  if (leitura.status !== "ok") return { usavel: false, versoes: null };
  return { usavel: true, versoes: leitura.versoes };
}

async function lerIdbSeVersaoBate<T>(opts: {
  uid: string;
  orgId: string;
  escopo: string;
  tipo: string;
  versao: number;
}): Promise<T | null> {
  const registro = await idbGet<T>(chaveCache(opts));
  if (!registro) return null;
  if (registro.uid !== opts.uid || registro.orgId !== opts.orgId || registro.escopo !== opts.escopo) return null;
  if (!versaoBate(registro.versao, opts.versao)) return null;
  return registro.dados;
}

async function gravarIdb<T>(opts: {
  uid: string;
  orgId: string;
  escopo: string;
  tipo: string;
  versao: number;
  dados: T;
}): Promise<void> {
  await idbSet({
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
  carregar: () => Promise<unknown>;
}): void {
  if (!acessoEhAdmin(opts.acesso) || opts.versao <= 0) return;
  const chave = `${opts.orgId}:${opts.tipo}:${opts.versao}`;
  if (snapshotsEmVoo.has(chave)) return;
  snapshotsEmVoo.add(chave);
  void (async () => {
    try {
      const dados = await opts.carregar();
      await gravarSnapshotGzip(opts.orgId, opts.tipo, opts.versao, dados);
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
  /** Recarrega o conjunto completo (admin) para popular o snapshot. */
  carregarCompletoAdmin?: () => Promise<unknown>;
  cacheavel?: (dados: T) => boolean;
}): Promise<{ dados: T; origem: "idb" | "snapshot" | "firestore" | "firestore-sem-versao"; leiturasColecao: boolean }> {
  const { orgId, acesso, tipo, campoVersao } = opts;
  if (!orgId || !acesso.uid) {
    const dados = await opts.carregarFirestore();
    return { dados, origem: "firestore-sem-versao", leiturasColecao: true };
  }

  return dedupeAsync(`cache:${acesso.uid}:${orgId}:${escopoDoAcesso(acesso)}:${tipo}`, async () => {
    const { usavel, versoes } = await versoesParaCache(orgId);
    const escopo = escopoDoAcesso(acesso);
    const admin = acessoEhAdmin(acesso);

    if (usavel && versoes) {
      const versao = versoes[campoVersao];
      const cached = await lerIdbSeVersaoBate<T>({
        uid: acesso.uid,
        orgId,
        escopo,
        tipo,
        versao,
      });
      if (cached !== null) {
        return { dados: cached, origem: "idb" as const, leiturasColecao: false };
      }

      const podeSnapshot =
        !!opts.snapshot &&
        versao > 0 &&
        (!opts.snapshotSomenteAdmin || admin);
      if (podeSnapshot && opts.snapshot) {
        const snap = await lerSnapshotGzip<T>(orgId, opts.snapshot, versao);
        if (snap !== null) {
          await gravarIdb({ uid: acesso.uid, orgId, escopo, tipo, versao, dados: snap });
          return { dados: snap, origem: "snapshot" as const, leiturasColecao: false };
        }
      }
    }

    const dados = await opts.carregarFirestore();
    const podeGuardar = opts.cacheavel ? opts.cacheavel(dados) : true;
    if (usavel && versoes && podeGuardar) {
      const versao = versoes[campoVersao] || 0;
      if (versao > 0) {
        await gravarIdb({ uid: acesso.uid, orgId, escopo, tipo, versao, dados });
      }
      if (opts.snapshot && admin && opts.carregarCompletoAdmin) {
        agendarSnapshotAdmin({
          orgId,
          tipo: opts.snapshot,
          versao: versoes[campoVersao] || 0,
          acesso,
          carregar: opts.carregarCompletoAdmin,
        });
      }
    }
    return {
      dados,
      origem: usavel ? ("firestore" as const) : ("firestore-sem-versao" as const),
      leiturasColecao: true,
    };
  });
}

export type { CatalogoPorTipo, RelacaoCatalogo, POPI, Secretaria };
