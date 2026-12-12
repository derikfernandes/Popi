/**
 * Testes das Firestore rules (isolamento por organização (legado = Prefeitura SJC)) no emulador.
 *
 * Uso:
 *   firebase emulators:exec --only firestore "npx tsx scripts/test-firestore-rules.mts"
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  arrayUnion,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

import {
  entradasDoPopi,
  montarValidacao,
  planejarEdicaoDefinicao,
  planejarGravacaoCatalogo,
  planejarReclassificacao,
  redirecionarEntradaReclassificada,
} from "../src/utils/catalogoEntidades";
import { criarRelacao } from "../src/utils/relacoesCatalogo";
import type { RefEntidade } from "../src/types/relacao";
import { listOrgDocs, listPopisForOrg, listSecretariasForOrg } from "../src/orgQueries";

const PROJECT_ID = "popi-rules-test";
const RULES_PATH = resolve(process.cwd(), "firestore.rules");

const now = "2026-01-01T00:00:00.000Z";

function profile(
  uid: string,
  role: "admin" | "usuario",
  opts: { active?: boolean; secretarias?: string[]; ultima?: string } = {}
) {
  return {
    uid,
    email: `${uid}@example.com`,
    display_name: uid,
    photo_url: null,
    role,
    secretaria_ids: opts.secretarias ?? [],
    active: opts.active ?? true,
    created_at: now,
    updated_at: now,
    ...(opts.ultima ? { ultima_organizacao_id: opts.ultima } : {}),
  };
}

function org(id: string, createdBy: string) {
  return {
    id,
    nome: id,
    nome_oficial: id,
    sigla: "ORG",
    tipo: "prefeitura",
    active: true,
    created_at: now,
    updated_at: now,
    created_by: createdBy,
  };
}

function membro(
  uid: string,
  orgId: string,
  role: "admin" | "usuario",
  secretarias: string[] = []
) {
  return {
    uid,
    organizacao_id: orgId,
    email: `${uid}@example.com`,
    display_name: uid,
    role,
    secretaria_ids: secretarias,
    active: true,
    created_at: now,
    updated_at: now,
    added_by: "admin-global",
  };
}

function secretaria(id: string, orgId: string) {
  return {
    id,
    name: id,
    official_name: id,
    acronym: "SEC",
    active: true,
    created_at: now,
    updated_at: now,
    organizacao_id: orgId,
  };
}

function popi(id: string, secId: string, uid: string, orgId: string) {
  return {
    id,
    report_number: "001",
    sequential_number: 1,
    year: 2026,
    secretaria_id: secId,
    secretaria_name: secId,
    title: "POPI teste",
    department: "D",
    division: "V",
    status: "rascunho",
    routine_category: "",
    improvement_categories: [],
    created_by: uid,
    updated_by: uid,
    created_at: now,
    updated_at: now,
    approved_at: null,
    archived_at: null,
    organizacao_id: orgId,
  };
}

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(err);
  }
}

async function seed(env: RulesTestEnvironment) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/admin-global"), profile("admin-global", "admin"));
    await setDoc(doc(db, "users/admin-org-a"), profile("admin-org-a", "usuario"));
    await setDoc(doc(db, "users/user-a"), profile("user-a", "usuario", { secretarias: ["sec-a"] }));
    await setDoc(doc(db, "users/user-b"), profile("user-b", "usuario", { secretarias: ["sec-b"] }));
    await setDoc(doc(db, "users/pending"), profile("pending", "usuario", { active: false }));

    await setDoc(doc(db, "organizacoes/org-a"), org("org-a", "admin-global"));
    await setDoc(doc(db, "organizacoes/org-b"), org("org-b", "admin-global"));
    await setDoc(doc(db, "organizacoes/org-a/membros/admin-global"), membro("admin-global", "org-a", "admin"));
    await setDoc(doc(db, "organizacoes/org-a/membros/admin-org-a"), membro("admin-org-a", "org-a", "admin"));
    await setDoc(doc(db, "organizacoes/org-a/membros/user-a"), membro("user-a", "org-a", "usuario", ["sec-a"]));
    await setDoc(doc(db, "organizacoes/org-b/membros/user-b"), membro("user-b", "org-b", "usuario", ["sec-b"]));

    await setDoc(doc(db, "secretarias/sec-a"), secretaria("sec-a", "org-a"));
    await setDoc(doc(db, "secretarias/sec-b"), secretaria("sec-b", "org-b"));

    await setDoc(doc(db, "popis/popi-a"), popi("popi-a", "sec-a", "user-a", "org-a"));
    await setDoc(doc(db, "popis/popi-b"), popi("popi-b", "sec-b", "user-b", "org-b"));

    await setDoc(doc(db, "popi_intelligence/popi-a"), {
      popi_id: "popi-a",
      secretaria_id: "sec-a",
      organizacao_id: "org-a",
      entities: [],
    });

    await setDoc(doc(db, "kg_diagnostics/diag-a"), {
      id: "diag-a",
      scope_key: "sec-a",
      secretaria_ids: ["sec-a"],
      organizacao_id: "org-a",
    });
  });
}

async function main() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(RULES_PATH, "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });

  await env.clearFirestore();
  await seed(env);

  console.log("\n== Fase B — organizações / membros ==");

  await check("T13 admin global cria organização", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertSucceeds(
      setDoc(doc(db, "organizacoes/org-nova"), org("org-nova", "admin-global"))
    );
  });

  await check("T14 usuário comum NÃO cria organização", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(
      setDoc(doc(db, "organizacoes/org-hack"), org("org-hack", "user-a"))
    );
  });

  await check("T14b admin da org NÃO cria organização", async () => {
    const db = env.authenticatedContext("admin-org-a").firestore();
    await assertFails(
      setDoc(doc(db, "organizacoes/org-hack2"), org("org-hack2", "admin-org-a"))
    );
  });

  await check("T15 membro lê própria org; não lê org alheia", async () => {
    const dbA = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(getDoc(doc(dbA, "organizacoes/org-a")));
    await assertFails(getDoc(doc(dbA, "organizacoes/org-b")));
  });

  await check("T16 admin global lê todas as organizações", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertSucceeds(getDoc(doc(db, "organizacoes/org-a")));
    await assertSucceeds(getDoc(doc(db, "organizacoes/org-b")));
  });

  await check("T17 collectionGroup membros do próprio uid", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      getDocs(query(collectionGroup(db, "membros"), where("uid", "==", "user-a")))
    );
    await assertFails(
      getDocs(query(collectionGroup(db, "membros"), where("uid", "==", "user-b")))
    );
  });

  await check("T18 admin org nomeia membro; user não", async () => {
    const adminDb = env.authenticatedContext("admin-org-a").firestore();
    await assertSucceeds(
      setDoc(
        doc(adminDb, "organizacoes/org-a/membros/novo"),
        membro("novo", "org-a", "usuario", ["sec-a"])
      )
    );
    const userDb = env.authenticatedContext("user-a").firestore();
    await assertFails(
      setDoc(
        doc(userDb, "organizacoes/org-a/membros/outro"),
        membro("outro", "org-a", "usuario", ["sec-a"])
      )
    );
  });

  console.log("\n== Fase B — imutabilidade e troca de org ==");

  await check("T19 usuário NÃO muda organizacao_id do POPI", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(
      updateDoc(doc(db, "popis/popi-a"), { organizacao_id: "org-b", updated_at: now })
    );
  });

  await check("T20 update POPI mantém organizacao_id → ok", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      updateDoc(doc(db, "popis/popi-a"), {
        title: "Atualizado",
        organizacao_id: "org-a",
        secretaria_id: "sec-a",
        updated_at: now,
      })
    );
  });

  await check("T21 update secretaria muda organizacao_id → negado", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertFails(
      updateDoc(doc(db, "secretarias/sec-a"), {
        organizacao_id: "org-b",
        name: "sec-a",
        official_name: "sec-a",
        acronym: "SEC",
        active: true,
        id: "sec-a",
      })
    );
  });

  await check("T22 dono atualiza ultima_organizacao_id", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      updateDoc(doc(db, "users/user-a"), {
        ultima_organizacao_id: "org-a",
        updated_at: now,
        email: "user-a@example.com",
        display_name: "user-a",
        photo_url: null,
        role: "usuario",
        secretaria_ids: ["sec-a"],
        active: true,
        uid: "user-a",
        created_at: now,
      })
    );
  });

  await check("T28 admin global move POPI para outra org (secretaria da dest)", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertSucceeds(
      updateDoc(doc(db, "popis/popi-a"), {
        organizacao_id: "org-b",
        secretaria_id: "sec-b",
        secretaria_name: "sec-b",
        updated_at: now,
      })
    );
    // Restaura para não quebrar testes seguintes
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), "popis/popi-a"),
        popi("popi-a", "sec-a", "user-a", "org-a")
      );
    });
  });

  await check("T28b admin global NÃO move POPI com secretaria de outra org", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertFails(
      updateDoc(doc(db, "popis/popi-a"), {
        organizacao_id: "org-b",
        secretaria_id: "sec-a", // sec-a pertence a org-a
        updated_at: now,
      })
    );
  });

  console.log("\n== Fase B — isolamento estrito ==");

  await check("T23 usuário A lê POPI da própria org/secretaria", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(getDoc(doc(db, "popis/popi-a")));
  });

  await check("T24 usuário A NÃO lê POPI da org B", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(getDoc(doc(db, "popis/popi-b")));
  });

  await check("T29 admin org lista popis só com filtro organizacao_id", async () => {
    const db = env.authenticatedContext("admin-org-a").firestore();
    const snap = await assertSucceeds(
      getDocs(query(collection(db, "popis"), where("organizacao_id", "==", "org-a")))
    );
    if (snap.empty) throw new Error("esperava ao menos 1 POPI em org-a");
  });

  await check("T29b usuário lista popis com org + secretaria_id", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    const snap = await assertSucceeds(
      getDocs(
        query(
          collection(db, "popis"),
          where("organizacao_id", "==", "org-a"),
          where("secretaria_id", "in", ["sec-a"])
        )
      )
    );
    if (snap.empty) throw new Error("esperava POPI sec-a");
  });

  await check("T30 list popis SEM filtro organizacao_id → negado", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(getDocs(collection(db, "popis")));
  });

  await check("T31 list popis com filtro de org alheia → negado", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(
      getDocs(query(collection(db, "popis"), where("organizacao_id", "==", "org-b")))
    );
  });

  await check("T32 list secretarias isoladas por org", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    const ok = await assertSucceeds(
      getDocs(query(collection(db, "secretarias"), where("organizacao_id", "==", "org-a")))
    );
    if (ok.empty) throw new Error("esperava secretaria org-a");
    await assertFails(getDocs(collection(db, "secretarias")));
    await assertFails(
      getDocs(query(collection(db, "secretarias"), where("organizacao_id", "==", "org-b")))
    );
  });

  await check("T33 criar POPI org A com secretaria da org B → negado", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(
      setDoc(
        doc(db, "popis/popi-cross"),
        popi("popi-cross", "sec-b", "user-a", "org-a")
      )
    );
  });

  await check("T34 usuário A lê intelligence da própria org", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(getDoc(doc(db, "popi_intelligence/popi-a")));
  });

  await check("T35 usuário B NÃO lê intelligence da org A", async () => {
    const db = env.authenticatedContext("user-b").firestore();
    await assertFails(getDoc(doc(db, "popi_intelligence/popi-a")));
  });

  await check("T36 usuário B NÃO lê diagnóstico da org A", async () => {
    const db = env.authenticatedContext("user-b").firestore();
    await assertFails(getDoc(doc(db, "kg_diagnostics/diag-a")));
  });

  await check("T37 list kg_diagnostics sem filtro → negado", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(getDocs(collection(db, "kg_diagnostics")));
  });

  await check("T38 admin org A NÃO edita prompts globais", async () => {
    const db = env.authenticatedContext("admin-org-a").firestore();
    await assertFails(
      setDoc(doc(db, "settings/prompts"), { system: "hack" })
    );
  });

  await check("T39 admin org A NÃO altera membros da org B", async () => {
    const db = env.authenticatedContext("admin-org-a").firestore();
    await assertFails(
      setDoc(
        doc(db, "organizacoes/org-b/membros/intruso"),
        membro("intruso", "org-b", "usuario", ["sec-b"])
      )
    );
  });

  await check("T27 pendente não lê organização", async () => {
    const db = env.authenticatedContext("pending").firestore();
    await assertFails(getDoc(doc(db, "organizacoes/org-a")));
  });

  await check("T40 subcoleção inputs segue org do pai", async () => {
    const dbA = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      setDoc(doc(dbA, "popis/popi-a/inputs/current"), {
        routine_name: "Rotina A",
      })
    );
    const dbB = env.authenticatedContext("user-b").firestore();
    await assertFails(getDoc(doc(dbB, "popis/popi-a/inputs/current")));
  });


  // --- Separação Empresa x Prefeitura de São José dos Campos ---
  const EMP = "org-empresa-teste";
  const PMSJC = "org-prefeitura-sjc";
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/user-emp"), profile("user-emp", "usuario", { secretarias: ["sec-emp"] }));
    await setDoc(doc(db, "users/user-pmsjc"), profile("user-pmsjc", "usuario", { secretarias: ["sec-pmsjc"] }));
    await setDoc(doc(db, "users/admin-emp"), profile("admin-emp", "usuario"));
    await setDoc(doc(db, "organizacoes/" + EMP), { ...org(EMP, "admin-global"), nome: "Empresa", tipo: "empresa" });
    await setDoc(doc(db, "organizacoes/" + PMSJC), { ...org(PMSJC, "admin-global"), nome: "Prefeitura de São José dos Campos" });
    await setDoc(doc(db, "organizacoes/" + EMP + "/membros/user-emp"), membro("user-emp", EMP, "usuario", ["sec-emp"]));
    await setDoc(doc(db, "organizacoes/" + EMP + "/membros/admin-emp"), membro("admin-emp", EMP, "admin"));
    await setDoc(doc(db, "organizacoes/" + PMSJC + "/membros/user-pmsjc"), membro("user-pmsjc", PMSJC, "usuario", ["sec-pmsjc"]));
    await setDoc(doc(db, "secretarias/sec-emp"), secretaria("sec-emp", EMP));
    await setDoc(doc(db, "secretarias/sec-pmsjc"), secretaria("sec-pmsjc", PMSJC));
    await setDoc(doc(db, "popis/popi-emp"), popi("popi-emp", "sec-emp", "user-emp", EMP));
    await setDoc(doc(db, "popis/popi-pmsjc"), popi("popi-pmsjc", "sec-pmsjc", "user-pmsjc", PMSJC));
    await setDoc(doc(db, "popi_intelligence/popi-emp"), { popi_id: "popi-emp", secretaria_id: "sec-emp", organizacao_id: EMP, entities: [{ name: "Sistema SEI" }] });
    await setDoc(doc(db, "popi_intelligence/popi-pmsjc"), { popi_id: "popi-pmsjc", secretaria_id: "sec-pmsjc", organizacao_id: PMSJC, entities: [{ name: "Sistema SEI" }] });
    for (const [coll, id, orgId, sec] of [
      ["kg_entity_resolutions", "res", PMSJC, "sec-pmsjc"],
      ["kg_cross_relations", "rel", PMSJC, "sec-pmsjc"],
      ["kg_diagnostics", "diag", PMSJC, "sec-pmsjc"],
      ["kg_validations", "val", PMSJC, "sec-pmsjc"],
      ["kg_runs", "run", PMSJC, "sec-pmsjc"],
    ] as const) {
      await setDoc(doc(db, coll + "/" + id + "-pmsjc"), {
        id: id + "-pmsjc",
        scope_key: sec,
        secretaria_ids: [sec],
        organizacao_id: orgId,
        source_popi_ids: ["popi-pmsjc"],
        canonical_name: "Sistema SEI",
      });
    }
  });

  const kgRel = (id: string, orgId: string, sec: string, sources: string[]) => ({
    id,
    source_canonical_key: "sistema_sei",
    target_canonical_key: "sistema_sei",
    relation_type: "related",
    scope_key: sec,
    secretaria_ids: [sec],
    organizacao_id: orgId,
    source_popi_ids: sources,
  });

  await check("S01 usuário da Empresa lê POPI da Empresa", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertSucceeds(getDoc(doc(db, "popis/popi-emp")));
  });
  await check("S02 usuário da Empresa NÃO lê POPI da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(db, "popis/popi-pmsjc")));
  });
  await check("S03 usuário da Prefeitura NÃO lê POPI da Empresa", async () => {
    const db = env.authenticatedContext("user-pmsjc").firestore();
    await assertFails(getDoc(doc(db, "popis/popi-emp")));
  });
  await check("S04 usuário da Empresa NÃO lista POPIs da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDocs(query(collection(db, "popis"), where("organizacao_id", "==", PMSJC), where("secretaria_id", "==", "sec-pmsjc"))));
    await assertFails(getDocs(query(collection(db, "popis"), where("organizacao_id", "==", PMSJC))));
    await assertFails(getDocs(collection(db, "popis")));
  });
  await check("S05 usuário da Empresa NÃO lê secretaria nem organização da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(db, "secretarias/sec-pmsjc")));
    await assertFails(getDoc(doc(db, "organizacoes/" + PMSJC)));
    await assertFails(getDocs(query(collection(db, "secretarias"), where("organizacao_id", "==", PMSJC))));
  });
  await check("S06 usuário da Empresa NÃO lê intelligence nem kg_* da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(db, "popi_intelligence/popi-pmsjc")));
    for (const [coll, id] of [["kg_entity_resolutions", "res"], ["kg_cross_relations", "rel"], ["kg_diagnostics", "diag"], ["kg_validations", "val"], ["kg_runs", "run"]]) {
      await assertFails(getDoc(doc(db, coll + "/" + id + "-pmsjc")));
      await assertFails(getDocs(query(collection(db, coll), where("organizacao_id", "==", PMSJC))));
      await assertFails(getDocs(collection(db, coll)));
    }
  });
  await check("S07 usuário da Empresa NÃO grava POPI na Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(setDoc(doc(db, "popis/popi-invasao"), popi("popi-invasao", "sec-pmsjc", "user-emp", PMSJC)));
    await assertFails(updateDoc(doc(db, "popis/popi-pmsjc"), { title: "alterado" }));
  });
  await check("S08 usuário da Empresa NÃO grava intelligence no POPI da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(setDoc(doc(db, "popi_intelligence/popi-pmsjc"), { popi_id: "popi-pmsjc", secretaria_id: "sec-pmsjc", organizacao_id: PMSJC, entities: [] }));
    await assertFails(setDoc(doc(db, "popi_intelligence/popi-emp"), { popi_id: "popi-emp", secretaria_id: "sec-emp", organizacao_id: PMSJC, entities: [] }));
  });
  await check("S09 relação carimbada com a Prefeitura ou com secretaria da Prefeitura é recusada", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertSucceeds(setDoc(doc(db, "kg_cross_relations/rel-emp-ok"), kgRel("rel-emp-ok", EMP, "sec-emp", ["popi-emp"])));
    // A relação carimbada com a Prefeitura é recusada; uma relação da própria
    // Empresa que cite um id da Prefeitura não expõe o POPI alheio (leitura negada em S02)
    // e o grafo descarta a ligação (teste unitário de isolamento).
    await assertFails(setDoc(doc(db, "kg_cross_relations/rel-cruzada"), kgRel("rel-cruzada", PMSJC, "sec-pmsjc", ["popi-emp", "popi-pmsjc"])));
    await assertFails(setDoc(doc(db, "kg_cross_relations/rel-cruzada-sec"), kgRel("rel-cruzada-sec", EMP, "sec-pmsjc", ["popi-emp"])));
  });
  await check("S10 resolução, diagnóstico, validação e execução gravados na Prefeitura, ou sem organização, são recusados", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    const base = { scope_key: "sec-emp", secretaria_ids: ["sec-emp"], organizacao_id: EMP };
    await assertFails(setDoc(doc(db, "kg_entity_resolutions/res-cruzada"), { ...base, organizacao_id: PMSJC, id: "res-cruzada", source_popi_ids: ["popi-pmsjc"] }));
    await assertFails(setDoc(doc(db, "kg_diagnostics/diag-cruzada"), { ...base, organizacao_id: PMSJC, id: "diag-cruzada", source_popi_ids: ["popi-emp", "popi-pmsjc"] }));
    await assertFails(setDoc(doc(db, "kg_validations/val-cruzada"), { ...base, organizacao_id: PMSJC, id: "val-cruzada", validated_by: "user-emp", source_popi_ids: ["popi-pmsjc"] }));
    await assertFails(setDoc(doc(db, "kg_runs/run-cruzada"), { ...base, organizacao_id: PMSJC, id: "run-cruzada", triggered_by: "user-emp", popi_ids: ["popi-emp", "popi-pmsjc"] }));
    await assertFails(setDoc(doc(db, "kg_diagnostics/diag-sem-org"), { scope_key: "sec-emp", secretaria_ids: ["sec-emp"], id: "diag-sem-org", source_popi_ids: ["popi-emp"] }));
    await assertSucceeds(setDoc(doc(db, "kg_diagnostics/diag-emp-ok"), { ...base, id: "diag-emp-ok", source_popi_ids: ["popi-emp"] }));
  });
  await check("S11 usuário da Empresa NÃO altera relação da Prefeitura para apontar a própria org", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(updateDoc(doc(db, "kg_cross_relations/rel-pmsjc"), { organizacao_id: EMP, secretaria_ids: ["sec-emp"] }));
  });
  await check("S12 admin da Empresa NÃO lê nem grava dados da Prefeitura", async () => {
    const db = env.authenticatedContext("admin-emp").firestore();
    await assertFails(getDoc(doc(db, "popis/popi-pmsjc")));
    await assertFails(getDocs(query(collection(db, "popis"), where("organizacao_id", "==", PMSJC))));
    await assertFails(setDoc(doc(db, "secretarias/sec-invasao"), secretaria("sec-invasao", PMSJC)));
    await assertFails(setDoc(doc(db, "organizacoes/" + PMSJC + "/membros/user-emp"), membro("user-emp", PMSJC, "admin")));
  });
  await check("S13 admin global lê as duas organizações (uma de cada vez na interface)", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    await assertSucceeds(getDoc(doc(db, "popis/popi-emp")));
    await assertSucceeds(getDoc(doc(db, "popis/popi-pmsjc")));
  });
  await check("S14 usuário da Empresa NÃO lê membros da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(db, "organizacoes/" + PMSJC + "/membros/user-pmsjc")));
    await assertFails(getDocs(collection(db, "organizacoes/" + PMSJC + "/membros")));
  });


  // --- Legado sem organização + Kamilla (admin Prefeitura) + Generator ---
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/kamilla"), {
      ...profile("kamilla", "usuario"),
      email: "kamilla.ar.ferreira@gmail.com",
      display_name: "Kamilla Ferreira",
      ultima_organizacao_id: PMSJC,
    });
    await setDoc(doc(db, "organizacoes/" + PMSJC + "/membros/kamilla"), membro("kamilla", PMSJC, "admin", []));
    // Secretaria e POPI legados SEM organizacao_id
    await setDoc(doc(db, "secretarias/sec-legado"), {
      id: "sec-legado",
      name: "Controladoria",
      official_name: "Controladoria Geral",
      acronym: "CGM",
      active: true,
      created_at: now,
      updated_at: now,
    });
    const legado = popi("popi-legado", "sec-legado", "kamilla", PMSJC);
    delete (legado as { organizacao_id?: string }).organizacao_id;
    await setDoc(doc(db, "popis/popi-legado"), legado);
    await setDoc(doc(db, "popi_intelligence/popi-legado"), {
      popi_id: "popi-legado",
      secretaria_id: "sec-legado",
      entities: [],
    });
  });

  await check("L01 Kamilla lê POPI legado sem organizacao_id", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    await assertSucceeds(getDoc(doc(db, "popis/popi-legado")));
    await assertSucceeds(getDoc(doc(db, "secretarias/sec-legado")));
  });
  await check("L02 usuário da Empresa NÃO lê POPI legado da Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(db, "popis/popi-legado")));
    await assertFails(getDoc(doc(db, "secretarias/sec-legado")));
  });
  await check("L03 Kamilla atualiza POPI legado sem organizacao_id (Generator)", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    const legado = popi("popi-legado", "sec-legado", "kamilla", PMSJC);
    delete (legado as { organizacao_id?: string }).organizacao_id;
    await assertSucceeds(updateDoc(doc(db, "popis/popi-legado"), { ...legado, title: "Atualizado pela Kamilla", updated_at: now }));
  });
  await check("L04 Kamilla grava POPI carimbando organizacao_id da Prefeitura", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    await assertSucceeds(updateDoc(doc(db, "popis/popi-legado"), { ...popi("popi-legado", "sec-legado", "kamilla", PMSJC), title: "Com org" }));
  });
  await check("L05 usuário da Empresa NÃO cria POPI na Prefeitura", async () => {
    const db = env.authenticatedContext("user-emp").firestore();
    await assertFails(setDoc(doc(db, "popis/popi-invasao-2"), popi("popi-invasao-2", "sec-pmsjc", "user-emp", PMSJC)));
    await assertFails(setDoc(doc(db, "popis/popi-invasao-3"), popi("popi-invasao-3", "sec-legado", "user-emp", PMSJC)));
  });
  await check("L06 create sem organizacao_id é tratado como Prefeitura", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    const novo = popi("popi-novo-legado", "sec-legado", "kamilla", PMSJC);
    delete (novo as { organizacao_id?: string }).organizacao_id;
    await assertSucceeds(setDoc(doc(db, "popis/popi-novo-legado"), novo));
    const dbEmp = env.authenticatedContext("user-emp").firestore();
    await assertFails(getDoc(doc(dbEmp, "popis/popi-novo-legado")));
  });
  await check("L07 dados migrados da Prefeitura continuam acessíveis à Kamilla", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    await assertSucceeds(getDoc(doc(db, "popis/popi-pmsjc")));
    await assertSucceeds(updateDoc(doc(db, "popis/popi-pmsjc"), { title: "Migrado ok", updated_at: now }));
  });

  // --- Admin global: listar tudo (inclusive legado sem organizacao_id) ---
  // Firestore não casa documento SEM o campo com `where("organizacao_id", "==", X)`;
  // por isso o app lista a coleção inteira como admin global e filtra no cliente.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "secretarias/sec-g-legado"), {
      id: "sec-g-legado",
      name: "Secretaria antiga",
      official_name: "Secretaria antiga",
      acronym: "SA",
      active: true,
      created_at: now,
      updated_at: now,
    });
    const gLegado = popi("popi-g-legado", "sec-g-legado", "user-pmsjc", PMSJC);
    delete (gLegado as { organizacao_id?: string }).organizacao_id;
    await setDoc(doc(db, "popis/popi-g-legado"), gLegado);
    await setDoc(doc(db, "popis/popi-g-pmsjc"), popi("popi-g-pmsjc", "sec-pmsjc", "user-pmsjc", PMSJC));
    await setDoc(doc(db, "popis/popi-g-emp"), popi("popi-g-emp", "sec-emp", "user-emp", EMP));
    await setDoc(doc(db, "popi_intelligence/popi-g-legado"), {
      popi_id: "popi-g-legado",
      secretaria_id: "sec-g-legado",
      entities: [],
    });
    await setDoc(doc(db, "kg_runs/run-g-legado"), {
      id: "run-g-legado",
      scope_key: "sec-g-legado",
      secretaria_ids: ["sec-g-legado"],
    });
  });

  // O SDK do emulador tem tipos próprios; em runtime é o mesmo Firestore modular.
  const asAppDb = (fs: unknown) => fs as import("firebase/firestore").Firestore;
  const idsOf = (snap: { docs: { id: string }[] }) => snap.docs.map((d) => d.id);

  await check("G01 admin global lista TODOS os popis sem filtro (legado + Prefeitura + Empresa)", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    const snap = await assertSucceeds(getDocs(collection(db, "popis")));
    const ids = idsOf(snap);
    for (const id of ["popi-g-legado", "popi-g-pmsjc", "popi-g-emp"]) {
      if (!ids.includes(id)) throw new Error(`faltou ${id} na listagem do admin global`);
    }
  });
  await check("G02 admin global lista TODAS as secretarias sem filtro (inclui legado)", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    const snap = await assertSucceeds(getDocs(collection(db, "secretarias")));
    const ids = idsOf(snap);
    for (const id of ["sec-g-legado", "sec-pmsjc", "sec-emp"]) {
      if (!ids.includes(id)) throw new Error(`faltou ${id} na listagem do admin global`);
    }
  });
  await check("G03 filtro organizacao_id == SJC NÃO devolve o popi legado (por isso a listagem inteira)", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    const snap = await assertSucceeds(
      getDocs(query(collection(db, "popis"), where("organizacao_id", "==", PMSJC)))
    );
    const ids = idsOf(snap);
    if (ids.includes("popi-g-legado")) throw new Error("legado não deveria casar com o filtro");
    if (!ids.includes("popi-g-pmsjc")) throw new Error("popi da Prefeitura deveria casar");
    if (ids.includes("popi-g-emp")) throw new Error("Empresa não pode aparecer no filtro da Prefeitura");
  });
  await check("G04 admin global lista só a Empresa com filtro da Empresa", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    const snap = await assertSucceeds(
      getDocs(query(collection(db, "popis"), where("organizacao_id", "==", EMP)))
    );
    const ids = idsOf(snap);
    if (!ids.includes("popi-g-emp")) throw new Error("popi da Empresa deveria aparecer");
    if (ids.includes("popi-g-legado") || ids.includes("popi-g-pmsjc")) {
      throw new Error("Prefeitura/legado não pode aparecer na Empresa");
    }
  });
  await check("G05 admin global lista popi_intelligence e kg_* sem filtro", async () => {
    const db = env.authenticatedContext("admin-global").firestore();
    const intel = await assertSucceeds(getDocs(collection(db, "popi_intelligence")));
    if (!idsOf(intel).includes("popi-g-legado")) throw new Error("faltou intelligence legada");
    const runs = await assertSucceeds(getDocs(collection(db, "kg_runs")));
    if (!idsOf(runs).includes("run-g-legado")) throw new Error("faltou kg_run legado");
  });
  await check("G06 admin da Prefeitura (não global) lista só com filtro; legado exige migração", async () => {
    const db = env.authenticatedContext("kamilla").firestore();
    const snap = await assertSucceeds(
      getDocs(query(collection(db, "popis"), where("organizacao_id", "==", PMSJC)))
    );
    if (idsOf(snap).includes("popi-g-legado")) {
      throw new Error("legado sem campo não deveria casar com o filtro");
    }
  });
  await check("G07 membro comum lista por secretaria: `in` e `==` (fallback sem índice composto)", async () => {
    const db = env.authenticatedContext("user-pmsjc").firestore();
    await assertSucceeds(
      getDocs(
        query(
          collection(db, "popis"),
          where("organizacao_id", "==", PMSJC),
          where("secretaria_id", "in", ["sec-pmsjc"])
        )
      )
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(db, "popis"),
          where("organizacao_id", "==", PMSJC),
          where("secretaria_id", "==", "sec-pmsjc")
        )
      )
    );
    await assertFails(
      getDocs(
        query(
          collection(db, "popis"),
          where("organizacao_id", "==", PMSJC),
          where("secretaria_id", "==", "sec-emp")
        )
      )
    );
  });
  await check("G08 loader do app: admin global na Prefeitura vê legado + Prefeitura, nunca a Empresa", async () => {
    const db = asAppDb(env.authenticatedContext("admin-global").firestore());
    const popis = idsOf({ docs: (await listPopisForOrg(db, "all", PMSJC, { includeLegacy: true })).map((p) => ({ id: p.id })) });
    if (!popis.includes("popi-g-legado") || !popis.includes("popi-g-pmsjc")) {
      throw new Error("faltou legado ou Prefeitura");
    }
    if (popis.includes("popi-g-emp") || popis.includes("popi-emp")) {
      throw new Error("Empresa vazou para a Prefeitura");
    }
    const secs = (await listSecretariasForOrg(db, PMSJC, { includeLegacy: true })).map((x) => x.id);
    if (!secs.includes("sec-g-legado") || !secs.includes("sec-pmsjc")) throw new Error("faltou secretaria");
    if (secs.includes("sec-emp")) throw new Error("secretaria da Empresa vazou");
    const extractions = (await listOrgDocs<{ organizacao_id?: string }>(db, "popi_intelligence", PMSJC, { includeLegacy: true })) as unknown as { popi_id: string }[];
    const intelIds = extractions.map((x) => x.popi_id);
    if (!intelIds.includes("popi-g-legado") || intelIds.includes("popi-emp")) {
      throw new Error("intelligence: legado deve entrar e Empresa não");
    }
  });
  await check("G09 loader do app: admin global na Empresa vê só a Empresa (sem legado)", async () => {
    const db = asAppDb(env.authenticatedContext("admin-global").firestore());
    const popis = (await listPopisForOrg(db, "all", EMP, { includeLegacy: false })).map((p) => p.id);
    if (!popis.includes("popi-g-emp")) throw new Error("faltou popi da Empresa");
    if (popis.some((id) => id.includes("legado") || id.includes("pmsjc"))) {
      throw new Error("Prefeitura/legado vazou para a Empresa");
    }
    const secs = (await listSecretariasForOrg(db, EMP)).map((x) => x.id);
    if (secs.includes("sec-g-legado") || secs.includes("sec-pmsjc")) throw new Error("secretaria vazou");
  });
  await check("G10 loader do app: membro comum usa `in`/`==` por secretaria e não vê outra org", async () => {
    const db = asAppDb(env.authenticatedContext("user-pmsjc").firestore());
    const popis = (await listPopisForOrg(db, ["sec-pmsjc"], PMSJC)).map((p) => p.id);
    if (!popis.includes("popi-g-pmsjc")) throw new Error("faltou popi da secretaria");
    if (popis.includes("popi-g-emp")) throw new Error("Empresa vazou");
  });
  await check("G11 loader do app: includeLegacy sem ser admin global cai para o filtro (sem falhar vazio)", async () => {
    const db = asAppDb(env.authenticatedContext("kamilla").firestore());
    const popis = (await listPopisForOrg(db, "all", PMSJC, { includeLegacy: true })).map((p) => p.id);
    if (!popis.includes("popi-g-pmsjc")) throw new Error("faltou popi da Prefeitura");
    if (popis.includes("popi-g-emp")) throw new Error("Empresa vazou");
  });
  await check("G13 listagem sem filtro de organização é negada a quem não é admin global (inclusive equipe da Prefeitura)", async () => {
    for (const uid of ["kamilla", "user-pmsjc", "admin-emp", "user-emp"]) {
      const db = env.authenticatedContext(uid).firestore();
      for (const col of ["popis", "secretarias", "popi_intelligence", "kg_runs", "kg_diagnostics"]) {
        try {
          await assertFails(getDocs(collection(db, col)));
        } catch {
          throw new Error(`${uid} conseguiu listar ${col} inteira (sem filtro de organização)`);
        }
      }
    }
  });
  await check("G14 listagens COM filtro de organização continuam funcionando para admin e membros", async () => {
    const kamilla = env.authenticatedContext("kamilla").firestore();
    await assertSucceeds(getDocs(query(collection(kamilla, "popis"), where("organizacao_id", "==", PMSJC))));
    await assertSucceeds(getDocs(query(collection(kamilla, "secretarias"), where("organizacao_id", "==", PMSJC))));
    await assertSucceeds(getDocs(query(collection(kamilla, "popi_intelligence"), where("organizacao_id", "==", PMSJC))));
    await assertSucceeds(getDocs(query(collection(kamilla, "kg_runs"), where("organizacao_id", "==", PMSJC), where("scope_key", "in", ["sec-pmsjc"]))));
    await assertFails(getDocs(query(collection(kamilla, "popis"), where("organizacao_id", "==", EMP))));
    await assertFails(getDocs(query(collection(kamilla, "secretarias"), where("organizacao_id", "==", EMP))));
    const emp = env.authenticatedContext("admin-emp").firestore();
    await assertSucceeds(getDocs(query(collection(emp, "popis"), where("organizacao_id", "==", EMP))));
    await assertFails(getDocs(query(collection(emp, "popis"), where("organizacao_id", "==", PMSJC))));
  });
  await check("G12 admin global lista os popis mesmo sem nenhum documento em organizacoes/", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const orgId of [PMSJC, EMP, "org-a", "org-b", "org-nova"]) {
        await deleteDoc(doc(db, "organizacoes/" + orgId));
      }
    });
    const db = env.authenticatedContext("admin-global").firestore();
    const snap = await assertSucceeds(getDocs(collection(db, "popis")));
    if (!idsOf(snap).includes("popi-g-legado")) throw new Error("faltou o legado");
    await assertSucceeds(getDocs(collection(db, "organizacoes")));
  });

  console.log("\n== Editar organização / papel de admin global ==");

  const ED = "org-edit";
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/ag-1"), profile("ag-1", "admin"));
    await setDoc(doc(db, "users/ag-2"), profile("ag-2", "admin"));
    await setDoc(doc(db, "users/ag-pendente"), profile("ag-pendente", "usuario", { active: false }));
    await setDoc(doc(db, "users/org-admin-e"), profile("org-admin-e", "usuario"));
    await setDoc(doc(db, "users/comum-e"), profile("comum-e", "usuario"));
    await setDoc(doc(db, "organizacoes/" + ED), org(ED, "ag-1"));
    await setDoc(doc(db, "organizacoes/" + ED + "/membros/org-admin-e"), membro("org-admin-e", ED, "admin"));
    await setDoc(doc(db, "organizacoes/" + ED + "/membros/comum-e"), membro("comum-e", ED, "usuario"));
  });

  await check("E01 admin global edita nome, nome oficial, sigla e tipo da organização", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertSucceeds(
      setDoc(doc(db, "organizacoes/" + ED), {
        ...org(ED, "ag-1"),
        nome: "Nome novo",
        nome_oficial: "Nome oficial novo",
        sigla: "NN",
        tipo: "empresa",
        updated_at: "2026-02-01T00:00:00.000Z",
      })
    );
    const snap = await getDoc(doc(db, "organizacoes/" + ED));
    if (snap.data()?.nome !== "Nome novo" || snap.data()?.id !== ED) throw new Error("edição não gravou");
  });
  await check("E02 admin global NÃO muda o id da organização", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertFails(updateDoc(doc(db, "organizacoes/" + ED), { id: "outro-id", updated_at: now }));
  });
  await check("E03 admin da organização NÃO edita a organização", async () => {
    const db = env.authenticatedContext("org-admin-e").firestore();
    await assertFails(updateDoc(doc(db, "organizacoes/" + ED), { nome: "Hack", updated_at: now }));
    await assertFails(updateDoc(doc(db, "organizacoes/" + ED), { active: false, updated_at: now }));
  });
  await check("E04 usuário comum NÃO edita a organização", async () => {
    const db = env.authenticatedContext("comum-e").firestore();
    await assertFails(updateDoc(doc(db, "organizacoes/" + ED), { nome: "Hack", updated_at: now }));
  });
  await check("E05 admin global torna outro usuário admin global", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertSucceeds(updateDoc(doc(db, "users/comum-e"), { role: "admin", updated_at: now }));
  });
  await check("E06 admin global remove o papel de outro admin global", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertSucceeds(updateDoc(doc(db, "users/comum-e"), { role: "usuario", updated_at: now }));
  });
  await check("E07 usuário comum NÃO se autopromove a admin global", async () => {
    const db = env.authenticatedContext("comum-e").firestore();
    await assertFails(updateDoc(doc(db, "users/comum-e"), { role: "admin", updated_at: now }));
  });
  await check("E08 admin da organização NÃO se autopromove nem promove outros", async () => {
    const db = env.authenticatedContext("org-admin-e").firestore();
    await assertFails(updateDoc(doc(db, "users/org-admin-e"), { role: "admin", updated_at: now }));
    await assertFails(updateDoc(doc(db, "users/comum-e"), { role: "admin", updated_at: now }));
  });
  await check("E09 usuário pendente NÃO se autopromove", async () => {
    const db = env.authenticatedContext("ag-pendente").firestore();
    await assertFails(updateDoc(doc(db, "users/ag-pendente"), { role: "admin", active: true, updated_at: now }));
  });
  await check("E10 admin global NÃO remove o próprio papel (protege o último admin global)", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertFails(updateDoc(doc(db, "users/ag-1"), { role: "usuario", updated_at: now }));
    await assertFails(updateDoc(doc(db, "users/ag-1"), { active: false, updated_at: now }));
  });
  await check("E11 admin global NÃO apaga o próprio perfil; apaga o de outro", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertFails(deleteDoc(doc(db, "users/ag-1")));
    await assertSucceeds(deleteDoc(doc(db, "users/ag-pendente")));
  });
  await check("E12 com dois admins globais, um remove o outro; o restante não se remove", async () => {
    const db1 = env.authenticatedContext("ag-1").firestore();
    await assertSucceeds(updateDoc(doc(db1, "users/ag-2"), { role: "usuario", updated_at: now }));
    await assertFails(updateDoc(doc(db1, "users/ag-1"), { role: "usuario", updated_at: now }));
    const db2 = env.authenticatedContext("ag-2").firestore();
    await assertFails(updateDoc(doc(db2, "users/ag-1"), { role: "usuario", updated_at: now }));
  });
  await check("E13 admin global ainda edita dados de outros usuários (secretarias, ativo)", async () => {
    const db = env.authenticatedContext("ag-1").firestore();
    await assertSucceeds(updateDoc(doc(db, "users/comum-e"), { active: false, secretaria_ids: [], updated_at: now }));
  });

  console.log("\n== Catálogo de entidades (uma coleção por tipo dentro da organização) ==");

  const entidadeBase = (
    tipo: string,
    id: string,
    orgId: string,
    secretarias: string[],
    extra: Record<string, unknown> = {}
  ) => ({
    id,
    organizacao_id: orgId,
    tipo,
    nome: id.toUpperCase(),
    nome_normalizado: id,
    sigla: null,
    sinonimos: [],
    sinonimos_normalizados: [],
    definicao: "",
    definicao_origem: null,
    validacao: {
      status: "pendente",
      validado_por_uid: null,
      validado_por_nome: null,
      validado_em: null,
      observacao: null,
      origem: null,
    },
    status_registro: "ativo",
    mesclado_em: null,
    possivel_duplicata_de: null,
    popi_ids: ["popi-1"],
    total_popis: 1,
    secretaria_ids: secretarias,
    origem: { popi_id: "popi-1", criado_por: "ia" },
    criado_em: now,
    atualizado_em: now,
    ultimo_uso_em: now,
    versao_schema: 1,
    ...extra,
  });
  const validadaPor = (uid: string) => ({
    status: "validada",
    validado_por_uid: uid,
    validado_por_nome: uid,
    validado_em: now,
    observacao: null,
    origem: "humano",
  });
  const caminho = (orgId: string, tipo: string, id: string) => `organizacoes/${orgId}/${tipo}/${id}`;

  await env.withSecurityRulesDisabled(async (ctx) => {
    const adm = ctx.firestore();
    await setDoc(doc(adm, "users/cat-ga"), profile("cat-ga", "admin"));
    await setDoc(doc(adm, "users/cat-admin"), profile("cat-admin", "usuario"));
    await setDoc(doc(adm, "users/cat-u1"), profile("cat-u1", "usuario", { secretarias: ["cs-1"] }));
    await setDoc(doc(adm, "users/cat-u2"), profile("cat-u2", "usuario", { secretarias: ["cs-2"] }));
    await setDoc(doc(adm, "users/cat-ext"), profile("cat-ext", "usuario", { secretarias: ["cs-9"] }));
    await setDoc(doc(adm, "organizacoes/org-cat"), org("org-cat", "cat-ga"));
    await setDoc(doc(adm, "organizacoes/org-cat2"), org("org-cat2", "cat-ga"));
    await setDoc(doc(adm, "organizacoes/org-cat/membros/cat-admin"), membro("cat-admin", "org-cat", "admin"));
    await setDoc(doc(adm, "organizacoes/org-cat/membros/cat-u1"), membro("cat-u1", "org-cat", "usuario", ["cs-1"]));
    await setDoc(doc(adm, "organizacoes/org-cat/membros/cat-u2"), membro("cat-u2", "org-cat", "usuario", ["cs-2"]));
    await setDoc(doc(adm, "organizacoes/org-cat2/membros/cat-ext"), membro("cat-ext", "org-cat2", "usuario", ["cs-9"]));
    await setDoc(doc(adm, caminho("org-cat", "sistema", "admc")), entidadeBase("sistema", "admc", "org-cat", ["cs-1"]));
    await setDoc(doc(adm, caminho("org-cat", "setor", "financeiro--cs-1")), entidadeBase("setor", "financeiro--cs-1", "org-cat", ["cs-1"]));
    await setDoc(doc(adm, caminho("org-cat", "risco", "atraso--cs-1")), entidadeBase("risco", "atraso--cs-1", "org-cat", ["cs-1"]));
    await setDoc(doc(adm, caminho("org-cat", "risco", "atraso--cs-2")), entidadeBase("risco", "atraso--cs-2", "org-cat", ["cs-2"]));
    await setDoc(doc(adm, caminho("org-cat", "dado", "cpf--cs-1")), entidadeBase("dado", "cpf--cs-1", "org-cat", ["cs-1"]));
    await setDoc(doc(adm, caminho("org-cat2", "sistema", "admc")), entidadeBase("sistema", "admc", "org-cat2", ["cs-9"]));
  });

  const catDb = (uid: string) => env.authenticatedContext(uid).firestore();

  await check("CAT01 tipos visíveis à organização: membro de outra secretaria lê sistema e setor", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "sistema", "admc"))));
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "setor", "financeiro--cs-1"))));
  });
  await check("CAT02 lista de sistemas da organização é aberta aos membros", async () => {
    await assertSucceeds(getDocs(collection(catDb("cat-u2"), "organizacoes/org-cat/sistema")));
    await assertSucceeds(getDocs(collection(catDb("cat-admin"), "organizacoes/org-cat/sistema")));
  });
  await check("CAT03 outra organização NÃO lê, lista, cria nem apaga no catálogo", async () => {
    const ext = catDb("cat-ext");
    await assertFails(getDoc(doc(ext, caminho("org-cat", "sistema", "admc"))));
    await assertFails(getDocs(collection(ext, "organizacoes/org-cat/sistema")));
    await assertFails(
      setDoc(doc(ext, caminho("org-cat", "sistema", "novo")), entidadeBase("sistema", "novo", "org-cat", ["cs-9"]))
    );
    await assertFails(deleteDoc(doc(ext, caminho("org-cat", "sistema", "admc"))));
    await assertSucceeds(getDoc(doc(ext, caminho("org-cat2", "sistema", "admc"))));
  });
  await check("CAT04 risco, controle e dado: só quem acessa a secretaria (ou admin) lê", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "risco", "atraso--cs-1"))));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "atraso--cs-1"))));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "dado", "cpf--cs-1"))));
    await assertSucceeds(getDoc(doc(catDb("cat-admin"), caminho("org-cat", "risco", "atraso--cs-1"))));
    await assertSucceeds(getDoc(doc(catDb("cat-ga"), caminho("org-cat", "dado", "cpf--cs-1"))));
  });
  await check("CAT05 listagem de risco: sem filtro por secretaria só o admin", async () => {
    await assertFails(getDocs(collection(catDb("cat-u1"), "organizacoes/org-cat/risco")));
    await assertSucceeds(getDocs(collection(catDb("cat-admin"), "organizacoes/org-cat/risco")));
    await assertSucceeds(
      getDocs(
        query(
          collection(catDb("cat-u1"), "organizacoes/org-cat/risco"),
          where("secretaria_ids", "array-contains", "cs-1")
        )
      )
    );
  });
  await check("CAT06 listagem de risco filtrada por secretaria que a pessoa NÃO acessa é negada", async () => {
    await assertFails(
      getDocs(
        query(
          collection(catDb("cat-u1"), "organizacoes/org-cat/risco"),
          where("secretaria_ids", "array-contains", "cs-2")
        )
      )
    );
  });
  await check("CAT07 membro cria entidade pendente da própria secretaria", async () => {
    await assertSucceeds(
      setDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "sei")), entidadeBase("sistema", "sei", "org-cat", ["cs-1"]))
    );
  });
  await check("CAT08 criação recusada: já validada, secretaria alheia, org ou tipo trocados, id inválido", async () => {
    const u1 = catDb("cat-u1");
    await assertFails(
      setDoc(
        doc(u1, caminho("org-cat", "sistema", "v1")),
        entidadeBase("sistema", "v1", "org-cat", ["cs-1"], { validacao: validadaPor("cat-u1") })
      )
    );
    await assertFails(
      setDoc(doc(u1, caminho("org-cat", "sistema", "v2")), entidadeBase("sistema", "v2", "org-cat", ["cs-2"]))
    );
    await assertFails(
      setDoc(doc(u1, caminho("org-cat", "sistema", "v3")), entidadeBase("sistema", "v3", "org-cat2", ["cs-1"]))
    );
    await assertFails(
      setDoc(doc(u1, caminho("org-cat", "sistema", "v4")), entidadeBase("setor", "v4", "org-cat", ["cs-1"]))
    );
    await assertFails(
      setDoc(doc(u1, caminho("org-cat", "sistema", "id com espaco")), entidadeBase("sistema", "id com espaco", "org-cat", ["cs-1"]))
    );
    await assertFails(
      setDoc(doc(u1, caminho("org-cat", "inventado", "x1")), entidadeBase("inventado", "x1", "org-cat", ["cs-1"]))
    );
  });
  await check("CAT09 quem acessa a secretaria valida com o próprio nome; em nome de outro, não", async () => {
    const u1 = catDb("cat-u1");
    await assertFails(
      updateDoc(doc(u1, caminho("org-cat", "sistema", "admc")), { validacao: validadaPor("cat-admin"), atualizado_em: now })
    );
    await assertSucceeds(
      updateDoc(doc(u1, caminho("org-cat", "sistema", "admc")), { validacao: validadaPor("cat-u1"), atualizado_em: now })
    );
  });
  await check("CAT10 membro de outra secretaria NÃO valida nem edita a definição", async () => {
    const u2 = catDb("cat-u2");
    await assertFails(
      updateDoc(doc(u2, caminho("org-cat", "setor", "financeiro--cs-1")), { validacao: validadaPor("cat-u2"), atualizado_em: now })
    );
    await assertFails(
      updateDoc(doc(u2, caminho("org-cat", "setor", "financeiro--cs-1")), { definicao: "texto", atualizado_em: now })
    );
  });
  await check("CAT11 quem valida edita a definição, mas não o nome nem o id", async () => {
    const u1 = catDb("cat-u1");
    await assertSucceeds(
      updateDoc(doc(u1, caminho("org-cat", "setor", "financeiro--cs-1")), {
        definicao: "Cuida das contas da secretaria.",
        definicao_origem: "humano",
        atualizado_em: now,
      })
    );
    await assertFails(
      updateDoc(doc(u1, caminho("org-cat", "setor", "financeiro--cs-1")), { nome: "Outro nome", atualizado_em: now })
    );
  });
  await check("CAT12 admin da organização valida qualquer entidade e edita o nome", async () => {
    const adminDb = catDb("cat-admin");
    await assertSucceeds(
      updateDoc(doc(adminDb, caminho("org-cat", "risco", "atraso--cs-2")), { validacao: validadaPor("cat-admin"), atualizado_em: now })
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, caminho("org-cat", "sistema", "sei")), { nome: "SEI", atualizado_em: now })
    );
  });
  await check("CAT13 ninguém troca id, organização ou tipo (nem o admin)", async () => {
    const adminDb = catDb("cat-admin");
    await assertFails(
      updateDoc(doc(adminDb, caminho("org-cat", "sistema", "sei")), { organizacao_id: "org-cat2" })
    );
    await assertFails(updateDoc(doc(adminDb, caminho("org-cat", "sistema", "sei")), { tipo: "setor" }));
    await assertFails(updateDoc(doc(adminDb, caminho("org-cat", "sistema", "sei")), { id: "outro" }));
  });
  await check("CAT14 registro de uso: membro acrescenta POPI, sinônimo e a própria secretaria", async () => {
    const u2 = catDb("cat-u2");
    await assertSucceeds(
      updateDoc(doc(u2, caminho("org-cat", "sistema", "sei")), {
        popi_ids: ["popi-1", "popi-2"],
        total_popis: 2,
        secretaria_ids: ["cs-1", "cs-2"],
        sinonimos: ["Sistema SEI"],
        sinonimos_normalizados: ["sei"],
        ultimo_uso_em: now,
        atualizado_em: now,
      })
    );
  });
  await check("CAT15 registro de uso NÃO adiciona secretaria alheia nem remove secretarias", async () => {
    const u2 = catDb("cat-u2");
    await assertFails(
      updateDoc(doc(u2, caminho("org-cat", "sistema", "sei")), { secretaria_ids: ["cs-1", "cs-2", "cs-7"] })
    );
    await assertFails(updateDoc(doc(u2, caminho("org-cat", "sistema", "sei")), { secretaria_ids: ["cs-2"] }));
  });
  await check("CAT16 registro de uso NÃO muda validação nem definição", async () => {
    const u2 = catDb("cat-u2");
    await assertFails(
      updateDoc(doc(u2, caminho("org-cat", "sistema", "admc")), { validacao: validadaPor("cat-u2") })
    );
    await assertFails(updateDoc(doc(u2, caminho("org-cat", "sistema", "admc")), { definicao: "x" }));
  });
  await check("CAT17 usuário de outra secretaria NÃO registra uso em risco restrito", async () => {
    await assertFails(
      updateDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "atraso--cs-1")), {
        popi_ids: ["popi-1", "popi-9"],
        total_popis: 2,
      })
    );
  });
  await check("CAT18 procedimento: POPI aprovado nasce validado; rascunho nasce pendente", async () => {
    const u1 = catDb("cat-u1");
    await assertSucceeds(
      setDoc(
        doc(u1, caminho("org-cat", "procedimento", "popi-aprovado")),
        entidadeBase("procedimento", "popi-aprovado", "org-cat", ["cs-1"], {
          status_popi: "aprovado",
          validacao: { ...validadaPor("cat-u1"), validado_por_uid: null, origem: "aprovacao_popi" },
        })
      )
    );
    await assertSucceeds(
      setDoc(
        doc(u1, caminho("org-cat", "procedimento", "popi-rascunho")),
        entidadeBase("procedimento", "popi-rascunho", "org-cat", ["cs-1"], { status_popi: "rascunho" })
      )
    );
  });
  await check("CAT19 procedimento NÃO é validado à mão: rascunho com validação é recusado", async () => {
    const u1 = catDb("cat-u1");
    await assertFails(
      updateDoc(doc(u1, caminho("org-cat", "procedimento", "popi-rascunho")), { validacao: validadaPor("cat-u1") })
    );
    await assertFails(
      setDoc(
        doc(u1, caminho("org-cat", "procedimento", "popi-falso")),
        entidadeBase("procedimento", "popi-falso", "org-cat", ["cs-1"], {
          status_popi: "rascunho",
          validacao: validadaPor("cat-u1"),
        })
      )
    );
  });
  await check("CAT20 procedimento acompanha o status do POPI ao ser reanalisado", async () => {
    await assertSucceeds(
      updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "procedimento", "popi-rascunho")), {
        status_popi: "aprovado",
        validacao: { ...validadaPor("cat-u1"), validado_por_uid: null, origem: "aprovacao_popi" },
        atualizado_em: now,
      })
    );
  });
  await check("CAT20b membro de outra secretaria NÃO mexe no espelho do POPI alheio", async () => {
    await assertFails(
      updateDoc(doc(catDb("cat-u2"), caminho("org-cat", "procedimento", "popi-aprovado")), {
        titulo: "Título alterado",
        atualizado_em: now,
      })
    );
  });
  await check("CAT21 só admin da organização apaga", async () => {
    await assertFails(deleteDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "sei"))));
    await assertSucceeds(deleteDoc(doc(catDb("cat-admin"), caminho("org-cat", "sistema", "sei"))));
  });
  await check("CAT22 admin global acessa o catálogo de qualquer organização", async () => {
    const ga = catDb("cat-ga");
    await assertSucceeds(getDocs(collection(ga, "organizacoes/org-cat2/sistema")));
    await assertSucceeds(getDocs(collection(ga, "organizacoes/org-cat/risco")));
  });
  await check("CAT23 sem login não lê nada do catálogo", async () => {
    const anon = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, caminho("org-cat", "sistema", "admc"))));
  });
  await check("CAT24 membros da organização continuam funcionando (regra de membros intacta)", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), "organizacoes/org-cat/membros/cat-u1")));
    await assertFails(getDoc(doc(catDb("cat-u1"), "organizacoes/org-cat/membros/cat-u2")));
  });

  // Gravações reais da análise (mesmo plano usado pelo app) contra as regras.
  const intelCat = (popiId: string, secretariaId: string, status = "aprovado", hash = "h1") => ({
    popi_id: popiId,
    secretaria_id: secretariaId,
    secretaria_name: secretariaId,
    organizacao_id: "org-cat",
    department: "Compras",
    division: "",
    report_number: `${popiId}/2026`,
    popi_title: `Procedimento ${popiId}`,
    popi_status: status,
    source_hash: hash,
    popi_updated_at: now,
    popi_version_count: 1,
    analyzed_at: now,
    analyzed_by: "x",
    model_used: "m",
    summary_digest: "Resumo",
    entities: [
      { local_id: "1", normalized_key: "k1", name: "Sistema SEI", entity_type: "sistema", description: "Sistema de processos.", confidence: 0.9, evidences: [] },
      { local_id: "2", normalized_key: "k2", name: "Financeiro", entity_type: "setor", description: "Setor de contas.", confidence: 0.9, evidences: [] },
      { local_id: "3", normalized_key: "k3", name: "Atraso de prazo", entity_type: "risco", description: "Perder o prazo.", confidence: 0.9, evidences: [] },
      { local_id: "4", normalized_key: "k4", name: "Protocolo", entity_type: "entrada_saida", subtype: "entrada", description: "Protocolo recebido.", confidence: 0.9, evidences: [] },
    ],
    relations: [],
    improvement_signals: [],
  });
  const sincronizar = async (uid: string, intel: ReturnType<typeof intelCat>) => {
    const dbU = catDb(uid);
    for (const entrada of entradasDoPopi(intel as never)) {
      const ref = doc(dbU, caminho("org-cat", entrada.tipo, entrada.id));
      await runTransaction(dbU, async (tx) => {
        const snap = await tx.get(ref);
        const plano = planejarGravacaoCatalogo(snap.exists() ? (snap.data() as never) : null, entrada, {
          organizacaoId: "org-cat",
          uid,
          agoraIso: now,
        });
        if (plano.acao === "criar") tx.set(ref, plano.dados as never);
        else if (plano.acao === "atualizar") tx.update(ref, plano.campos);
      });
    }
  };

  await check("CAT25 análise de um POPI grava o catálogo inteiro com o que o app monta", async () => {
    await sincronizar("cat-u1", intelCat("analise-1", "cs-1"));
    const snap = await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "sei"))));
    if (!snap.exists() || snap.data().validacao.status !== "pendente") throw new Error("sistema não criado como pendente");
    const proc = await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "procedimento", "analise-1"))));
    if (!proc.exists() || proc.data().validacao.status !== "validada") throw new Error("POPI aprovado deveria ser validado");
  });
  await check("CAT26 reanálise e análise por outra secretaria somam POPI e secretaria; setor e risco ficam separados", async () => {
    await sincronizar("cat-u1", intelCat("analise-1", "cs-1", "rascunho", "h2"));
    await sincronizar("cat-u2", intelCat("analise-2", "cs-2"));
    const sistema = await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "sistema", "sei"))));
    const dados = sistema.data()!;
    if (dados.total_popis !== 2 || dados.secretaria_ids.length !== 2) throw new Error("uso não somado");
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "setor", "financeiro--cs-2"))));
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "setor", "financeiro--cs-1"))));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "atraso-de-prazo--cs-1"))));
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "atraso-de-prazo--cs-2"))));
    const proc = await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "procedimento", "analise-1"))));
    if (proc.data()!.validacao.status !== "pendente") throw new Error("POPI em rascunho deveria voltar a pendente");
  });
  await check("CAT27 a análise de uma secretaria não grava entidade em nome de outra", async () => {
    await assertFails(sincronizar("cat-u2", intelCat("analise-3", "cs-1")));
  });

  await check("CAT28 consultar entidade inexistente: membro pode; outra organização e anônimo não", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "nao-existe"))));
    await assertFails(getDoc(doc(catDb("cat-ext"), caminho("org-cat", "sistema", "nao-existe"))));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), caminho("org-cat", "sistema", "nao-existe"))));
  });

  console.log("\n== Catálogo: validação na tela ==");
  const quem = (uid: string) => ({ uid, nome: `Pessoa ${uid}` });

  await check("CAT29 rejeitar com motivo e voltar a pendente: quem acessa a secretaria faz, com o próprio nome", async () => {
    const u1 = catDb("cat-u1");
    const ref = doc(u1, caminho("org-cat", "setor", "financeiro--cs-1"));
    await assertSucceeds(
      updateDoc(ref, { validacao: montarValidacao("rejeitar", quem("cat-u1"), now, "Setor não existe mais"), atualizado_em: now })
    );
    const lido = (await getDoc(ref)).data()!;
    if (lido.validacao.status !== "rejeitada" || lido.validacao.validado_por_uid !== "cat-u1" || !lido.validacao.observacao) {
      throw new Error("rejeição sem quem/quando/motivo");
    }
    await assertSucceeds(updateDoc(ref, { validacao: montarValidacao("pendente", quem("cat-u1"), now), atualizado_em: now }));
    await assertFails(
      updateDoc(ref, { validacao: montarValidacao("rejeitar", quem("cat-admin"), now), atualizado_em: now })
    );
  });

  await check("CAT30 validação mal formada é recusada (campo extra, motivo enorme, sem data)", async () => {
    const ref = doc(catDb("cat-u1"), caminho("org-cat", "setor", "financeiro--cs-1"));
    const ok = montarValidacao("validar", quem("cat-u1"), now);
    await assertFails(updateDoc(ref, { validacao: { ...ok, aprovado_por_ia: true }, atualizado_em: now }));
    await assertFails(updateDoc(ref, { validacao: { ...ok, observacao: "x".repeat(501) }, atualizado_em: now }));
    await assertFails(updateDoc(ref, { validacao: { ...ok, validado_em: null }, atualizado_em: now }));
    await assertFails(updateDoc(ref, { validacao: { ...ok, origem: "ia" }, atualizado_em: now }));
  });

  await check("CAT31 validação em lote: tudo ou nada; membro só nas entidades da própria secretaria", async () => {
    const u1 = catDb("cat-u1");
    const val = montarValidacao("validar", quem("cat-u1"), now);
    const lote = writeBatch(u1);
    lote.update(doc(u1, caminho("org-cat", "setor", "financeiro--cs-1")), { validacao: val, atualizado_em: now });
    lote.update(doc(u1, caminho("org-cat", "dado", "cpf--cs-1")), { validacao: val, atualizado_em: now });
    await assertSucceeds(lote.commit());

    const loteRuim = writeBatch(u1);
    loteRuim.update(doc(u1, caminho("org-cat", "entrada_saida", "protocolo")), { validacao: val, atualizado_em: now });
    loteRuim.update(doc(u1, caminho("org-cat", "risco", "atraso--cs-2")), { validacao: val, atualizado_em: now });
    await assertFails(loteRuim.commit());
    const protocolo = (await getDoc(doc(catDb("cat-admin"), caminho("org-cat", "entrada_saida", "protocolo")))).data()!;
    if (protocolo.validacao.status !== "pendente") {
      throw new Error("lote recusado não pode gravar parte");
    }
  });

  await check("CAT32 admin da organização valida em lote entidades de várias secretarias", async () => {
    const adminDb = catDb("cat-admin");
    const val = montarValidacao("validar", quem("cat-admin"), now);
    const lote = writeBatch(adminDb);
    lote.update(doc(adminDb, caminho("org-cat", "risco", "atraso--cs-2")), { validacao: val, atualizado_em: now });
    lote.update(doc(adminDb, caminho("org-cat", "risco", "atraso--cs-1")), { validacao: val, atualizado_em: now });
    lote.update(doc(adminDb, caminho("org-cat", "sistema", "admc")), { validacao: val, atualizado_em: now });
    await assertSucceeds(lote.commit());
  });

  await check("CAT33 procedimento não se valida nem se rejeita à mão (nem o admin)", async () => {
    const adminDb = catDb("cat-admin");
    const ref = doc(adminDb, caminho("org-cat", "procedimento", "analise-1"));
    await assertFails(updateDoc(ref, { validacao: montarValidacao("rejeitar", quem("cat-admin"), now), atualizado_em: now }));
    await assertFails(updateDoc(ref, { validacao: montarValidacao("validar", quem("cat-admin"), now), atualizado_em: now }));
    await assertFails(
      updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "procedimento", "analise-1")), {
        validacao: montarValidacao("validar", quem("cat-u1"), now),
        atualizado_em: now,
      })
    );
  });

  await check("CAT34 editar a definição: volta a pendente, ou valida junto ('Salvar e validar')", async () => {
    const u1 = catDb("cat-u1");
    const ref = doc(u1, caminho("org-cat", "setor", "financeiro--cs-1"));
    const antes = (await getDoc(ref)).data() as never;
    if ((antes as { validacao: { status: string } }).validacao.status !== "validada") throw new Error("preparação: deveria estar validada");
    await assertSucceeds(updateDoc(ref, planejarEdicaoDefinicao(antes, "Cuida das contas.", false, quem("cat-u1"), now)));
    const depois = (await getDoc(ref)).data()!;
    if (depois.validacao.status !== "pendente" || depois.definicao_origem !== "humano") throw new Error("deveria voltar a pendente");
    await assertSucceeds(updateDoc(ref, planejarEdicaoDefinicao(depois as never, "Cuida das contas e do caixa.", true, quem("cat-u1"), now)));
    if ((await getDoc(ref)).data()!.validacao.status !== "validada") throw new Error("deveria ficar validada");
    await assertFails(updateDoc(doc(catDb("cat-u2"), caminho("org-cat", "setor", "financeiro--cs-1")), planejarEdicaoDefinicao(depois as never, "Invasão", true, quem("cat-u2"), now)));
  });

  await check("CAT35 entidade rejeitada não é recriada nem alterada quando a IA reanalisa", async () => {
    const u1 = catDb("cat-u1");
    const ref = doc(u1, caminho("org-cat", "risco", "atraso-de-prazo--cs-1"));
    const nomeAntes = (await getDoc(ref)).data()!.nome;
    await assertSucceeds(
      updateDoc(ref, { validacao: montarValidacao("rejeitar", quem("cat-u1"), now, "Não é risco do nosso processo"), atualizado_em: now })
    );
    await sincronizar("cat-u1", intelCat("analise-4", "cs-1", "aprovado", "h4"));
    const depois = (await getDoc(ref)).data()!;
    if (depois.validacao.status !== "rejeitada" || depois.validacao.observacao !== "Não é risco do nosso processo") {
      throw new Error("rejeição foi desfeita pela IA");
    }
    if (depois.nome !== nomeAntes || depois.status_registro !== "ativo") throw new Error("a IA não deveria mexer no nome");
    if (!depois.popi_ids.includes("analise-4")) throw new Error("o uso deveria ser registrado");
  });

  await check("CAT36 só admin da organização muda o tipo; a nova nasce a validar e a antiga fica arquivada", async () => {
    const adminDb = catDb("cat-admin");
    const sei = (await getDoc(doc(adminDb, caminho("org-cat", "sistema", "sei")))).data() as never;
    const plano = planejarReclassificacao(sei, "documento", "cat-admin", now);
    if (plano.ok === false) throw new Error(plano.motivo);

    const u1 = catDb("cat-u1");
    const loteMembro = writeBatch(u1);
    loteMembro.set(doc(u1, caminho("org-cat", "documento", plano.nova.id)), plano.nova as never);
    loteMembro.update(doc(u1, caminho("org-cat", "sistema", "sei")), plano.camposDaAntiga);
    await assertFails(loteMembro.commit());
    await assertFails(
      updateDoc(doc(u1, caminho("org-cat", "sistema", "sei")), { status_registro: "arquivado", atualizado_em: now })
    );
    await assertFails(
      updateDoc(doc(u1, caminho("org-cat", "sistema", "sei")), { reclassificado_para: { tipo: "documento", id: "sistema-sei" }, atualizado_em: now })
    );

    const lote = writeBatch(adminDb);
    lote.set(doc(adminDb, caminho("org-cat", "documento", plano.nova.id)), plano.nova as never);
    lote.update(doc(adminDb, caminho("org-cat", "sistema", "sei")), plano.camposDaAntiga);
    await assertSucceeds(lote.commit());

    const nova = (await getDoc(doc(u1, caminho("org-cat", "documento", "sistema-sei")))).data()!;
    if (nova.validacao.status !== "pendente" || nova.reclassificado_de.tipo !== "sistema") throw new Error("nova entidade incorreta");
    const antiga = (await getDoc(doc(u1, caminho("org-cat", "sistema", "sei")))).data()!;
    if (antiga.status_registro !== "arquivado" || antiga.reclassificado_para.tipo !== "documento") throw new Error("antiga incorreta");
  });

  await check("CAT37 depois de mudar o tipo, a IA soma o uso no novo lugar e não recria a antiga", async () => {
    const u1 = catDb("cat-u1");
    const intel = intelCat("analise-5", "cs-1", "aprovado", "h5");
    const entrada = entradasDoPopi(intel as never).find((e) => e.tipo === "sistema")!;
    const refAntiga = doc(u1, caminho("org-cat", "sistema", "sei"));
    await runTransaction(u1, async (tx) => {
      const antiga = await tx.get(refAntiga);
      const alvo = redirecionarEntradaReclassificada(antiga.data() as never, entrada);
      if (!alvo) throw new Error("deveria redirecionar");
      const refNova = doc(u1, caminho("org-cat", alvo.tipo, alvo.id));
      const nova = await tx.get(refNova);
      const plano = planejarGravacaoCatalogo(nova.data() as never, alvo, { organizacaoId: "org-cat", uid: "cat-u1", agoraIso: now });
      if (plano.acao === "atualizar") tx.update(refNova, plano.campos);
    });
    const nova = (await getDoc(doc(u1, caminho("org-cat", "documento", "sistema-sei")))).data()!;
    if (!nova.popi_ids.includes("analise-5")) throw new Error("uso não foi para o novo tipo");
    const antiga = (await getDoc(refAntiga)).data()!;
    if (antiga.popi_ids.includes("analise-5") || antiga.status_registro !== "arquivado") throw new Error("a antiga foi alterada");
  });

  await check("CAT38 entidade arquivada não é validada por membro; procedimento não pode mudar de tipo", async () => {
    await assertFails(
      updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "sei")), {
        validacao: montarValidacao("validar", quem("cat-u1"), now),
        atualizado_em: now,
      })
    );
    const proc = (await getDoc(doc(catDb("cat-admin"), caminho("org-cat", "procedimento", "analise-1")))).data() as never;
    const plano = planejarReclassificacao(proc, "documento", "cat-admin", now);
    if (plano.ok) throw new Error("procedimento não deveria poder mudar de tipo");
  });
  await check("CAT39 possível duplicata nasce pendente com aviso e 'São diferentes' limpa o aviso sem mexer na validação", async () => {
    const u1 = catDb("cat-u1");
    const entrada = {
      tipo: "sistema" as const,
      id: "sei-eletronico",
      nome: "SEI Eletrônico",
      nomeNormalizado: "sei eletronico",
      definicao: "Parecido com o SEI",
      popiId: "analise-6",
      secretariaId: "cs-1",
      possivelDuplicataDe: { tipo: "sistema" as const, id: "admc", nome: "ADMC", motivo: "Nome parecido com ADMC" },
    };
    const plano = planejarGravacaoCatalogo(null, entrada, { organizacaoId: "org-cat", uid: "cat-u1", agoraIso: now });
    if (plano.acao !== "criar") throw new Error("deveria criar");
    const ref = doc(u1, caminho("org-cat", "sistema", "sei-eletronico"));
    await assertSucceeds(setDoc(ref, plano.dados as never));
    const criada = (await getDoc(ref)).data()!;
    if (criada.validacao.status !== "pendente" || criada.possivel_duplicata_de?.id !== "admc") throw new Error("aviso não gravado");
    await assertSucceeds(updateDoc(ref, { possivel_duplicata_de: null, atualizado_em: now, atualizado_por: "cat-u1" }));
    const depois = (await getDoc(ref)).data()!;
    if (depois.possivel_duplicata_de !== null || depois.validacao.status !== "pendente") throw new Error("aviso não foi limpo");
    await assertFails(
      updateDoc(ref, { possivel_duplicata_de: null, nome: "Outro nome", atualizado_em: now, atualizado_por: "cat-u1" })
    );
  });
  console.log("\n== Relações entre entidades (uma coleção por organização) ==");

  await env.withSecurityRulesDisabled(async (ctx) => {
    const adm = ctx.firestore();
    await setDoc(doc(adm, caminho("org-cat", "sistema", "rel-sis")), entidadeBase("sistema", "rel-sis", "org-cat", ["cs-1", "cs-2"]));
    await setDoc(doc(adm, caminho("org-cat", "setor", "rel-setor")), entidadeBase("setor", "rel-setor", "org-cat", ["cs-1", "cs-2"]));
    await setDoc(doc(adm, caminho("org-cat", "risco", "rel-risco--cs-1")), entidadeBase("risco", "rel-risco--cs-1", "org-cat", ["cs-1"]));
    await setDoc(doc(adm, caminho("org-cat", "risco", "rel-risco--cs-2")), entidadeBase("risco", "rel-risco--cs-2", "org-cat", ["cs-2"]));
    await setDoc(doc(adm, caminho("org-cat2", "sistema", "rel-sis")), entidadeBase("sistema", "rel-sis", "org-cat2", ["cs-9"]));
    await setDoc(doc(adm, caminho("org-cat2", "setor", "rel-setor")), entidadeBase("setor", "rel-setor", "org-cat2", ["cs-9"]));
  });

  const refRel = (tipo: string, id: string): RefEntidade => ({ tipo: tipo as RefEntidade["tipo"], id, nome: id.toUpperCase() });
  const novaRelacao = (
    orgId: string,
    uid: string,
    de: RefEntidade,
    para: RefEntidade,
    secretarias: string[],
    popis: string[] = ["popi-1"]
  ) => {
    const rel = criarRelacao(
      {
        de,
        para,
        tipoRelacao: "UTILIZA",
        natureza: "documentada",
        descricao: "O setor utiliza o sistema.",
        justificativa: "Citado no POPI.",
        confianca: 0.8,
        evidencias: [],
        entrePopis: false,
        popiIds: popis,
        secretariaIds: secretarias,
        popiOrigem: popis[0],
      },
      { organizacaoId: orgId, uid, agoraIso: now, geradaPor: "analise_popi" }
    );
    if (!rel) throw new Error("relação de teste inválida");
    return rel;
  };
  const caminhoRel = (orgId: string, id: string) => `organizacoes/${orgId}/relacao/${id}`;
  const relSetorSis = novaRelacao("org-cat", "cat-u1", refRel("setor", "rel-setor"), refRel("sistema", "rel-sis"), ["cs-1"]);
  const relRiscoCs1 = novaRelacao("org-cat", "cat-u1", refRel("setor", "rel-setor"), refRel("risco", "rel-risco--cs-1"), ["cs-1"]);
  const relRiscoCs2 = novaRelacao("org-cat", "cat-u2", refRel("setor", "rel-setor"), refRel("risco", "rel-risco--cs-2"), ["cs-2"], ["popi-2"]);

  await check("REL01 membro grava relação da própria secretaria, com o formato que o app monta", async () => {
    await assertSucceeds(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relSetorSis.id)), relSetorSis as never));
    await assertSucceeds(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relRiscoCs1.id)), relRiscoCs1 as never));
    await assertSucceeds(setDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", relRiscoCs2.id)), relRiscoCs2 as never));
    if (!relRiscoCs1.restrita || relSetorSis.restrita) throw new Error("marcação de restrita errada");
  });
  await check("REL02 outra organização não lê, lista, cria, altera nem apaga relações (nem com o mesmo id)", async () => {
    const ext = catDb("cat-ext");
    await assertFails(getDoc(doc(ext, caminhoRel("org-cat", relSetorSis.id))));
    await assertFails(getDocs(collection(ext, "organizacoes/org-cat/relacao")));
    await assertFails(setDoc(doc(ext, caminhoRel("org-cat", "rel-x")), { ...relSetorSis, id: "rel-x" } as never));
    await assertFails(updateDoc(doc(ext, caminhoRel("org-cat", relSetorSis.id)), { descricao: "x" }));
    await assertFails(deleteDoc(doc(ext, caminhoRel("org-cat", relSetorSis.id))));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), caminhoRel("org-cat", relSetorSis.id))));
    const doOutraOrg = novaRelacao("org-cat2", "cat-ext", refRel("setor", "rel-setor"), refRel("sistema", "rel-sis"), ["cs-9"]);
    await assertSucceeds(setDoc(doc(ext, caminhoRel("org-cat2", doOutraOrg.id)), doOutraOrg as never));
    await assertFails(getDoc(doc(catDb("cat-u1"), caminhoRel("org-cat2", doOutraOrg.id))));
    await assertFails(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat2", "rel-y")), { ...doOutraOrg, id: "rel-y" } as never));
  });
  await check("REL03 relação com a organização trocada no conteúdo é recusada", async () => {
    await assertFails(
      setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", "rel-z")), { ...relSetorSis, id: "rel-z", organizacao_id: "org-cat2" } as never)
    );
  });
  await check("REL04 leitura: quem não tem a secretaria da relação não lê; a lista exige o filtro por secretaria", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relSetorSis.id))));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", relSetorSis.id))));
    await assertFails(getDocs(collection(catDb("cat-u1"), "organizacoes/org-cat/relacao")));
    const porSecretaria = (uid: string, sec: string) =>
      getDocs(query(collection(catDb(uid), "organizacoes/org-cat/relacao"), where("secretaria_ids", "array-contains", sec)));
    const u1 = await assertSucceeds(porSecretaria("cat-u1", "cs-1"));
    if (u1.docs.some((d) => d.data().secretaria_ids.includes("cs-2") && !d.data().secretaria_ids.includes("cs-1"))) {
      throw new Error("lista da secretaria 1 trouxe relação só da 2");
    }
    await assertFails(porSecretaria("cat-u1", "cs-2"));
    await assertSucceeds(getDocs(collection(catDb("cat-admin"), "organizacoes/org-cat/relacao")));
    await assertSucceeds(getDocs(collection(catDb("cat-ga"), "organizacoes/org-cat/relacao")));
  });
  await check("REL05 risco: a relação de uma secretaria não aparece para quem só tem a outra", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relRiscoCs1.id))));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", relRiscoCs1.id))));
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", relRiscoCs2.id))));
    await assertFails(getDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relRiscoCs2.id))));
    await assertSucceeds(getDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", relRiscoCs2.id))));
  });
  await check("REL06 risco: relação não pode citar secretaria onde o risco não aparece (nem pelo admin)", async () => {
    const cs12 = { ...relRiscoCs1, secretaria_ids: ["cs-1", "cs-2"] };
    await assertFails(setDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", relRiscoCs1.id)), cs12 as never));
    await assertFails(updateDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", relRiscoCs1.id)), { secretaria_ids: ["cs-1", "cs-2"] }));
    const semRestrita = { ...relRiscoCs1, id: "rel-falsa", restrita: false };
    await assertFails(setDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", "rel-falsa")), semRestrita as never));
    const riscoInexistente = novaRelacao("org-cat", "cat-u1", refRel("setor", "rel-setor"), refRel("risco", "nao-existe--cs-1"), ["cs-1"]);
    await assertFails(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", riscoInexistente.id)), riscoInexistente as never));
  });
  await check("REL07 membro não grava relação em nome de outra secretaria", async () => {
    const dasDuas = novaRelacao("org-cat", "cat-u1", refRel("setor", "rel-setor"), refRel("risco", "rel-risco--cs-2"), ["cs-1", "cs-2"]);
    await assertFails(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", dasDuas.id)), dasDuas as never));
    const deOutra = novaRelacao("org-cat", "cat-u1", refRel("sistema", "rel-sis"), refRel("setor", "rel-setor"), ["cs-2"]);
    await assertFails(setDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", deOutra.id)), deOutra as never));
  });
  await check("REL08 documento mal formado é recusado (pontas iguais, tipo inválido, evidências demais, entidades trocadas)", async () => {
    const u1 = catDb("cat-u1");
    const base = novaRelacao("org-cat", "cat-u1", refRel("sistema", "rel-sis"), refRel("setor", "rel-setor"), ["cs-1"]);
    const tenta = (extra: Record<string, unknown>, id = "rel-mal") =>
      setDoc(doc(u1, caminhoRel("org-cat", id)), { ...base, id, ...extra } as never);
    await assertFails(tenta({ para: base.de, entidades: [`${base.de.tipo}/${base.de.id}`, `${base.de.tipo}/${base.de.id}`] }));
    await assertFails(tenta({ tipo_relacao: "" }));
    await assertFails(tenta({ natureza: "talvez" }));
    await assertFails(tenta({ confianca: 3 }));
    await assertFails(tenta({ evidencias: Array.from({ length: 9 }, () => ({})) }));
    await assertFails(tenta({ entidades: ["sistema/rel-sis", "setor/outro"] }));
    await assertFails(tenta({ de: { tipo: "inventado", id: "rel-sis", nome: "X" } }));
    await assertFails(tenta({ status_registro: "mesclado" }));
    await assertFails(tenta({ mesclado_em: { id: "outra" } }));
    await assertFails(tenta({ secretaria_ids: [] }));
    await assertFails(tenta({ descricao: "x".repeat(601) }));
  });
  await check("REL09 validar à mão: com o próprio nome sim; em nome de outra pessoa, sem a secretaria ou em relação arquivada não", async () => {
    const ref = (db: ReturnType<typeof catDb>) => doc(db, caminhoRel("org-cat", relSetorSis.id));
    await assertSucceeds(updateDoc(ref(catDb("cat-u1")), { validacao: validadaPor("cat-u1"), atualizado_em: now }));
    await assertFails(updateDoc(ref(catDb("cat-u1")), { validacao: validadaPor("cat-u2"), atualizado_em: now }));
    await assertFails(updateDoc(ref(catDb("cat-u2")), { validacao: validadaPor("cat-u2"), atualizado_em: now }));
    await assertFails(updateDoc(ref(catDb("cat-u1")), { validacao: { ...validadaPor("cat-u1"), extra: 1 } }));
    await assertSucceeds(
      updateDoc(ref(catDb("cat-u1")), {
        validacao: { status: "pendente", validado_por_uid: null, validado_por_nome: null, validado_em: null, observacao: null, origem: null },
      })
    );
    await assertSucceeds(updateDoc(ref(catDb("cat-admin")), { validacao: validadaPor("cat-admin") }));
  });
  await check("REL10 reanálise soma POPI e secretaria; outra secretaria entra pela soma, sem ler antes", async () => {
    const ref = (uid: string) => doc(catDb(uid), caminhoRel("org-cat", relSetorSis.id));
    await assertSucceeds(updateDoc(ref("cat-u1"), { popi_ids: [...relSetorSis.popi_ids, "popi-3"], ultima_analise_em: now }));
    await assertFails(getDoc(ref("cat-u2")));
    await assertSucceeds(
      updateDoc(ref("cat-u2"), {
        popi_ids: arrayUnion("popi-9"),
        secretaria_ids: arrayUnion("cs-2"),
        ultima_analise_em: now,
        atualizado_em: now,
      })
    );
    const lida = await assertSucceeds(getDoc(ref("cat-u2")));
    const dados = lida.data()!;
    if (!dados.secretaria_ids.includes("cs-1") || !dados.secretaria_ids.includes("cs-2") || !dados.popi_ids.includes("popi-9")) {
      throw new Error("soma não preservou o que já existia");
    }
    await assertFails(updateDoc(ref("cat-u2"), { secretaria_ids: arrayUnion("cs-9") }));
    await assertFails(updateDoc(ref("cat-u1"), { secretaria_ids: ["cs-1"] }));
  });
  await check("REL11 relação restrita não aceita soma às cegas de quem não a enxerga", async () => {
    await assertFails(
      updateDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", relRiscoCs1.id)), { secretaria_ids: arrayUnion("cs-2"), popi_ids: arrayUnion("popi-9") })
    );
    await assertFails(
      updateDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relRiscoCs1.id)), { secretaria_ids: arrayUnion("cs-2") })
    );
  });
  await check("REL12 campos fixos e pontas só o admin da organização mexe (preparação da fusão futura)", async () => {
    const ref = (uid: string) => doc(catDb(uid), caminhoRel("org-cat", relSetorSis.id));
    await assertFails(updateDoc(ref("cat-u1"), { tipo_relacao: "GERA" }));
    await assertFails(updateDoc(ref("cat-u1"), { restrita: true }));
    await assertFails(updateDoc(ref("cat-u1"), { organizacao_id: "org-cat2" }));
    await assertFails(updateDoc(ref("cat-u1"), { criado_em: "2020-01-01T00:00:00.000Z" }));
    await assertFails(updateDoc(ref("cat-u1"), { origem: { popi_id: null, criado_por: "x", gerada_por: "migracao" } }));
    await assertFails(updateDoc(ref("cat-u1"), { status_registro: "arquivado" }));
    await assertFails(updateDoc(ref("cat-u1"), { mesclado_em: { id: "outra" } }));
    await assertFails(
      updateDoc(ref("cat-u1"), { de: refRel("sistema", "rel-sis"), entidades: ["sistema/rel-sis", "sistema/rel-sis"] })
    );
    await assertFails(updateDoc(ref("cat-admin"), { tipo_relacao: "GERA" }));
    await assertSucceeds(updateDoc(ref("cat-admin"), { status_registro: "mesclado", mesclado_em: { id: "outra-relacao" } }));
    await assertSucceeds(updateDoc(ref("cat-admin"), { status_registro: "ativo", mesclado_em: null }));
  });
  await check("REL13 apagar relação: só admin da organização", async () => {
    await assertFails(deleteDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", relRiscoCs1.id))));
    await assertSucceeds(deleteDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", relRiscoCs1.id))));
    await assertSucceeds(deleteDoc(doc(catDb("cat-ga"), caminhoRel("org-cat", relRiscoCs2.id))));
  });
  await check("REL14 consultar relação inexistente: membro pode; outra organização não", async () => {
    await assertSucceeds(getDoc(doc(catDb("cat-u1"), caminhoRel("org-cat", "ainda-nao-existe"))));
    await assertFails(getDoc(doc(catDb("cat-ext"), caminhoRel("org-cat", "ainda-nao-existe"))));
  });
  await check("REL15 a coleção 'relacao' não vira tipo de catálogo (nada de entidade com tipo relacao)", async () => {
    await assertFails(
      setDoc(doc(catDb("cat-u1"), caminho("org-cat", "relacao", "x")), entidadeBase("relacao", "x", "org-cat", ["cs-1"]))
    );
  });

  await check("REL16 caso mais pesado cabe nas rules: duas pontas restritas, evidências e muitos POPIs", async () => {
    const pesada = novaRelacao(
      "org-cat",
      "cat-u1",
      refRel("risco", "rel-risco--cs-1"),
      refRel("dado", "cpf--cs-1"),
      ["cs-1"],
      Array.from({ length: 200 }, (_, i) => `popi-${i}`)
    );
    pesada.evidencias = Array.from({ length: 8 }, (_, i) => ({
      popi_id: `popi-${i}`,
      source_field: "descricao",
      snippet: `trecho ${i}`,
    })) as never;
    const ref = doc(catDb("cat-u1"), caminhoRel("org-cat", pesada.id));
    await assertSucceeds(setDoc(ref, pesada as never));
    await assertSucceeds(updateDoc(ref, { validacao: validadaPor("cat-u1"), popi_ids: [...pesada.popi_ids, "popi-x"], atualizado_em: now }));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminhoRel("org-cat", pesada.id))));
    await assertSucceeds(getDoc(doc(catDb("cat-admin"), caminhoRel("org-cat", pesada.id))));
  });

  await env.cleanup();

  console.log(`\nResultado: ${passed} ok, ${failed} falha(s)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
