/**
 * Testes das Firestore rules (fase B — isolamento estrito) no emulador.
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

  await env.cleanup();

  console.log(`\nResultado: ${passed} ok, ${failed} falha(s)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
