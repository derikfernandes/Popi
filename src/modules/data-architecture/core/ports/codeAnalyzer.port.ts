import type { StructuralKind, TechnicalEvidence } from "../model/metadata.types.js";

export interface StaticFieldDecl {
  name: string;
  ts_type: string;
  optional: boolean;
  nullable: boolean;
  structural_kind: StructuralKind;
  nested?: StaticFieldDecl[];
  evidence: TechnicalEvidence;
}

export interface StaticTsEntity {
  symbol_name: string;
  kind: "interface" | "type";
  file_path: string;
  fields: StaticFieldDecl[];
  evidence: TechnicalEvidence;
}

export interface StaticFirestoreUsage {
  operation: "read" | "create" | "update" | "delete" | "query" | "list" | "unknown";
  collection_path_literal: string | null;
  is_collection_group: boolean;
  where_fields: string[];
  file_path: string;
  function_name: string | null;
  line: number;
}

export interface StaticApiRoute {
  method: string;
  path: string;
  file_path: string;
  line: number;
}

export interface StaticRulesMatcher {
  path_pattern: string;
  helpers_referenced: string[];
  validators_referenced: string[];
}

/** Página, componente, contexto ou serviço detectado no código (Fase 3). */
export interface StaticUiSymbol {
  symbol_name: string;
  kind: "page" | "component" | "service" | "context";
  file_path: string;
  export_name: string | null;
  line: number;
}

/** Chamada fetch/HTTP a rota `/api/...` no frontend ou scripts. */
export interface StaticFetchCall {
  method: string | null;
  api_path: string;
  file_path: string;
  function_name: string | null;
  line: number;
}

/**
 * Referência estática a propriedade/campo conhecido
 * (ex.: `popi.secretaria_id`, chave `passo_a_passo`).
 */
export interface StaticPropertyUsage {
  property_name: string;
  file_path: string;
  function_name: string | null;
  symbol_name: string | null;
  line: number;
  access_kind: "property_access" | "object_key" | "jsx_prop" | "string_literal";
}

export interface StaticCodeManifest {
  schemaVersion: string;
  gitCommitSha: string | null;
  generatedAt: string;
  entities: StaticTsEntity[];
  firestoreUsages: StaticFirestoreUsage[];
  routes: StaticApiRoute[];
  rulesMatchers: StaticRulesMatcher[];
  blueprintEntityNames: string[];
  /** Fase 3 — opcional em manifests antigos. */
  uiSymbols?: StaticUiSymbol[];
  fetchCalls?: StaticFetchCall[];
  propertyUsages?: StaticPropertyUsage[];
  notes: string[];
}
