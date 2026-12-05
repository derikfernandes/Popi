/**
 * Detectores determinísticos. Nenhum altera dados: só apontam, com evidência,
 * confiança, recomendação e impacto. Desnormalização intencional não é erro.
 */
import { issueKey } from "./paths.js";
import type {
  CatalogCollection,
  CatalogField,
  CatalogIssue,
  CatalogRelationship,
  CodeModel,
  CollectionLineage,
  Evidence,
  IssueSeverity,
  ManualMetadata,
  ProjectConfig,
} from "./types.js";

export interface DiagnosticsInput {
  collections: CatalogCollection[];
  fields: CatalogField[];
  relationships: CatalogRelationship[];
  lineage: Record<string, CollectionLineage>;
  code: CodeModel;
  config: ProjectConfig;
  manualOf: (key: string) => ManualMetadata;
}

export const DETECTORS: Record<string, { label: string; severity: IssueSeverity }> = {
  code_without_rules: { label: "Coleção usada no código sem regra de segurança", severity: "high" },
  rules_without_code: { label: "Regra para coleção que o código não usa", severity: "low" },
  db_without_code: { label: "Coleção no banco sem uso no código", severity: "medium" },
  code_without_db: { label: "Coleção do código sem documentos no banco", severity: "info" },
  type_inconsistent: { label: "Tipos diferentes entre documentos", severity: "medium" },
  ts_db_type_mismatch: { label: "Tipo TypeScript diverge do banco", severity: "medium" },
  field_unused_in_code: { label: "Campo no banco sem uso no código", severity: "low" },
  field_missing_in_db: { label: "Campo do código sem ocorrência no banco", severity: "low" },
  rules_required_not_in_type: { label: "Regra exige campo que a interface não declara", severity: "medium" },
  blueprint_divergence: { label: "Blueprint e interface TypeScript divergem", severity: "low" },
  naming_inconsistent: { label: "Nomenclatura inconsistente", severity: "low" },
  orphan_reference: { label: "Referência potencialmente órfã", severity: "medium" },
  tenant_isolation: { label: "Possível falha de isolamento entre organizações", severity: "high" },
  sensitive_exposure: { label: "Dado sensível com leitura ampla", severity: "high" },
  circular_dependency: { label: "Dependência circular entre coleções", severity: "medium" },
  semantic_duplicate: { label: "Possível duplicidade semântica", severity: "low" },
  dynamic_path: { label: "Caminho Firestore não resolvido estaticamente", severity: "info" },
  undocumented: { label: "Campos sem documentação", severity: "info" },
};

