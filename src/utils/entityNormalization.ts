import {
  KNOWLEDGE_ENTITY_TYPES,
  KNOWLEDGE_RELATION_TYPES,
  type ConfidenceLevel,
  type KnowledgeEntityType,
  type KnowledgeRelationType,
} from "../types/intelligence.js";

const ENTITY_TYPE_SET = new Set<string>(KNOWLEDGE_ENTITY_TYPES);
const RELATION_TYPE_SET = new Set<string>(KNOWLEDGE_RELATION_TYPES);

/** Remove acentos, normaliza pontuação e converte para minúsculas. */
export function normalizePlainText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\w\s/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Hash determinístico FNV-1a 32-bit em base36 para IDs seguros no Firestore (`isValidId`). */
export function shortDeterministicHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(36);
  const part2 = (h2 >>> 0).toString(36);
  return `${part1}${part2}`;
}

/** Slug seguro contendo apenas `[a-z0-9_-]`, compatível com `isValidId` nas Firestore Rules. */
export function toFirestoreSafeSlug(raw: string, maxLen = 64): string {
  const cleaned = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!cleaned) {
    return `item-${shortDeterministicHash(raw || "empty")}`;
  }
  if (cleaned.length <= maxLen) return cleaned;
  const suffix = shortDeterministicHash(cleaned).slice(0, 8);
  return `${cleaned.slice(0, maxLen - 9).replace(/-+$/g, "")}-${suffix}`;
}

/** Constrói um ID determinístico <= 120 chars estritamente compatível com `^[a-zA-Z0-9_\-]+$`. */
export function buildDeterministicFirestoreId(prefix: string, signature: string): string {
  const safePrefix = toFirestoreSafeSlug(prefix, 24);
  const readable = toFirestoreSafeSlug(signature, 56);
  const hash = shortDeterministicHash(`${prefix}::${signature}`);
  return `${safePrefix}_${readable}_${hash}`.slice(0, 120);
}

const SETOR_PREFIX_REGEX =
  /^(?:secretaria\s+municipal\s+d[eao]s?\s+|secretaria\s+d[eao]s?\s+|departamento\s+d[eao]s?\s+|depto\.?\s+d[eao]s?\s+|dpto\.?\s+d[eao]s?\s+|setor\s+d[eao]s?\s+|divisao\s+d[eao]s?\s+|coordenadoria\s+d[eao]s?\s+|coord\.?\s+d[eao]s?\s+|diretoria\s+d[eao]s?\s+|unidade\s+d[eao]s?\s+|nucleo\s+d[eao]s?\s+|secao\s+d[eao]s?\s+|area\s+d[eao]s?\s+|gerencia\s+d[eao]s?\s+)/i;

const SETOR_STANDALONE_PREFIX_REGEX =
  /^(?:departamento|depto|dpto|setor|divisao|coordenadoria|diretoria|unidade|nucleo|secao|area|gerencia)\s+/i;

const SISTEMA_PREFIX_REGEX =
  /^(?:sistema\s+informatizado\s+|sistema\s+eletronico\s+de\s+informacoes\s*-?\s*|sistema\s+|plataforma\s+|portal\s+|modulo\s+|software\s+|aplicativo\s+|ferramenta\s+|app\s+)/i;

const CARGO_PREFIX_REGEX = /^(?:cargo\s+d[eao]\s+|funcao\s+d[eao]\s+|servidor\s+)/i;

const ADJECTIVE_GENDER_MAP: Record<string, string> = {
  financeira: "financeiro",
  financeiras: "financeiro",
  financeiros: "financeiro",
  administrativa: "administrativo",
  administrativas: "administrativo",
  administrativos: "administrativo",
  juridica: "juridico",
  juridicas: "juridico",
  juridicos: "juridico",
  orcamentaria: "orcamentario",
  orcamentarias: "orcamentario",
  orcamentarios: "orcamentario",
  tributaria: "tributario",
  tributarias: "tributario",
  tributarios: "tributario",
  operacionais: "operacional",
  contabeis: "contabil",
  financas: "financeiro",
};

/**
 * Normaliza semanticamente o radical de uma entidade por categoria, permitindo que
 * termos equivalentes óbvios ("Departamento Financeiro", "Setor Financeiro", "Financeiro",
 * ou "Sistema CROSS" e "CROSS", ou "E-SAMS" e "ESAMS") produzam a mesma chave base.
 */
