/**
 * Quando o bump de versão não entra no mesmo commit da gravação, a versão
 * remota pode ficar antiga. Enquanto o campo estiver marcado, o cache local
 * daquela versão não vale.
 */
import { CAMPOS_VERSAO, type CampoVersao } from "./orgMetaVersoes";

const memoria = new Map<string, Set<CampoVersao>>();

function chave(orgId: string): string {
  return `popi_versoes_incertas:${orgId}`;
}

function lerDisco(orgId: string): Set<CampoVersao> {
  const atual = memoria.get(orgId);
  if (atual) return atual;
  const conjunto = new Set<CampoVersao>();
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(chave(orgId));
    if (raw) {
      const lista = JSON.parse(raw) as unknown;
      if (Array.isArray(lista)) {
        for (const item of lista) {
          if ((CAMPOS_VERSAO as readonly string[]).includes(String(item))) {
            conjunto.add(item as CampoVersao);
          }
        }
      }
    }
  } catch {
    // storage indisponível
  }
  memoria.set(orgId, conjunto);
  return conjunto;
}

function gravarDisco(orgId: string, conjunto: Set<CampoVersao>): void {
  memoria.set(orgId, conjunto);
  try {
    if (typeof localStorage === "undefined") return;
    if (conjunto.size === 0) localStorage.removeItem(chave(orgId));
    else localStorage.setItem(chave(orgId), JSON.stringify([...conjunto]));
  } catch {
    // storage indisponível
  }
}

export function marcarVersoesNaoConfiaveis(orgId: string | null | undefined, campos: CampoVersao[]): void {
  if (!orgId || campos.length === 0) return;
  const conjunto = lerDisco(orgId);
  for (const campo of campos) conjunto.add(campo);
  gravarDisco(orgId, conjunto);
}

export function limparVersoesNaoConfiaveis(orgId: string | null | undefined, campos: CampoVersao[]): void {
  if (!orgId || campos.length === 0) return;
  const conjunto = lerDisco(orgId);
  for (const campo of campos) conjunto.delete(campo);
  gravarDisco(orgId, conjunto);
}

export function versaoNaoConfiavel(orgId: string, campo: CampoVersao): boolean {
  if (!orgId) return false;
  return lerDisco(orgId).has(campo);
}

/** Só para testes. */
export function limparEstadoVersoesParaTeste(): void {
  memoria.clear();
}
