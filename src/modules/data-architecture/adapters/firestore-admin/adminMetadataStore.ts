/**
 * Persistência incremental do catálogo em `da_*`, preservando `manual`.
 */
import type { Firestore } from "firebase-admin/firestore";
import type { DaEntityDoc, DaFieldDoc, DaScanRunDoc } from "../../core/model/metadata.types.js";
import type { DaIssueDoc } from "../../core/model/diagnostics.types.js";
import type { DaDependencyDoc, DaUsageDoc } from "../../core/model/lineage.types.js";
import type { DaRelationshipDoc } from "../../core/model/relationships.types.js";
import {
  assertCatalogCollectionPath,
  type GuardedAdminHandles,
} from "./guardedAdminClient.js";

const BATCH_LIMIT = 400;

async function loadAll<T extends { id: string }>(
  db: Firestore,
  collectionName: string
): Promise<T[]> {
  assertCatalogCollectionPath(collectionName);
  const snap = await db.collection(collectionName).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

const emptyCatalog = () => ({
  entities: [] as DaEntityDoc[],
  fields: [] as DaFieldDoc[],
  relationships: [] as DaRelationshipDoc[],
  usages: [] as DaUsageDoc[],
  dependencies: [] as DaDependencyDoc[],
  issues: [] as DaIssueDoc[],
});

/**
 * Carga SERIAL do catálogo (sem Promise.all) — Spark não tolera 6 gets paralelos.
 */
export async function loadExistingCatalog(db: Firestore): Promise<{
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships: DaRelationshipDoc[];
  usages: DaUsageDoc[];
  dependencies: DaDependencyDoc[];
  issues: DaIssueDoc[];
}> {
  const entities = await loadAll<DaEntityDoc>(db, "da_entities");
  const fields = await loadAll<DaFieldDoc>(db, "da_fields");
  const relationships = await loadAll<DaRelationshipDoc>(db, "da_relationships");
  const usages = await loadAll<DaUsageDoc>(db, "da_usage");
  const dependencies = await loadAll<DaDependencyDoc>(db, "da_dependencies");
  const issues = await loadAll<DaIssueDoc>(db, "da_issues");
  return { entities, fields, relationships, usages, dependencies, issues };
}

/**
 * Mode collection: só entities + fields (2 gets serial), sem lineage/issues.
 * Preserva manual no reconcile sem estourar taxa.
 */
export async function loadExistingCatalogSlim(db: Firestore): Promise<{
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships: DaRelationshipDoc[];
  usages: DaUsageDoc[];
  dependencies: DaDependencyDoc[];
  issues: DaIssueDoc[];
}> {
  const base = emptyCatalog();
  base.entities = await loadAll<DaEntityDoc>(db, "da_entities");
  base.fields = await loadAll<DaFieldDoc>(db, "da_fields");
  return base;
}

/**
 * Upsert em lote: atualiza discovered/ai_suggested sem tocar em `manual`
 * em documentos existentes; na criação inclui manual inicial.
 * `da_usage` e `da_dependencies` são substituídos por merge completo (sem curadoria manual).
 */
export async function upsertCatalogDocuments(
  admin: GuardedAdminHandles,
  entities: DaEntityDoc[],
  fields: DaFieldDoc[],
  relationships: DaRelationshipDoc[] = [],
  usages: DaUsageDoc[] = [],
  dependencies: DaDependencyDoc[] = [],
  issues: DaIssueDoc[] = [],
  options?: {
    /** Mode collection: não relê ids via select(); usa sets conhecidos. */
    knownEntityIds?: Set<string>;
    knownFieldIds?: Set<string>;
    /** Não upsert lineage/issues (mode collection leve). */
    entitiesAndFieldsOnly?: boolean;
    /** Zero reads de ids (code_only / collection): não faz select() em da_*. */
    skipExistingLookups?: boolean;
    /** Pace Spark entre commits de batch. */
    commitDelayMs?: number;
  }
): Promise<{
  entities_upserted: number;
  fields_upserted: number;
  relationships_upserted: number;
  usages_upserted: number;
  dependencies_upserted: number;
  issues_upserted: number;
}> {
  const entitiesAndFieldsOnly = options?.entitiesAndFieldsOnly === true;
  const skipExistingLookups = options?.skipExistingLookups === true;
  const commitDelayMs = Math.max(0, options?.commitDelayMs ?? 0);
  const existingEntityIds =
    options?.knownEntityIds ??
    (skipExistingLookups
      ? new Set<string>()
      : new Set(
          (await admin.db.collection("da_entities").select().get()).docs.map((d) => d.id)
        ));
  const existingFieldIds =
    options?.knownFieldIds ??
    (skipExistingLookups
      ? new Set<string>()
      : new Set(
          (await admin.db.collection("da_fields").select().get()).docs.map((d) => d.id)
        ));
  const existingRelIds =
    entitiesAndFieldsOnly || skipExistingLookups
      ? new Set<string>()
      : new Set(
          (await admin.db.collection("da_relationships").select().get()).docs.map((d) => d.id)
        );
  const existingIssueIds =
    entitiesAndFieldsOnly || skipExistingLookups
      ? new Set<string>()
      : new Set(
          (await admin.db.collection("da_issues").select().get()).docs.map((d) => d.id)
        );

  // Sem lookup: merge sem sobrescrever `manual` (preserva curadoria).
  const stripManualAlways = entitiesAndFieldsOnly || skipExistingLookups;

  let entities_upserted = 0;
  let fields_upserted = 0;
  let relationships_upserted = 0;
  let usages_upserted = 0;
  let dependencies_upserted = 0;
  let issues_upserted = 0;
  let batch = admin.createGuardedBatch();
  let ops = 0;

  const flush = async () => {
    if (ops === 0) return;
    await batch.commit();
    batch = admin.createGuardedBatch();
    ops = 0;
    if (commitDelayMs > 0) {
      await new Promise((r) => setTimeout(r, commitDelayMs));
    }
  };

  for (const entity of entities) {
    const ref = admin.catalogCollection("da_entities").doc(entity.id);
    // collection/code_only light: nunca escreve manual (preserva curadoria).
    const stripManual =
      stripManualAlways || existingEntityIds.has(entity.id);
    if (stripManual) {
      const { manual: _m, ...rest } = entity;
      batch.set(
        ref,
        {
          id: rest.id,
          kind: rest.kind,
          name: rest.name,
          collection_path: rest.collection_path,
          parent_entity_id: rest.parent_entity_id,
          domain_id: rest.domain_id,
          code_path: rest.code_path,
          discovered: rest.discovered,
          ai_suggested: rest.ai_suggested,
        } as Record<string, unknown>,
        { merge: true }
      );
    } else {
      batch.set(ref, entity as unknown as Record<string, unknown>, { merge: true });
    }
    entities_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  for (const field of fields) {
    const ref = admin.catalogCollection("da_fields").doc(field.id);
    const stripManual =
      stripManualAlways || existingFieldIds.has(field.id);
    if (stripManual) {
      const { manual: _m, ...rest } = field;
      batch.set(
        ref,
        {
          id: rest.id,
          entity_id: rest.entity_id,
          collection_path: rest.collection_path,
          field_path: rest.field_path,
          parent_field_id: rest.parent_field_id,
          structural_kind: rest.structural_kind,
          discovered: rest.discovered,
          ai_suggested: rest.ai_suggested,
        } as Record<string, unknown>,
        { merge: true }
      );
    } else {
      batch.set(ref, field as unknown as Record<string, unknown>, { merge: true });
    }
    fields_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  if (!entitiesAndFieldsOnly) for (const rel of relationships) {
    const ref = admin.catalogCollection("da_relationships").doc(rel.id);
    if (stripManualAlways || existingRelIds.has(rel.id)) {
      const { manual: _m, ...rest } = rel;
      batch.set(
        ref,
        {
          id: rest.id,
          source_entity_id: rest.source_entity_id,
          target_entity_id: rest.target_entity_id,
          relation_type: rest.relation_type,
          direction: rest.direction,
          cardinality: rest.cardinality,
          discovered: rest.discovered,
          ai_suggested: rest.ai_suggested,
        } as Record<string, unknown>,
        { merge: true }
      );
    } else {
      batch.set(ref, rel as unknown as Record<string, unknown>, { merge: true });
    }
    relationships_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  if (!entitiesAndFieldsOnly) for (const usage of usages) {
    const ref = admin.catalogCollection("da_usage").doc(usage.id);
    batch.set(ref, usage as unknown as Record<string, unknown>, { merge: true });
    usages_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  if (!entitiesAndFieldsOnly) for (const dep of dependencies) {
    const ref = admin.catalogCollection("da_dependencies").doc(dep.id);
    batch.set(ref, dep as unknown as Record<string, unknown>, { merge: true });
    dependencies_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  if (!entitiesAndFieldsOnly) for (const issue of issues) {
    const ref = admin.catalogCollection("da_issues").doc(issue.id);
    if (stripManualAlways || existingIssueIds.has(issue.id)) {
      const { manual: _m, ai_suggested: _a, ...rest } = issue;
      batch.set(
        ref,
        {
          ...rest,
          // preserva ai_suggested se já houver e o scan não trouxe novo
          ai_suggested: issue.ai_suggested,
        } as Record<string, unknown>,
        { merge: true }
      );
    } else {
      batch.set(ref, issue as unknown as Record<string, unknown>, { merge: true });
    }
    issues_upserted += 1;
    ops += 1;
    if (ops >= BATCH_LIMIT) await flush();
  }

  await flush();
  return {
    entities_upserted,
    fields_upserted,
    relationships_upserted,
    usages_upserted,
    dependencies_upserted,
    issues_upserted,
  };
}

export async function writeScanRun(
  admin: GuardedAdminHandles,
  run: DaScanRunDoc
): Promise<void> {
  const ref = admin.catalogCollection("da_scan_runs").doc(run.id);
  await admin.guardedSet(ref, run as unknown as Record<string, unknown>, { merge: true });
}

/** Últimos runs de scan (mais recentes primeiro) para política de auto-sync. */
export async function listRecentScanRuns(
  admin: GuardedAdminHandles,
  limitCount = 10
): Promise<DaScanRunDoc[]> {
  const snap = await admin
    .catalogCollection("da_scan_runs")
    .orderBy("started_at", "desc")
    .limit(limitCount)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaScanRunDoc);
}

const SNAPSHOT_INLINE_LIMIT = 700_000; // bytes approx (Firestore 1MB/doc)

export async function writeArchitectureSnapshot(
  admin: GuardedAdminHandles,
  snapshot: {
    id: string;
    version: number;
    created_at: string;
    created_by?: string | null;
    created_by_email?: string | null;
    label?: string | null;
    metrics?: Record<string, number> | null;
    diff_from_previous?: Record<string, unknown> | null;
    payload: Record<string, unknown>;
  }
): Promise<{ id: string; chunked: boolean }> {
  const ref = admin.catalogCollection("da_snapshots").doc(snapshot.id);
  const payloadJson = JSON.stringify(snapshot.payload);
  const chunked = payloadJson.length > SNAPSHOT_INLINE_LIMIT;

  if (!chunked) {
    await admin.guardedSet(
      ref,
      {
        id: snapshot.id,
        version: snapshot.version,
        created_at: snapshot.created_at,
        created_by: snapshot.created_by ?? null,
        created_by_email: snapshot.created_by_email ?? null,
        label: snapshot.label ?? null,
        metrics: snapshot.metrics ?? null,
        diff_from_previous: snapshot.diff_from_previous ?? null,
        payload: snapshot.payload,
        chunked: false,
      },
      { merge: true }
    );
    return { id: snapshot.id, chunked: false };
  }

  // Payload grande: metadados no doc + chunks
  const chunkSize = 400_000;
  const chunks: string[] = [];
  for (let i = 0; i < payloadJson.length; i += chunkSize) {
    chunks.push(payloadJson.slice(i, i + chunkSize));
  }
  await admin.guardedSet(
    ref,
    {
      id: snapshot.id,
      version: snapshot.version,
      created_at: snapshot.created_at,
      created_by: snapshot.created_by ?? null,
      created_by_email: snapshot.created_by_email ?? null,
      label: snapshot.label ?? null,
      metrics: snapshot.metrics ?? null,
      diff_from_previous: snapshot.diff_from_previous ?? null,
      chunked: true,
      chunk_count: chunks.length,
    },
    { merge: true }
  );
  let batch = admin.createGuardedBatch();
  let ops = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunkRef = ref.collection("chunks").doc(String(i));
    batch.set(chunkRef, { index: i, data: chunks[i] });
    ops += 1;
    if (ops >= 400) {
      await batch.commit();
      batch = admin.createGuardedBatch();
      ops = 0;
    }
  }
  if (ops > 0) await batch.commit();
  return { id: snapshot.id, chunked: true };
}

export async function listSnapshotSummaries(
  db: Firestore
): Promise<
  Array<{
    id: string;
    version: number;
    created_at: string;
    label?: string | null;
    metrics?: Record<string, number> | null;
    payload?: Record<string, unknown> | null;
    chunked?: boolean;
  }>
> {
  assertCatalogCollectionPath("da_snapshots");
  const snap = await db.collection("da_snapshots").orderBy("version", "desc").limit(50).get();
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      version: Number(data.version) || 0,
      created_at: String(data.created_at || ""),
      label: (data.label as string | null) ?? null,
      metrics: (data.metrics as Record<string, number> | null) ?? null,
      payload: data.chunked ? null : ((data.payload as Record<string, unknown>) ?? null),
      chunked: !!data.chunked,
    };
  });
}