export function normalizeEntityStem(name: string, entityType: KnowledgeEntityType): string {
  const raw = String(name || "").trim();
  if (!raw) return "desconhecido";

  let text = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  if (entityType === "sistema") {
    // Ex.: "E-SAMS" == "ESAMS", "e-SIC" == "esic"
    text = text.replace(/\be-([a-z0-9]{2,})/g, "e$1");
    const stripped = text.replace(SISTEMA_PREFIX_REGEX, "").trim();
    if (stripped.length >= 2) {
      text = stripped;
    }
    // Se terminar com sigla entre parênteses como "sistema ... (sei)", mas tiver nome longo,
    // preserva o identificador limpo sem pontuação redundante.
    const parenMatch = raw.match(/\(([A-Z0-9-]{3,12})\)\s*$/);
    if (parenMatch) {
      const acr = parenMatch[1]
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\be-([a-z0-9]{2,})/g, "e$1");
      if (acr.length >= 3 && text.length > 22) {
        text = acr;
      }
    }
  } else if (entityType === "setor") {
    let stripped = text.replace(SETOR_PREFIX_REGEX, "").trim();
    stripped = stripped.replace(SETOR_STANDALONE_PREFIX_REGEX, "").trim();
    if (stripped.length >= 3) {
      text = stripped;
    }
    const tokens = text
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t && !["de", "da", "do", "das", "dos", "e"].includes(t))
      .map((t) => ADJECTIVE_GENDER_MAP[t] || t);
    if (tokens.length > 0) {
      text = tokens.join(" ");
    }
  } else if (entityType === "legislacao") {
    // Ex.: "Lei Municipal nº 1.234/2020" == "Lei 1234/2020"
    text = text
      .replace(/\b(?:nº|no|num\.?|numero)\s*/g, " ")
      .replace(/(\d)\.(\d{3})/g, "$1$2")
      .replace(/\bmunicipal\b/g, " ")
      .replace(/\s*\/\s*/g, "-");
  } else if (entityType === "cargo") {
    const stripped = text.replace(CARGO_PREFIX_REGEX, "").trim();
    if (stripped.length >= 3) {
      text = stripped;
    }
  }

  return toFirestoreSafeSlug(text, 72);
}

/** Constrói a chave normalizada canônica de uma entidade (`ent_<tipo>_<slug>`). */
export function buildNormalizedEntityKey(
  entityType: KnowledgeEntityType,
  name: string,
  popiIdForProcedure?: string
): string {
  if (entityType === "procedimento" && popiIdForProcedure) {
    return `ent_procedimento_${toFirestoreSafeSlug(popiIdForProcedure, 80)}`;
  }
  const stem = normalizeEntityStem(name, entityType);
  return `ent_${entityType}_${stem}`.slice(0, 120);
}

export function coerceEntityType(raw: unknown): KnowledgeEntityType {
  if (typeof raw === "string") {
    const normalized = normalizePlainText(raw).replace(/[\s/-]+/g, "_");
    if (ENTITY_TYPE_SET.has(normalized)) {
      return normalized as KnowledgeEntityType;
    }
    if (normalized.includes("setor") || normalized.includes("depart") || normalized.includes("secretaria")) {
      return "setor";
    }
    if (normalized.includes("cargo") || normalized.includes("funcao")) return "cargo";
    if (normalized.includes("responsab")) return "responsabilidade";
    if (normalized.includes("sistem") || normalized.includes("ferrament") || normalized.includes("planilh")) {
      return "sistema";
    }
    if (normalized.includes("legisla") || normalized.includes("norma") || normalized.includes("lei") || normalized.includes("decreto")) {
      return "legislacao";
    }
    if (normalized.includes("doc") || normalized.includes("comprovant") || normalized.includes("relatori")) {
      return "documento";
    }
    if (normalized.includes("dado") || normalized.includes("informac")) return "dado";
    if (normalized.includes("risco") || normalized.includes("gargalo")) return "risco";
    if (normalized.includes("control")) return "controle";
    if (normalized.includes("indicador") || normalized.includes("meta")) return "indicador";
    if (normalized.includes("entrada") || normalized.includes("saida") || normalized.includes("insumo")) {
      return "entrada_saida";
    }
    if (normalized.includes("atividad") || normalized.includes("etapa")) return "atividade";
    if (normalized.includes("procediment") || normalized.includes("popi")) return "procedimento";
    if (normalized.includes("processo")) return "processo";
  }
  return "processo";
}

