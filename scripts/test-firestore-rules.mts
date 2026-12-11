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
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";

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

  await env.cleanup();

  console.log(`\nResultado: ${passed} ok, ${failed} falha(s)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