const COMPATIBLE: Array<[RegExp, string[]]> = [
  [/^(string|"[^"]*"|'[^']*')(\s*\|\s*("[^"]*"|'[^']*'|string))*$/, ["string"]],
  [/^number$/, ["integer", "number"]],
  [/^boolean$|^true$|^false$/, ["boolean"]],
  [/\[\]$|^Array<|^readonly /, ["array"]],
  [/^Record<|^\{/, ["map"]],
  [/Timestamp|Date/, ["timestamp", "string"]],
];

function expectedDbTypes(tsType: string): string[] | null {
  const parts = tsType
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s && s !== "null" && s !== "undefined");
  if (!parts.length) return null;
  const out = new Set<string>();
  for (const p of parts) {
    const hit = COMPATIBLE.find(([re]) => re.test(p));
    if (!hit) return null;
    for (const t of hit[1]) out.add(t);
  }
  return [...out];
}

export function runDiagnostics(input: DiagnosticsInput): CatalogIssue[] {
  const { collections, fields, relationships, code, config, manualOf } = input;
  const issues = new Map<string, CatalogIssue>();
  const add = (
    detector: keyof typeof DETECTORS,
    subject: string,
    i: {
      title: string;
      description: string;
      affected: string[];
      evidences: Evidence[];
      confidence: number;
      recommendation: string;
      impact: string;
      severity?: IssueSeverity;
    }
  ) => {
    const key = issueKey(detector, subject);
    if (issues.has(key)) return;
    issues.set(key, {
      key,
      detector,
      severity: i.severity ?? DETECTORS[detector].severity,
      title: i.title,
      description: i.description,
      affected: i.affected,
      evidences: i.evidences,
      confidence: i.confidence,
      recommendation: i.recommendation,
      impact: i.impact,
      manual: manualOf(key),
    });
  };

  const fieldsBy = new Map<string, CatalogField[]>();
  for (const f of fields) (fieldsBy.get(f.collection) ?? fieldsBy.set(f.collection, []).get(f.collection)!).push(f);

  for (const c of collections) {
    const ops = c.operations.filter((o) => !o.collection_group);
    const groupRules = c.rules.filter((r) => r.collection_group);

    if (ops.length && !c.in_rules && !groupRules.length) {
      add("code_without_rules", c.path, {
        title: `${c.path}: usada no código sem regra em firestore.rules`,
        description: `O código faz ${ops.length} operação(ões) em ${c.path}, mas nenhuma regra "match" cobre esse caminho. No Firestore o padrão é negar tudo, então essas operações falham no cliente.`,
        affected: [c.key],
        evidences: ops.slice(0, 5).map((o) => ({ source: "code", detail: `${o.op} em ${o.symbol ?? o.file}`, file: o.file, line: o.line })),
        confidence: 0.9,
        recommendation: "Adicionar um bloco match com as permissões mínimas necessárias, ou remover o código morto.",
        impact: "Funcionalidades que dependem dessa coleção não funcionam para usuários do app.",
      });
    }
    if (c.in_rules && !c.in_code && !c.in_db) {
      add("rules_without_code", c.path, {
        title: `${c.path}: regra sem uso no código`,
        description: `Existe regra para ${c.path}, mas o código analisado não lê nem grava essa coleção.`,
        affected: [c.key],
        evidences: c.rules.map((r) => ({ source: "rules", detail: r.raw_path, line: r.line })),
        confidence: 0.7,
        recommendation: "Confirmar se a coleção é legada; se for, remover a regra para reduzir superfície de acesso.",
        impact: "Regra obsoleta amplia a superfície de ataque sem benefício.",
      });
    }
    if (c.in_db && !c.in_code && !c.in_rules) {
      add("db_without_code", c.path, {
        title: `${c.path}: existe no banco, mas não no código`,
        description: `Foram lidos ${c.observation?.sampled_docs ?? 0} documento(s) de ${c.path}, porém nenhum arquivo do repositório usa essa coleção nem há regra para ela.`,
        affected: [c.key],
        evidences: [{ source: "db", detail: `Observada em ${c.observation?.observed_at ?? "?"}` }],
        confidence: 0.85,
        recommendation: "Verificar se é dado legado/órfão (ex.: script antigo) e decidir entre documentar, migrar ou apagar.",
        impact: "Dados sem dono aumentam custo e risco de exposição.",
      });
    }
    if (c.in_code && c.observation && c.observation.sampled_docs === 0 && c.observation.status !== "error" && c.observation.status !== "quota_exhausted") {
      add("code_without_db", c.path, {
        title: `${c.path}: nenhum documento encontrado no banco`,
        description: `O código usa ${c.path}, mas a leitura do banco não encontrou documentos (coleção vazia ou ainda não criada).`,
        affected: [c.key],
        evidences: [{ source: "db", detail: `0 documentos em ${c.observation.observed_at}` }],
        confidence: 0.6,
        recommendation: "Normal para funcionalidades ainda não usadas; confirmar se o fluxo que grava funciona.",
        impact: "Telas que leem essa coleção aparecem vazias.",
      });
    }

    // Isolamento por organização/secretaria
    const root = !c.is_subcollection;
    const cFields = fieldsBy.get(c.path) ?? [];
    if (root && c.in_code && !config.tenantExemptCollections.includes(c.path)) {
      const hasTenantField = cFields.some((f) => f.depth === 0 && config.tenantFields.includes(f.name));
      const conditions = c.rules.flatMap((r) => r.allows.map((a) => a.condition)).join(" ");
      const rulesScoped = config.tenantFields.some((t) => conditions.includes(t)) || /isOwner|request\.auth\.uid/.test(conditions);
      if (!hasTenantField && !rulesScoped) {
        add("tenant_isolation", c.path, {
          title: `${c.path}: sem campo de isolamento por organização/secretaria`,
          description: `Nenhum dos campos ${config.tenantFields.join(", ")} foi encontrado em ${c.path}, e as regras não restringem por escopo.`,
          affected: [c.key],
          evidences: [{ source: "rules", detail: conditions.slice(0, 200) || "sem regra" }],
          confidence: 0.6,
          recommendation: "Avaliar se a coleção é global (adicionar à lista de isentas na config) ou se precisa de campo de escopo.",
          impact: "Usuários de uma organização podem ver dados de outra.",
        });
      }
    }

    // Leitura ampla de dados sensíveis
    const sensitive = cFields.filter((f) => f.sensitivity === "personal_pii" || f.sensitivity === "restricted_secret");
    const readRules = c.rules.flatMap((r) => r.allows.filter((a) => a.ops.some((o) => ["read", "get", "list"].includes(o))));
    const broad = readRules.find((a) => /^(true|isSignedIn\(\)|request\.auth\s*!=\s*null)$/.test(a.condition.trim()));
    if (sensitive.length && broad) {
      add("sensitive_exposure", c.path, {
        title: `${c.path}: ${sensitive.length} campo(s) sensível(is) com leitura para qualquer usuário logado`,
        description: `Campos ${sensitive.slice(0, 6).map((f) => f.path).join(", ")} são classificados como sensíveis e a regra de leitura é "${broad.condition}".`,
        affected: [c.key, ...sensitive.map((f) => f.key)],
        evidences: [{ source: "rules", detail: broad.condition, line: broad.line }],
        confidence: 0.75,
        recommendation: "Restringir a leitura (dono/admin) ou mover os campos sensíveis para outra coleção.",
        impact: "Exposição de dados pessoais (LGPD).",
      });
    }

    // Nomenclatura
    const top = cFields.filter((f) => f.depth === 0).map((f) => f.name);
    const camel = top.filter((n) => /[a-z][A-Z]/.test(n));
    const snake = top.filter((n) => n.includes("_"));
    if (camel.length && snake.length) {
      add("naming_inconsistent", c.path, {
        title: `${c.path}: mistura camelCase e snake_case`,
        description: `camelCase: ${camel.slice(0, 5).join(", ")} · snake_case: ${snake.slice(0, 5).join(", ")}`,
        affected: [c.key],
        evidences: [{ source: "code", detail: `${camel.length} camelCase / ${snake.length} snake_case` }],
        confidence: 0.9,
        recommendation: "Padronizar em snake_case (padrão predominante do POPi) para campos novos.",
        impact: "Confusão em consultas e mapeamentos.",
      });
    }

    // Validadores das rules × interface TS
    if (c.type_names.length) {
      for (const f of cFields) {
        if (f.rules_required && !f.declared_type && f.depth === 0) {
          add("rules_required_not_in_type", `${c.path}#${f.path}`, {
            title: `${c.path}.${f.path}: exigido pelas rules, ausente na interface ${c.type_names.join("/")}`,
            description: "A validação do Firestore exige o campo, mas o tipo TypeScript não o declara; gravações podem ser recusadas.",
            affected: [f.key],
            evidences: [{ source: "rules", detail: "Validador isValid*" }],
            confidence: 0.8,
            recommendation: "Declarar o campo na interface ou ajustar a regra.",
            impact: "Erros de permissão ao salvar.",
          });
        }
        if (f.depth === 0 && f.blueprint_type && !f.declared_type) {
          add("blueprint_divergence", `${c.path}#${f.path}`, {
            title: `${c.path}.${f.path}: está no blueprint, não na interface`,
            description: "firebase-blueprint.json descreve o campo, mas o tipo TypeScript não.",
            affected: [f.key],
            evidences: [{ source: "blueprint", detail: f.blueprint_type }],
            confidence: 0.7,
            recommendation: "Alinhar o blueprint com a interface (ou remover o campo obsoleto do blueprint).",
            impact: "Documentação desatualizada.",
          });
        }
      }
    }
  }

  for (const f of fields) {
    const nonNull = Object.keys(f.observed_types).filter((t) => t !== "null" && t !== "undefined");
    const numeric = nonNull.every((t) => t === "integer" || t === "number");
    if (nonNull.length > 1 && !numeric) {
      add("type_inconsistent", f.key, {
        title: `${f.collection}.${f.path}: ${nonNull.join(" / ")}`,
        description: `Na amostra, o campo aparece com tipos diferentes: ${Object.entries(f.observed_types).map(([t, n]) => `${t}×${n}`).join(", ")}.`,
        affected: [f.key],
        evidences: [{ source: "db", detail: `Amostra de ${f.observed_sampled} documento(s)` }],
        confidence: 0.85,
        recommendation: "Padronizar o tipo na gravação e migrar documentos antigos.",
        impact: "Filtros e ordenações falham para parte dos documentos.",
      });
    }
    if (f.declared_type && nonNull.length) {
      const expected = expectedDbTypes(f.declared_type);
      const bad = expected ? nonNull.filter((t) => !expected.includes(t)) : [];
      if (expected && bad.length) {
        add("ts_db_type_mismatch", f.key, {
          title: `${f.collection}.${f.path}: TS ${f.declared_type} × banco ${bad.join("/")}`,
          description: `A interface declara ${f.declared_type}, mas o banco tem ${bad.join(", ")}.`,
          affected: [f.key],
          evidences: [
            { source: "code", detail: `${f.declared_in.join(", ")}: ${f.declared_type}` },
            { source: "db", detail: Object.keys(f.observed_types).join(", ") },
          ],
          confidence: 0.8,
          recommendation: "Corrigir a interface ou normalizar os documentos.",
          impact: "Erros em tempo de execução ao tratar o valor.",
        });
      }
    }
    if (f.in_db && !f.in_code && f.depth === 0) {
      add("field_unused_in_code", f.key, {
        title: `${f.collection}.${f.path}: no banco, sem uso no código`,
        description: `Presente em ${f.observed_present} de ${f.observed_sampled} documento(s) da amostra, mas nenhum tipo, regra ou gravação do código o menciona.`,
        affected: [f.key],
        evidences: [{ source: "db", detail: `${f.observed_present}/${f.observed_sampled}` }],
        confidence: 0.7,
        recommendation: "Verificar se é campo legado; documentar ou planejar remoção.",
        impact: "Dados obsoletos ocupam espaço e confundem.",
      });
    }
    const col = collections.find((c) => c.path === f.collection);
    if (
      col?.observation &&
      col.observation.sampled_docs > 0 &&
      f.declared_type &&
      f.declared_optional === false &&
      !f.declared_nullable &&
      f.observed_present === 0 &&
      f.depth === 0
    ) {
      add("field_missing_in_db", f.key, {
        title: `${f.collection}.${f.path}: obrigatório no TS, ${f.observation_complete ? "ausente no banco" : "não visto na amostra"}`,
        description: f.observation_complete
          ? `Ausência comprovada: nenhum dos ${f.observed_sampled} documentos tem o campo.`
          : `Não observado na amostra de ${f.observed_sampled} documento(s)${col.observation.total_docs ? ` de ${col.observation.total_docs}` : ""}. Pode existir em documentos não lidos.`,
        affected: [f.key],
        evidences: [{ source: "db", detail: `0/${f.observed_sampled}` }],
        confidence: f.observation_complete ? 0.9 : 0.5,
        severity: f.observation_complete ? "medium" : "low",
        recommendation: "Tornar o campo opcional na interface ou corrigir as gravações.",
        impact: "Código que assume o campo pode quebrar com documentos antigos.",
      });
    }
  }

  // Referências órfãs: `<x>_id` sem coleção correspondente
  const referenced = new Set(relationships.filter((r) => r.type === "references").map((r) => `${r.source}#${r.via_field}`));
  for (const f of fields) {
    if (f.depth !== 0 || !/_(id|ids)$/.test(f.name) || referenced.has(`${f.collection}#${f.path}`)) continue;
    const generic = /^(target|source|parent|external|entity|node|ref|item|object)_ids?$/.test(f.name);
    add("orphan_reference", f.key, {
      severity: generic ? "low" : "medium",
      title: `${f.collection}.${f.path}: aponta para coleção desconhecida`,
      description: generic
        ? "Referência polimórfica (o destino depende de outro campo); não há coleção única correspondente."
        : "O nome sugere uma referência, mas não existe coleção correspondente no código nem no banco.",
      affected: [f.key],
      evidences: [{ source: "heuristic", detail: f.name }],
      confidence: 0.5,
      recommendation: "Documentar o destino (ex.: id externo) ou criar/renomear a coleção.",
      impact: "Dados que não podem ser cruzados com segurança.",
    });
  }

  // Ciclos entre coleções (referência + derivação)
  const graph = new Map<string, Set<string>>();
  for (const r of relationships) {
    if (r.type !== "references" && r.type !== "derives_from") continue;
    (graph.get(r.source) ?? graph.set(r.source, new Set()).get(r.source)!).add(r.target);
  }
  const reported = new Set<string>();
  for (const start of graph.keys()) {
    const stack: Array<{ node: string; path: string[] }> = [{ node: start, path: [start] }];
    while (stack.length) {
      const { node, path } = stack.pop()!;
      for (const next of graph.get(node) ?? []) {
        if (next === start && path.length > 1) {
          const cycle = [...path].sort().join(" ↔ ");
          if (!reported.has(cycle)) {
            reported.add(cycle);
            add("circular_dependency", cycle, {
              title: `Ciclo: ${[...path, start].join(" → ")}`,
              description: "As coleções dependem umas das outras em círculo; exclusões e migrações exigem cuidado.",
              affected: path.map((p) => `col:${p}`),
              evidences: [{ source: "heuristic", detail: "Relações de referência/derivação" }],
              confidence: 0.6,
              recommendation: "Definir a fonte oficial de cada dado e evitar escrita cruzada.",
              impact: "Risco de dados inconsistentes ao alterar um lado.",
            });
          }
        } else if (!path.includes(next) && path.length < 5) {
          stack.push({ node: next, path: [...path, next] });
        }
      }
    }
  }

  for (const r of relationships.filter((x) => x.type === "semantic_equivalent")) {
    add("semantic_duplicate", r.key, {
      title: r.description,
      description: "Grafias diferentes para o que parece ser o mesmo conceito.",
      affected: [r.key],
      evidences: r.evidences,
      confidence: r.confidence,
      recommendation: "Escolher um nome canônico e registrar no glossário.",
      impact: "Consultas e relatórios podem ignorar parte dos dados.",
    });
  }

  for (const op of code.operations.filter((o) => o.dynamic)) {
    add("dynamic_path", `${op.file}:${op.line}`, {
      title: `Caminho dinâmico em ${op.file}:${op.line}`,
      description: `A coleção usada em ${op.symbol ?? op.file} não pôde ser resolvida estaticamente (${op.collection}).`,
      affected: [],
      evidences: [{ source: "code", detail: op.op, file: op.file, line: op.line }],
      confidence: 1,
      recommendation: "Usar constantes literais para nomes de coleção facilita a análise.",
      impact: "O catálogo pode não listar todas as coleções usadas.",
    });
  }

  const undocumented = fields.filter((f) => !f.manual.description && !f.manual.friendly_name);
  if (fields.length && undocumented.length / fields.length > 0.5) {
    add("undocumented", "global", {
      title: `${undocumented.length} de ${fields.length} campos sem descrição`,
      description: "A curadoria manual ainda não descreveu a maior parte dos campos. Use o Dicionário para preencher.",
      affected: [],
      evidences: [{ source: "manual", detail: `${Math.round((undocumented.length / fields.length) * 100)}% sem descrição` }],
      confidence: 1,
      recommendation: "Começar pelos campos das coleções principais (popis, users, secretarias).",
      impact: "Novos desenvolvedores e agentes de IA entendem menos o modelo.",
    });
  }

  const order: IssueSeverity[] = ["critical", "high", "medium", "low", "info"];
  return [...issues.values()].sort(
    (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || a.title.localeCompare(b.title)
  );
}
