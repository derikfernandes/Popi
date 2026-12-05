import type { ProjectConfig } from "../core/types.js";

/**
 * Tudo que é específico do POPi fica aqui; o núcleo é reaproveitável (ex.: CRIAS).
 */
export const popiConfig: ProjectConfig = {
  projectName: "POPi — Procedimento Operacional Padrão Inteligente",
  catalogPrefix: "da_",
  domains: [
    {
      id: "mapeamento",
      name: "Mapeamento (POPIs)",
      collections: ["popis", "popis/*/inputs", "popis/*/documents", "popis/*/classifications", "popis/*/versions"],
    },
    { id: "organizacao", name: "Organização / Secretarias", collections: ["secretarias", "organizacoes", "organizacoes/*/membros"] },
    { id: "acesso", name: "Acesso e configuração", collections: ["users", "users/*/prompts", "settings"] },
    {
      id: "inteligencia",
      name: "POP Intelligence",
      collections: [
        "popi_intelligence",
        "kg_entity_resolutions",
        "kg_cross_relations",
        "kg_validations",
        "kg_diagnostics",
        "kg_runs",
      ],
    },
  ],
  tenantFields: [
    "secretaria_id",
    "secretaria_ids",
    "scope_key",
    "organizacao_id",
    "organization_id",
    "organizacao_ids",
  ],
  tenantExemptCollections: ["settings", "secretarias", "users", "organizacoes"],
  intentionalDenormalizations: [
    { collection: "popis", field: "secretaria_name", source: "secretarias.name", rationale: "Listagens sem lookup." },
    { collection: "popis", field: "created_by_email", source: "users.email", rationale: "Auditoria legível." },
    { collection: "popis", field: "created_by_name", source: "users.display_name", rationale: "Auditoria legível." },
  ],
  sensitivePatterns: [
    { pattern: "password|senha|secret|private_key|token|api_key", class: "restricted_secret" },
    { pattern: "email|e_mail|cpf|rg\\b|phone|telefone|celular|photo_url|display_name|nome_completo", class: "personal_pii" },
  ],
  userReferenceFields: [
    "created_by",
    "updated_by",
    "approved_by",
    "archived_by",
    "triggered_by",
    "validated_by",
    "uid",
    "user_id",
    "initialized_by",
  ],
  userCollection: "users",
};

export const POPI_ANALYZER_INCLUDE = ["src/**", "api/**", "server.ts"];

export const POPI_ANALYZER_EXCLUDE = [
  "src/modules/data-architecture/**",
  "api/dataArchitecture*",
  "**/*.test.ts",
  "**/*.test.tsx",
];
