/** Configuração injetável por projeto (POPi, CRIAS, etc.). */

export interface ProjectArchitectureDomain {
  id: string;
  name: string;
  description: string;
  /** Hints de caminho de coleção, ex.: popis ou popis com subcoleções. */
  collectionHints: string[];
  codePathHints: string[];
}

export interface TenantIsolationRule {
  enabled: boolean;
  tenantFieldCandidates: string[];
  globalExemptCollections: string[];
}

export interface IntentionalDenormalization {
  collectionPath: string;
  fieldPath: string;
  sourceEntity: string;
  rationale: string;
}

export interface ProjectArchitectureConfig {
  projectSlug: string;
  projectName: string;
  catalogCollectionPrefix: string;
  excludedCodeGlobs: string[];
  excludedCollectionPatterns: string[];
  domains: ProjectArchitectureDomain[];
  tenantIsolationRule: TenantIsolationRule;
  knownIntentionalDenormalizations: IntentionalDenormalization[];
  sensitiveFieldPatterns: string[];
}
