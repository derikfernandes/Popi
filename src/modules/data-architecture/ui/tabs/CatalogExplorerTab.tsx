import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { DaEntityDoc, DaFieldDoc } from "../../core/model/metadata.types.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

type TreeNode = {
  key: string;
  label: string;
  kind: string;
  entityId?: string;
  fieldId?: string;
  children: TreeNode[];
};

function buildTree(
  entities: DaEntityDoc[],
  fields: DaFieldDoc[]
): TreeNode[] {
  const domains = entities.filter((e) => e.kind === "domain");
  const collections = entities.filter((e) => e.kind === "collection");
  const subcollections = entities.filter((e) => e.kind === "subcollection");
  const other = entities.filter(
    (e) => !["domain", "collection", "subcollection"].includes(e.kind)
  );

  const fieldsByEntity = new Map<string, DaFieldDoc[]>();
  for (const f of fields) {
    const list = fieldsByEntity.get(f.entity_id) || [];
    list.push(f);
    fieldsByEntity.set(f.entity_id, list);
  }

  const fieldChildren = (entityId: string): TreeNode[] => {
    const list = (fieldsByEntity.get(entityId) || []).filter((f) => !f.parent_field_id);
    const byParent = new Map<string | null, DaFieldDoc[]>();
    for (const f of fieldsByEntity.get(entityId) || []) {
      const key = f.parent_field_id;
      const arr = byParent.get(key) || [];
      arr.push(f);
      byParent.set(key, arr);
    }

    const nest = (parentId: string | null): TreeNode[] =>
      (byParent.get(parentId) || [])
        .sort((a, b) => a.field_path.localeCompare(b.field_path))
        .map((f) => ({
          key: f.id,
          label: f.field_path.includes(".")
            ? f.field_path.split(".").slice(-1)[0]
            : f.field_path.replace(/\[\]$/, "[]"),
          kind: f.structural_kind,
          fieldId: f.id,
          entityId,
          children: nest(f.id),
        }));

    // Prefer hierarchy by parent_field_id; fallback to top-level only
    if ((byParent.get(null) || []).length) return nest(null);
    return list.map((f) => ({
      key: f.id,
      label: f.field_path,
      kind: f.structural_kind,
      fieldId: f.id,
      entityId,
      children: [],
    }));
  };

  const collectionNodes = (domainId: string | null): TreeNode[] => {
    const cols = collections.filter((c) =>
      domainId ? c.domain_id === domainId : !c.domain_id
    );
    return cols.map((col) => {
      const subs = subcollections.filter(
        (s) =>
          s.parent_entity_id === col.id ||
          (s.collection_path || "").startsWith(`${col.name}/`)
      );
      return {
        key: col.id,
        label: col.name,
        kind: "collection",
        entityId: col.id,
        children: [
          ...subs.map((sub) => ({
            key: sub.id,
            label: sub.name,
            kind: "subcollection",
            entityId: sub.id,
            children: fieldChildren(sub.id),
          })),
          ...fieldChildren(col.id),
        ],
      };
    });
  };

  const roots: TreeNode[] = domains.map((d) => ({
    key: d.id,
    label: d.name,
    kind: "domain",
    entityId: d.id,
    children: collectionNodes(d.domain_id || d.id.replace(/^ent__domain__/, "")),
  }));

  const orphanCollections = collectionNodes(null);
  if (orphanCollections.length) {
    roots.push({
      key: "orphan-collections",
      label: "Sem domínio",
      kind: "group",
      children: orphanCollections,
    });
  }

  if (other.length) {
    roots.push({
      key: "other-entities",
      label: "Código / API / Tipos",
      kind: "group",
      children: other.map((e) => ({
        key: e.id,
        label: e.name,
        kind: e.kind,
        entityId: e.id,
        children: fieldChildren(e.id),
      })),
    });
  }

  return roots;
}

function TreeItem({
  node,
  depth,
}: {
  node: TreeNode;
  depth: number;
}) {
  const { selectEntity, selectField, selectedEntityId, selectedFieldId } =
    useDataArchitecture();
  const [open, setOpen] = useState(depth < 2);
  const hasChildren = node.children.length > 0;
  const selected =
    (node.fieldId && node.fieldId === selectedFieldId) ||
    (!node.fieldId && node.entityId && node.entityId === selectedEntityId);

  return (
    <div>
      <button
        type="button"
        className={`w-full flex items-center gap-1.5 text-left px-2 py-1.5 rounded-lg text-xs transition ${
          selected ? "bg-blue-50 text-blue-800" : "hover:bg-slate-50 text-slate-700"
        }`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => {
          if (hasChildren) setOpen((v) => !v);
          if (node.fieldId) {
            selectField(node.fieldId);
            if (node.entityId) selectEntity(node.entityId);
          } else if (node.entityId) {
            selectField(null);
            selectEntity(node.entityId);
          }
        }}
      >
        <span className="w-3.5 shrink-0 text-slate-400">
          {hasChildren ? (
            open ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )
          ) : null}
        </span>
        <span className="font-semibold truncate">{node.label}</span>
        <span className="ml-auto text-[10px] uppercase tracking-wider text-slate-400 shrink-0">
          {node.kind}
        </span>
      </button>
      {open &&
        hasChildren &&
        node.children.map((child) => (
          <TreeItem key={child.key} node={child} depth={depth + 1} />
        ))}
    </div>
  );
}

export default function CatalogExplorerTab() {
  const { filteredEntities, filteredFields, catalog } = useDataArchitecture();
  const tree = useMemo(
    () => buildTree(filteredEntities, filteredFields),
    [filteredEntities, filteredFields]
  );

  if (!catalog) {
    return <p className="text-sm text-slate-500">Catálogo ainda não carregado.</p>;
  }

  if (!tree.length) {
    return (
      <p className="text-sm text-slate-500">
        Nenhuma entidade encontrada. Execute uma análise completa no Overview.
      </p>
    );
  }

  return (
    <div className="bg-white border border-slate-100 rounded-2xl p-3 min-h-[420px]">
      <p className="text-[11px] text-slate-400 px-2 pb-2">
        Domínio → Coleção → Subcoleção/Documento → Campo → Objeto → Atributo
      </p>
      {tree.map((node) => (
        <TreeItem key={node.key} node={node} depth={0} />
      ))}
    </div>
  );
}
