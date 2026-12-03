import type { StructuralKind, TechnicalEvidence } from "../model/metadata.types";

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

export interface StaticCodeManifest {
  schemaVersion: string;
  gitCommitSha: string | null;
  generatedAt: string;
  entities: StaticTsEntity[];
  firestoreUsages: StaticFirestoreUsage[];
  routes: StaticApiRoute[];
  rulesMatchers: StaticRulesMatcher[];
  blueprintEntityNames: string[];
  notes: string[];
}
