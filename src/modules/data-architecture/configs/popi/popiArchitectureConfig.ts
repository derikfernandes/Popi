import type { ProjectArchitectureConfig } from "../../core/ports/config.port.js";

/**
 * Configuração específica do POPi.
 * Inclui candidatos futuros de isolamento (`organizacao_id` / `organization_id`)
 * sem depender do merge do módulo de Organizações.
 */
export const popiArchitectureConfig: ProjectArchitectureConfig = {
  projectSlug: "popi",
  projectName: "POPi — Procedimento Operativo Padrão Inteligente",
  catalogCollectionPrefix: "da_",
  excludedCodeGlobs: [
    "src/modules/data-architecture/**",
    "api/dataArchitecture.ts",
    "scripts/da-*.mts",
    "generated/**",
  ],
  excludedCollectionPatterns: ["^da_"],
  domains: [
    {
      id: "mapeamento",
      name: "Mapeamento",
      description: "POPIs, formulários, documentos, classificações e versões.",
      collectionHints: [
        "popis",
        "popis/*/inputs",
        "popis/*/documents",
        "popis/*/classifications",
        "popis/*/versions",
      ],
      codePathHints: ["src/firebaseSync.ts", "src/components/Popi", "src/pages/"],
    },
    {
      id: "organizacao",
      name: "Organização / Secretarias",
      description: "Unidades organizacionais atuais (secretarias) e futura multi-org.",
      collectionHints: ["secretarias"],
      codePathHints: ["src/components/SecretariaAdmin.tsx"],
    },
    {
      id: "acesso",
      name: "Acesso e Configuração",
      description: "Usuários, prompts e bootstrap.",
      collectionHints: ["users", "users/*/prompts", "settings"],
      codePathHints: ["src/components/AdminUsers.tsx", "src/components/PromptManager.tsx"],
    },
    {
      id: "inteligencia",
      name: "POP Intelligence",
      description: "Grafo de conhecimento, diagnósticos e runs de IA.",
      collectionHints: [
        "popi_intelligence",
        "kg_entity_resolutions",
        "kg_cross_relations",
        "kg_validations",
        "kg_diagnostics",
        "kg_runs",
      ],
      codePathHints: ["src/firebaseIntelligenceSync.ts", "api/intelligence.ts"],
    },
  ],
  tenantIsolationRule: {
    enabled: true,
    tenantFieldCandidates: [
      "secretaria_id",
      "secretaria_ids",
      "scope_key",
      // Preparado para o módulo de Organizações (PRs abertos, ainda sem merge):
      "organizacao_id",
      "organization_id",
      "organizacao_ids",
      "organization_ids",
    ],
    globalExemptCollections: ["settings", "secretarias"],
  },
  knownIntentionalDenormalizations: [
    {
      collectionPath: "popis",
      fieldPath: "secretaria_name",
      sourceEntity: "secretarias.name",
      rationale: "Denormalização intencional para listagens sem lookup.",
    },
    {
      collectionPath: "popis",
      fieldPath: "created_by_email",
      sourceEntity: "users.email",
      rationale: "Denormalização intencional para auditoria legível.",
    },
    {
      collectionPath: "popis",
      fieldPath: "created_by_name",
      sourceEntity: "users.display_name",
      rationale: "Denormalização intencional para auditoria legível.",
    },
  ],
  sensitiveFieldPatterns: [
    "email",
    "cpf",
    "rg",
    "phone",
    "telefone",
    "photo_url",
    "token",
    "secret",
    "password",
    "private_key",
    "refresh_token",
  ],
};

export default popiArchitectureConfig;
