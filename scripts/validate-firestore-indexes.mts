import { readFileSync } from "node:fs";

const file = new URL("../firestore.indexes.json", import.meta.url);
const data = JSON.parse(readFileSync(file, "utf8"));
const errors: string[] = [];
const orders = new Set(["ASCENDING", "DESCENDING"]);
const scopes = new Set(["COLLECTION", "COLLECTION_GROUP"]);

for (const [i, idx] of (data.indexes ?? []).entries()) {
  if (!idx.collectionGroup) errors.push(`indexes[${i}]: falta collectionGroup`);
  if (!scopes.has(idx.queryScope)) errors.push(`indexes[${i}]: queryScope inválido`);
  if (!Array.isArray(idx.fields) || idx.fields.length < 2)
    errors.push(`indexes[${i}]: índice composto precisa de 2+ campos`);
  for (const f of idx.fields ?? [])
    if (!f.fieldPath || !orders.has(f.order)) errors.push(`indexes[${i}]: campo inválido`);
}
for (const [i, fo] of (data.fieldOverrides ?? []).entries()) {
  if (!fo.collectionGroup || !fo.fieldPath) errors.push(`fieldOverrides[${i}]: incompleto`);
  for (const x of fo.indexes ?? [])
    if (!scopes.has(x.queryScope) || !(orders.has(x.order) || x.arrayConfig))
      errors.push(`fieldOverrides[${i}]: índice inválido`);
}
const hasMembros = (data.fieldOverrides ?? []).some(
  (fo: any) =>
    fo.collectionGroup === "membros" &&
    fo.fieldPath === "uid" &&
    fo.indexes.some((x: any) => x.queryScope === "COLLECTION_GROUP" && x.order === "ASCENDING")
);
if (!hasMembros) errors.push("falta fieldOverride membros.uid COLLECTION_GROUP ASCENDING");

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("firestore.indexes.json: ok");
