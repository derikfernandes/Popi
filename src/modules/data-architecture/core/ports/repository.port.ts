import type {
  ActorRef,
  CatalogState,
  GlossaryTermDoc,
  ManualEntityMetadata,
  ManualFieldMetadata,
} from "../model/metadata.types.js";

export type ReviewDecision = {
  validation_status: "validated" | "needs_attention" | "unreviewed";
  technical_notes?: string | null;
};

export type IssueReviewDecision = ReviewDecision;

export interface MetadataRepositoryPort {
  loadCatalogSnapshot(): Promise<CatalogState>;
  saveManualFieldPatch(
    fieldId: string,
    patch: ManualFieldMetadata,
    actor: ActorRef
  ): Promise<void>;
  saveManualEntityPatch(
    entityId: string,
    patch: ManualEntityMetadata,
    actor: ActorRef
  ): Promise<void>;
  reviewRelationship(
    relId: string,
    decision: ReviewDecision,
    actor: ActorRef
  ): Promise<void>;
  reviewIssue(
    issueId: string,
    decision: IssueReviewDecision,
    actor: ActorRef
  ): Promise<void>;
  upsertGlossaryTerm(term: GlossaryTermDoc, actor: ActorRef): Promise<void>;
}
