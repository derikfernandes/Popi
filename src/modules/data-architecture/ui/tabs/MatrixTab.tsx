import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { displayPath } from "../../core/paths";
import type { FirestoreOp } from "../../core/types";
import { Card, Empty, Select } from "../primitives";
import { useSelect } from "../DetailDrawer";

const LETTER: Record<FirestoreOp, string> = {
  create: "C",
  set: "C",
  read: "R",
  query: "R",
  listen: "L",
  count: "R",
  update: "U",
  delete: "D",
};

type Axis = "page" | "symbol" | "file";

export default function MatrixTab() {
  const { catalog } = useDataArchitecture();
  const select = useSelect();
  const [axis, setAxis] = useState<Axis>("page");

  const matrix = useMemo(() => {
    if (!catalog) return null;
    const cells = new Map<string, Set<string>>();
    const cols = new Set<string>();
    const put = (col: string, coll: string, letter: string) => {
      cols.add(col);
      const k = `${col}|${coll}`;
      cells.set(k, (cells.get(k) ?? new Set()).add(letter));
    };
    for (const c of catalog.collections) {
      if (axis === "file" || axis === "symbol") {
        for (const o of c.operations) put(axis === "file" ? o.file : o.symbol?.split("#").pop() ?? o.file, c.path, LETTER[o.op] ?? "?");
      } else {
        const lin = catalog.lineage[c.path];
        if (!lin) continue;
        for (const w of lin.writers) for (const s of w.chain) if (s.kind === "page") put(s.name, c.path, "W");
        for (const r of lin.readers) for (const s of r.chain) if (s.kind === "page") put(s.name, c.path, "R");
      }
    }
    return { cells, columns: [...cols].sort() };
  }, [catalog, axis]);

  if (!catalog || !matrix) return <Empty>Catálogo indisponível.</Empty>;

  const short = (f: string) => (axis !== "page" ? f.replace(/^src\//, "").replace(/\.(tsx?|mts)$/, "") : f);

  return (
    <div className="space-y-4" data-testid="da-matrix">
      <div className="flex gap-3 items-center">
        <Select
          label="Eixo"
          value={axis}
          onChange={(v) => setAxis(v as Axis)}
          options={[
            { value: "page", label: "Coleções × páginas (leitura/escrita)" },
            { value: "symbol", label: "Coleções × funções (CRUD)" },
            { value: "file", label: "Coleções × arquivos (CRUD)" },
          ]}
        />
        <span className="text-xs text-slate-500">
          {axis !== "page" ? "C = cria/grava, R = lê, L = escuta em tempo real, U = atualiza, D = apaga" : "R = a página lê, W = a página escreve (via contexto/serviço)"}
        </span>
      </div>
      <Card>
        {matrix.columns.length ? (
          <div className="overflow-auto max-h-[70vh]">
            <table className="text-xs border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 bg-white z-20 px-2 py-1 text-left">Coleção</th>
                  {matrix.columns.map((c) => (
                    <th key={c} className="sticky top-0 bg-white z-10 px-1 py-1 align-bottom">
                      <div className="[writing-mode:vertical-rl] rotate-180 font-mono text-[11px] text-slate-500 max-h-56 overflow-hidden" title={c}>
                        {short(c)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {catalog.collections.map((coll) => (
                  <tr key={coll.key}>
                    <th className="sticky left-0 bg-white z-10 px-2 py-1 text-left font-mono font-normal whitespace-nowrap">
                      <button type="button" className="hover:underline" onClick={() => select({ kind: "collection", key: coll.key })}>
                        {displayPath(coll.path)}
                      </button>
                    </th>
                    {matrix.columns.map((c) => {
                      const v = matrix.cells.get(`${c}|${coll.path}`);
                      const txt = v ? [...v].sort().join("") : "";
                      const write = /[CUDW]/.test(txt);
                      return (
                        <td key={c} className={`border border-slate-100 text-center font-bold w-8 h-7 ${txt ? (write ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-800") : ""}`}>
                          {txt}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Nenhuma operação encontrada.</Empty>
        )}
      </Card>
    </div>
  );
}
