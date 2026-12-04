/**
 * Matriz Coleção × Coleção a partir de relacionamentos descobertos.
 */
import type { DaEntityDoc } from "../model/metadata.types.js";
import type {
  ArchitectureRelationType,
  DaRelationshipDoc,
  MatrixCellStatus,
  RelationCardinality,
  RelationshipMatrix,
  RelationshipMatrixCell,
} from "../model/relationships.types.js";

const STRUCTURAL_TYPES = new Set<ArchitectureRelationType>([
  "CONTAINS",
  "BELONGS_TO",
  "REFERENCES",
  "REFERENCED_BY",
  "DEPENDS_ON",
  "GENERATES",
  "DERIVES_FROM",
  "READS",
  "CREATES",
  "UPDATES",
  "DELETES",
  "VALIDATES",
  "AUTHORIZES",
]);

function cellKey(a: string, b: string): string {
  return `${a}||${b}`;
}

function statusForRels(rels: DaRelationshipDoc[]): MatrixCellStatus {
  if (!rels.length) return "none";
  const confirmed = rels.some(
    (r) =>
      (r.discovered.evidence_status === "confirmed_code" ||
        r.discovered.evidence_status === "observed_db" ||
        r.discovered.evidence_status === "validated_manual") &&
      !r.relation_type.startsWith("POTENTIAL_")
  );
  if (confirmed) return "confirmed";
  return "inferred";
}

/**
 * Monta matriz entre coleções de topo (e opcionalmente subcoleções).
 * Células sem relação ficam com status `none` (não identificado / sem ligação).
 */
export function buildRelationshipMatrix(input: {
  entities: DaEntityDoc[];
  relationships: DaRelationshipDoc[];
  includeSubcollections?: boolean;
}): RelationshipMatrix {
  const collections = input.entities
    .filter((e) =>
      e.kind === "collection" ||
      (input.includeSubcollections && e.kind === "subcollection")
    )
    .filter((e) => !!e.collection_path)
    .sort((a, b) => (a.collection_path || a.name).localeCompare(b.collection_path || b.name))
    .map((e) => ({
      entity_id: e.id,
      name: e.name,
      collection_path: e.collection_path || e.name,
    }));

  const idSet = new Set(collections.map((c) => c.entity_id));
  const cellMap = new Map<string, DaRelationshipDoc[]>();

  for (const rel of input.relationships) {
    if (!idSet.has(rel.source_entity_id) || !idSet.has(rel.target_entity_id)) continue;
    // Domínio CONTAINS não entra na matriz coleção×coleção
    if (rel.relation_type === "CONTAINS" || rel.relation_type === "BELONGS_TO") {
      // Subcoleção CONTAINS entre coleção pai e subcoleção: incluir
      const src = collections.find((c) => c.entity_id === rel.source_entity_id);
      const tgt = collections.find((c) => c.entity_id === rel.target_entity_id);
      if (!src || !tgt) continue;
    }
    const key = cellKey(rel.source_entity_id, rel.target_entity_id);
    const list = cellMap.get(key) || [];
    list.push(rel);
    cellMap.set(key, list);
  }

  const cells: RelationshipMatrixCell[] = [];
  for (const src of collections) {
    for (const tgt of collections) {
      const rels = cellMap.get(cellKey(src.entity_id, tgt.entity_id)) || [];
      const relation_types = Array.from(new Set(rels.map((r) => r.relation_type)));
      const connecting_fields = Array.from(
        new Set(
          rels
            .map((r) => r.discovered.reference_field_path)
            .filter((x): x is string => !!x)
        )
      );
      const cardinalities = Array.from(
        new Set(rels.map((r) => r.cardinality))
      ) as RelationCardinality[];
      const max_confidence = rels.reduce(
        (m, r) => Math.max(m, r.discovered.confidence),
        0
      );
      cells.push({
        source_collection_id: src.entity_id,
        target_collection_id: tgt.entity_id,
        status: statusForRels(rels),
        relationship_ids: rels.map((r) => r.id),
        relation_types,
        connecting_fields,
        max_confidence,
        cardinalities,
      });
    }
  }

  return { collections, cells };
}

export function getMatrixCell(
  matrix: RelationshipMatrix,
  sourceEntityId: string,
  targetEntityId: string
): RelationshipMatrixCell | null {
  return (
    matrix.cells.find(
      (c) =>
        c.source_collection_id === sourceEntityId &&
        c.target_collection_id === targetEntityId
    ) || null
  );
}

export function summarizeMatrix(matrix: RelationshipMatrix): {
  confirmed: number;
  inferred: number;
  none: number;
  structural_links: number;
} {
  let confirmed = 0;
  let inferred = 0;
  let none = 0;
  let structural_links = 0;
  for (const cell of matrix.cells) {
    if (cell.source_collection_id === cell.target_collection_id) continue;
    if (cell.status === "confirmed") confirmed += 1;
    else if (cell.status === "inferred") inferred += 1;
    else none += 1;
    if (cell.relation_types.some((t) => STRUCTURAL_TYPES.has(t))) {
      structural_links += 1;
    }
  }
  return { confirmed, inferred, none, structural_links };
}