export function coerceRelationType(raw: unknown): KnowledgeRelationType {
  if (typeof raw === "string") {
    const upper = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (RELATION_TYPE_SET.has(upper)) {
      return upper as KnowledgeRelationType;
    }
    if (upper.includes("DEPEND")) return "DEPENDE_DE";
    if (upper.includes("ANTECED") || upper.includes("PRECED")) return "ANTECEDE";
    if (upper.includes("EXECUT")) return "EXECUTA";
    if (upper.includes("RESPONSAV")) return "RESPONSAVEL_POR";
    if (upper.includes("UTILIZ") || upper.includes("USA")) return "UTILIZA";
    if (upper.includes("GERA") || upper.includes("PRODUZ") || upper.includes("EMITE")) return "GERA";
    if (upper.includes("RECEB") || upper.includes("CONSOM")) return "RECEBE";
    if (upper.includes("REGULAMENT") || upper.includes("NORMATIZ") || upper.includes("ORIENT")) return "REGULAMENTA";
    if (upper.includes("FISCALIZ")) return "FISCALIZA";
    if (upper.includes("CONTROL") || upper.includes("VERIFIC")) return "CONTROLA";
    if (upper.includes("COMPARTILH")) return "COMPARTILHA_DADOS_COM";
    if (upper.includes("IMPACT")) return "IMPACTA";
    if (upper.includes("MITIG")) return "MITIGA_RISCO";
    if (upper.includes("RISCO")) return "POSSUI_RISCO";
    if (upper.includes("REDUNDAN") || upper.includes("DUPLIC")) return "POSSIVEL_REDUNDANCIA";
    if (upper.includes("CONTRADIC") || upper.includes("CONFLIT")) return "POSSIVEL_CONTRADICAO";
  }
  return "RELACIONADO_A";
}

export function clampConfidence(value: unknown, fallback = 0.75): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num > 1 && num <= 100) return Math.round((num / 100) * 100) / 100;
  return Math.max(0.05, Math.min(1, Math.round(num * 100) / 100));
}

export function confidenceToLevel(confidence: number): ConfidenceLevel {
  if (confidence >= 0.78) return "alto";
  if (confidence >= 0.5) return "medio";
  return "baixo";
}

/**
 * Monta `secretaria_ids` únicos ordenados e `scope_key` canônico determinístico
 * para filtragem segura em Firestore (`where('scope_key', 'in', allowedKeys)` + `hasAll`).
 */
export function buildScopeKey(secretariaIds: string[]): {
  secretariaIds: string[];
  scopeKey: string;
} {
  const uniqueSorted = Array.from(
    new Set(secretariaIds.map((s) => String(s || "").trim()).filter(Boolean))
  ).sort();

  if (uniqueSorted.length === 0) {
    return { secretariaIds: [], scopeKey: "none" };
  }
  return {
    secretariaIds: uniqueSorted,
    scopeKey: uniqueSorted.join("__"),
  };
}

/**
 * Gera todas as `scope_key`s acessíveis para um usuário comum com base em `secretaria_ids`.
 * Cada chave gerada contém EXCLUSIVAMENTE secretarias presentes em `userSecretariaIds`,
 * garantindo 100% de compatibilidade com `userSecretariaIds().hasAll(resource.data.secretaria_ids)`.
 */
export function buildAllowedScopeKeys(userSecretariaIds: string[]): string[] {
  const sorted = Array.from(
    new Set(userSecretariaIds.map((s) => String(s || "").trim()).filter(Boolean))
  ).sort();

  const keys: string[] = [];
  for (const s of sorted) {
    keys.push(s);
  }
  // Pares ordenados para relações transversais entre duas secretarias às quais o usuário tem acesso
  if (sorted.length <= 20) {
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        keys.push(`${sorted[i]}__${sorted[j]}`);
      }
    }
  }
  // Triplas para usuários com até 6 secretarias (máx. 20 combinações extras)
  if (sorted.length >= 3 && sorted.length <= 6) {
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        for (let k = j + 1; k < sorted.length; k++) {
          keys.push(`${sorted[i]}__${sorted[j]}__${sorted[k]}`);
        }
      }
    }
  }
  return keys;
}
