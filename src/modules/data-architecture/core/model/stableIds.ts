/** Geração determinística de IDs estáveis compatíveis com Firestore (`isValidId`). */

const VALID_SEGMENT = /[^a-zA-Z0-9_\-]+/g;
const MAX_ID_LEN = 120;

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function slugifyIdPart(value: string): string {
  const cleaned = value
    .trim()
    .replace(/\\/g, "/")
    .replace(VALID_SEGMENT, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "x";
}

export function truncateStableId(raw: string, maxLen = MAX_ID_LEN): string {
  if (raw.length <= maxLen) return raw;
  const hash = fnv1a32(raw);
  const keep = maxLen - hash.length - 2;
  return `${raw.slice(0, Math.max(8, keep))}__${hash}`;
}

export function entityIdForCollection(collectionId: string): string {
  return truncateStableId(`ent__col__${slugifyIdPart(collectionId)}`);
}

export function entityIdForSubcollection(
  parentCollectionId: string,
  subcollectionId: string
): string {
  return truncateStableId(
    `ent__subcol__${slugifyIdPart(parentCollectionId)}__${slugifyIdPart(subcollectionId)}`
  );
}

export function entityIdForTsSymbol(filePath: string, symbolName: string): string {
  const fileSlug = slugifyIdPart(filePath.replace(/\.[tj]sx?$/, "").replace(/^\.\//, ""));
  return truncateStableId(`ent__ts__${fileSlug}__${slugifyIdPart(symbolName)}`);
}

export function entityIdForApiRoute(method: string, routePath: string): string {
  const methodSlug = slugifyIdPart(method.toLowerCase());
  const pathSlug = slugifyIdPart(routePath.replace(/^\//, "").replace(/\//g, "_"));
  return truncateStableId(`ent__api__${methodSlug}_${pathSlug}`);
}

export function entityIdForDomain(domainId: string): string {
  return truncateStableId(`ent__domain__${slugifyIdPart(domainId)}`);
}

export function fieldIdForPath(
  collectionKey: string,
  fieldPath: string,
  isSubcollection = false
): string {
  const prefix = isSubcollection ? "fld__subcol" : "fld__col";
  const col = slugifyIdPart(collectionKey.replace(/\//g, "_"));
  const field = slugifyIdPart(fieldPath.replace(/\[\]/g, "_item").replace(/\./g, "__"));
  return truncateStableId(`${prefix}_${col}__${field}`);
}

export function scanRunId(timestampIso: string, shortHashSeed: string): string {
  const ts = slugifyIdPart(timestampIso.replace(/[:.]/g, "").slice(0, 15));
  return truncateStableId(`scan__${ts}__${fnv1a32(shortHashSeed).slice(0, 8)}`);
}

export function glossaryTermId(term: string): string {
  return truncateStableId(`glo__${slugifyIdPart(term.toLowerCase())}`);
}

export function relationshipId(
  sourceEntityId: string,
  relationType: string,
  targetEntityId: string
): string {
  return truncateStableId(
    `rel__${slugifyIdPart(sourceEntityId)}__${slugifyIdPart(relationType)}__${slugifyIdPart(targetEntityId)}`
  );
}

export function entityIdForUiSymbol(
  kind: "page" | "component" | "service" | "context",
  filePath: string,
  symbolName: string
): string {
  const fileSlug = slugifyIdPart(filePath.replace(/\.[tj]sx?$/, "").replace(/^\.\//, ""));
  const prefix =
    kind === "page"
      ? "ent__page"
      : kind === "component"
        ? "ent__comp"
        : kind === "context"
          ? "ent__ctx"
          : "ent__svc";
  return truncateStableId(`${prefix}__${fileSlug}__${slugifyIdPart(symbolName)}`);
}

export function usageId(
  subjectId: string,
  filePath: string,
  operation: string,
  line?: number | null
): string {
  const fileSlug = slugifyIdPart(filePath.replace(/^\.\//, ""));
  const linePart = line != null ? String(line) : "x";
  return truncateStableId(
    `use__${slugifyIdPart(subjectId)}__${fileSlug}__${slugifyIdPart(operation)}__${linePart}`
  );
}

export function dependencyId(originId: string, targetId: string, seed = ""): string {
  return truncateStableId(
    `dep__${slugifyIdPart(originId)}__${slugifyIdPart(targetId)}__${fnv1a32(`${originId}|${targetId}|${seed}`).slice(0, 8)}`
  );
}

export function issueId(detectorCode: string, subjectId: string): string {
  return truncateStableId(
    `iss__${slugifyIdPart(detectorCode)}__${slugifyIdPart(subjectId)}`
  );
}

export function snapshotId(version: number, timestampIso: string): string {
  const v = String(Math.max(1, version)).padStart(4, "0");
  const ts = slugifyIdPart(timestampIso.replace(/[:.]/g, "").slice(0, 15));
  return truncateStableId(`snap__v${v}__${ts}`);
}

export function canonicalCollectionPath(
  parentPath: string | null,
  collectionId: string,
  parentDocPlaceholder = "{docId}"
): string {
  if (!parentPath) return collectionId;
  return `${parentPath}/${parentDocPlaceholder}/${collectionId}`;
}
