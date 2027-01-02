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
  increment,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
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
import { normalizeEntityStem } from "../src/utils/entityNormalization";
import { planejarDesfazerRenomeacao, planejarRenomeacao, renomeacaoQuePodeDesfazer } from "../src/utils/renomearEntidade";
import { desfazerFusaoNoBanco, fundirEntidadesNoBanco, previaDaFusao } from "../src/firebaseFusaoCore";
import type { RefEntidade } from "../src/types/relacao";
import { listOrgDocs, listPopisForOrg, listSecretariasForOrg } from "../src/orgQueries";
import { ContadorIndisponivelError, gerarSequenciaDeCriacao, reservarSequencia } from "../src/firebaseNumeracao";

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

  await check("T20b regravar o POPI inteiro em outro ano, mantendo year → ok", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      setDoc(doc(db, "popis/popi-a"), {
        ...popi("popi-a", "sec-a", "user-a", "org-a"),
        updated_at: "2027-01-02T00:00:00.000Z",
      })
    );
  });

  await check("T20c edição que troca o year do POPI → negado", async () => {
    const db = env.authenticatedContext("user-a").firestore();
    await assertFails(
      setDoc(doc(db, "popis/popi-a"), {
        ...popi("popi-a", "sec-a", "user-a", "org-a"),
        year: 2027,
        updated_at: "2027-01-02T00:00:00.000Z",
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


  console.log("\n== Fusão de entidades duplicadas ==");

  await env.withSecurityRulesDisabled(async (ctx) => {
    const adm = ctx.firestore();
    await setDoc(doc(adm, "users/cat-u12"), profile("cat-u12", "usuario", { secretarias: ["cs-1", "cs-2"] }));
    await setDoc(doc(adm, "organizacoes/org-cat/membros/cat-u12"), membro("cat-u12", "org-cat", "usuario", ["cs-1", "cs-2"]));
  });

  const acessoDe = (uid: string) => {
    const mapa: Record<string, { perfil: unknown; membro: unknown }> = {
      "cat-ga": { perfil: profile("cat-ga", "admin"), membro: null },
      "cat-admin": { perfil: profile("cat-admin", "usuario"), membro: membro("cat-admin", "org-cat", "admin") },
      "cat-u1": { perfil: profile("cat-u1", "usuario", { secretarias: ["cs-1"] }), membro: membro("cat-u1", "org-cat", "usuario", ["cs-1"]) },
      "cat-u2": { perfil: profile("cat-u2", "usuario", { secretarias: ["cs-2"] }), membro: membro("cat-u2", "org-cat", "usuario", ["cs-2"]) },
      "cat-u12": { perfil: profile("cat-u12", "usuario", { secretarias: ["cs-1", "cs-2"] }), membro: membro("cat-u12", "org-cat", "usuario", ["cs-1", "cs-2"]) },
      "cat-ext": { perfil: profile("cat-ext", "usuario", { secretarias: ["cs-9"] }), membro: membro("cat-ext", "org-cat2", "usuario", ["cs-9"]) },
    };
    return mapa[uid] as never as { perfil: never; membro: never };
  };
  const pedidoFusao = (uid: string, tipo: string, ficaId: string, duplicadoId: string, orgId = "org-cat") => ({
    ...acessoDe(uid),
    organizacaoId: orgId,
    tipo: tipo as never,
    ficaId,
    duplicadoId,
    quem: { uid, nome: uid },
  });
  const bdDe = (uid: string) => catDb(uid) as never;
  const semearEnt = async (tipo: string, id: string, secs: string[], extra: Record<string, unknown> = {}, orgId = "org-cat") =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), caminho(orgId, tipo, id)), entidadeBase(tipo, id, orgId, secs, extra));
    });
  const semearRel = async (rel: ReturnType<typeof novaRelacao>, extra: Record<string, unknown> = {}, orgId = "org-cat") =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), caminhoRel(orgId, rel.id)), { ...rel, ...extra } as never);
    });
  const lerSemRegras = async (caminhoDoc: string) => {
    let dados: Record<string, any> = {};
    await env.withSecurityRulesDisabled(async (ctx) => {
      dados = (await getDoc(doc(ctx.firestore(), caminhoDoc))).data() || {};
    });
    return dados;
  };
  const lerEnt = (tipo: string, id: string, orgId = "org-cat") => lerSemRegras(caminho(orgId, tipo, id));
  const lerRel = (id: string, orgId = "org-cat") => lerSemRegras(caminhoRel(orgId, id));
  const motivoDe = (r: { ok: boolean }) => (r as { motivo?: string }).motivo || "";

  await semearEnt("sistema", "fus1-fica", ["cs-1"], { sinonimos: ["Fus Um"], sinonimos_normalizados: ["fus um"], popi_ids: ["popi-1"] });
  await semearEnt("sistema", "fus1-dup", ["cs-1"], { popi_ids: ["popi-2"], total_popis: 1, possivel_duplicata_de: { id: "fus1-fica", motivo: "nome parecido" } });
  await semearEnt("setor", "fus1-setor-a", ["cs-1"]);
  await semearEnt("setor", "fus1-setor-b", ["cs-1"]);
  const fus1RelIgualFica = novaRelacao("org-cat", "cat-u1", refRel("setor", "fus1-setor-a"), refRel("sistema", "fus1-fica"), ["cs-1"], ["popi-1"]);
  const fus1RelIgualDup = novaRelacao("org-cat", "cat-u1", refRel("setor", "fus1-setor-a"), refRel("sistema", "fus1-dup"), ["cs-1"], ["popi-2"]);
  const fus1RelSoDup = novaRelacao("org-cat", "cat-u1", refRel("setor", "fus1-setor-b"), refRel("sistema", "fus1-dup"), ["cs-1"], ["popi-2"]);
  await semearRel(fus1RelIgualFica);
  await semearRel(fus1RelIgualDup);
  await semearRel(fus1RelSoDup);

  await check("FUS01 usuário comum funde dois sistemas das suas secretarias: sinônimos, POPIs, relações e aviso", async () => {
    const previa = await previaDaFusao(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus1-fica", "fus1-dup"));
    if (!previa.ok || previa.previa.relacoes.repontadas !== 1 || previa.previa.relacoes.unidas !== 1) throw new Error("prévia errada");
    const antes = await lerEnt("sistema", "fus1-dup");
    if (antes.status_registro !== "ativo") throw new Error("a prévia não pode gravar");
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus1-fica", "fus1-dup"));
    if (!r.ok) throw new Error(`fusão recusada: ${motivoDe(r)}`);
    const fica = await lerEnt("sistema", "fus1-fica");
    const dup = await lerEnt("sistema", "fus1-dup");
    if (!fica.sinonimos.includes("FUS1-DUP") || !fica.sinonimos_normalizados.includes("fus1-dup")) throw new Error("nome do duplicado não virou sinônimo");
    if (fica.sinonimos[0] !== "Fus Um") throw new Error("sinônimo antigo perdido");
    if (fica.popi_ids.join() !== "popi-1,popi-2" || fica.total_popis !== 2) throw new Error("POPIs não somaram");
    if (dup.status_registro !== "mesclado" || dup.mesclado_em?.id !== "fus1-fica" || !dup.fusao) throw new Error("duplicado não foi mesclado");
    const igualFica = await lerRel(fus1RelIgualFica.id);
    const igualDup = await lerRel(fus1RelIgualDup.id);
    const soDup = await lerRel(fus1RelSoDup.id);
    if (igualFica.status_registro !== "ativo" || igualFica.popi_ids.join() !== "popi-1,popi-2") throw new Error("relações iguais não se uniram");
    if (igualDup.status_registro !== "mesclado" || igualDup.mesclado_em?.id !== igualFica.id) throw new Error("relação absorvida sem ponteiro");
    if (soDup.para.id !== "fus1-fica" || soDup.entidades[1] !== "sistema/fus1-fica" || soDup.status_registro !== "ativo") throw new Error("relação não foi repontada");
    if (fica.possivel_duplicata_de !== null) throw new Error("aviso de possível duplicata não foi limpo");
  });
  await check("FUS02 quem tinha acesso às duas desfaz: tudo volta ao que era", async () => {
    const r = await desfazerFusaoNoBanco(bdDe("cat-u1"), { ...pedidoFusao("cat-u1", "sistema", "x", "fus1-dup") });
    if (!r.ok) throw new Error(`desfazer recusado: ${motivoDe(r)}`);
    const fica = await lerEnt("sistema", "fus1-fica");
    const dup = await lerEnt("sistema", "fus1-dup");
    if (fica.sinonimos.join() !== "Fus Um" || fica.popi_ids.join() !== "popi-1" || fica.total_popis !== 1) throw new Error("fica não voltou");
    if (dup.status_registro !== "ativo" || dup.mesclado_em !== null || dup.fusao !== null) throw new Error("duplicado não voltou");
    const igualFica = await lerRel(fus1RelIgualFica.id);
    const igualDup = await lerRel(fus1RelIgualDup.id);
    const soDup = await lerRel(fus1RelSoDup.id);
    if (igualFica.status_registro !== "ativo") throw new Error("relação mantida não pode mudar de estado");
    if (igualDup.status_registro !== "ativo" || igualDup.mesclado_em !== null) throw new Error("relação absorvida não voltou");
    if (soDup.para.id !== "fus1-dup" || soDup.entidades[1] !== "sistema/fus1-dup") throw new Error("relação não voltou à ponta antiga");
  });
  await check("FUS03 e dá para fundir de novo depois de desfazer", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus1-dup", "fus1-fica"));
    if (!r.ok) throw new Error(motivoDe(r));
    const fica = await lerEnt("sistema", "fus1-fica");
    if (fica.status_registro !== "mesclado" || fica.mesclado_em.id !== "fus1-dup") throw new Error("sentido contrário não funcionou");
    const d = await desfazerFusaoNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "x", "fus1-fica"));
    if (!d.ok) throw new Error(motivoDe(d));
  });

  await semearEnt("sistema", "fus2-fica", ["cs-1"]);
  await semearEnt("sistema", "fus2-dup", ["cs-1", "cs-2"]);
  await semearEnt("sistema", "fus2-outra", ["cs-2"]);
  await check("FUS04 usuário comum não funde entidade que aparece fora das suas secretarias", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus2-fica", "fus2-dup"));
    if (r.ok) throw new Error("deveria recusar");
    const dup = await lerEnt("sistema", "fus2-dup");
    if (dup.status_registro !== "ativo") throw new Error("não pode ter gravado nada");
    const r2 = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus2-fica", "fus2-outra"));
    if (r2.ok) throw new Error("deveria recusar (outra secretaria)");
  });
  await check("FUS05 as regras também recusam a fusão feita 'na mão' fora das regras do app", async () => {
    const u1 = catDb("cat-u1");
    // duplicado vira mesclado, mas o que fica não recebe o nome nem os POPIs
    const lote = writeBatch(u1);
    lote.update(doc(u1, caminho("org-cat", "sistema", "fus2-dup")), {
      status_registro: "mesclado",
      mesclado_em: { tipo: "sistema", id: "fus2-fica" },
      fusao: { fica: { tipo: "sistema", id: "fus2-fica", nome: "x" }, relacoes: [] },
      atualizado_em: now,
      atualizado_por: "cat-u1",
    });
    await assertFails(lote.commit());
    // mesclado sem o que fica, sem fusão no lote
    await assertFails(updateDoc(doc(u1, caminho("org-cat", "sistema", "fus1-dup")), { status_registro: "mesclado", mesclado_em: { tipo: "sistema", id: "fus1-fica" }, atualizado_em: now }));
    // membro de fora nunca mescla
    await assertFails(updateDoc(doc(catDb("cat-ext"), caminho("org-cat", "sistema", "fus2-fica")), { status_registro: "mesclado", mesclado_em: { tipo: "sistema", id: "fus2-dup" } }));
  });
  await check("FUS06 relação do duplicado não é repontada, arquivada nem absorvida fora de uma fusão", async () => {
    const u1 = catDb("cat-u1");
    await assertFails(updateDoc(doc(u1, caminhoRel("org-cat", fus1RelSoDup.id)), { para: { tipo: "sistema", id: "fus1-fica", nome: "FUS1-FICA" }, entidades: ["setor/fus1-setor-b", "sistema/fus1-fica"], atualizado_em: now }));
    await assertFails(updateDoc(doc(u1, caminhoRel("org-cat", fus1RelSoDup.id)), { status_registro: "arquivado", atualizado_em: now }));
    await assertFails(updateDoc(doc(u1, caminhoRel("org-cat", fus1RelSoDup.id)), { status_registro: "mesclado", mesclado_em: { id: fus1RelIgualFica.id }, atualizado_em: now }));
    await assertSucceeds(Promise.resolve());
  });

  await semearEnt("sistema", "fus3-fica", ["cs-1"]);
  await semearEnt("sistema", "fus3-dup", ["cs-2"]);
  await check("FUS07 admin da organização funde entidades de secretarias diferentes; usuário de outra org não mexe", async () => {
    const fora = await fundirEntidadesNoBanco(bdDe("cat-ext"), pedidoFusao("cat-ext", "sistema", "fus3-fica", "fus3-dup"));
    if (fora.ok) throw new Error("usuário de outra organização não pode");
    const r = await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "fus3-fica", "fus3-dup"));
    if (!r.ok) throw new Error(motivoDe(r));
    const fica = await lerEnt("sistema", "fus3-fica");
    if (fica.secretaria_ids.join() !== "cs-1,cs-2") throw new Error("secretarias não somaram");
    const d = await desfazerFusaoNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "x", "fus3-dup"));
    if (!d.ok) throw new Error(motivoDe(d));
    const depois = await lerEnt("sistema", "fus3-fica");
    if (depois.secretaria_ids.join() !== "cs-1") throw new Error("admin ao desfazer devia tirar a secretaria que veio da fusão");
  });
  await check("FUS08 admin global também funde", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-ga"), pedidoFusao("cat-ga", "sistema", "fus3-fica", "fus3-dup"));
    if (!r.ok) throw new Error(motivoDe(r));
    const d = await desfazerFusaoNoBanco(bdDe("cat-ga"), pedidoFusao("cat-ga", "sistema", "x", "fus3-dup"));
    if (!d.ok) throw new Error(motivoDe(d));
  });

  // Risco: restrito às secretarias onde aparece
  await semearEnt("risco", "fus4-fica--cs-1", ["cs-1"]);
  await semearEnt("risco", "fus4-dup--cs-1", ["cs-1"]);
  await semearEnt("risco", "fus4-outro--cs-2", ["cs-2"]);
  await semearEnt("setor", "fus4-setor", ["cs-1", "cs-2"]);
  const fus4Rel = novaRelacao("org-cat", "cat-u1", refRel("setor", "fus4-setor"), refRel("risco", "fus4-dup--cs-1"), ["cs-1"]);
  await semearRel(fus4Rel);
  await check("FUS09 risco: usuário comum funde riscos das mesmas secretarias; relação restrita acompanha", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "risco", "fus4-fica--cs-1", "fus4-dup--cs-1"));
    if (!r.ok) throw new Error(motivoDe(r));
    const rel = await lerRel(fus4Rel.id);
    if (rel.para.id !== "fus4-fica--cs-1" || !rel.restrita) throw new Error("relação do risco não foi repontada");
    const d = await desfazerFusaoNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "risco", "x", "fus4-dup--cs-1"));
    if (!d.ok) throw new Error(motivoDe(d));
  });
  await check("FUS10 risco de secretarias diferentes: só admin da organização funde (usuário com as duas, não)", async () => {
    const comum = await fundirEntidadesNoBanco(bdDe("cat-u12"), pedidoFusao("cat-u12", "risco", "fus4-fica--cs-1", "fus4-outro--cs-2"));
    if (comum.ok) throw new Error("usuário comum não pode alargar a visibilidade de um risco");
    const u12 = catDb("cat-u12");
    const lote = writeBatch(u12);
    lote.update(doc(u12, caminho("org-cat", "risco", "fus4-fica--cs-1")), {
      secretaria_ids: ["cs-1", "cs-2"], sinonimos: ["FUS4-OUTRO--CS-2"], sinonimos_normalizados: ["fus4-outro--cs-2"], atualizado_em: now,
    });
    lote.update(doc(u12, caminho("org-cat", "risco", "fus4-outro--cs-2")), {
      status_registro: "mesclado", mesclado_em: { tipo: "risco", id: "fus4-fica--cs-1" },
      fusao: { fica: { tipo: "risco", id: "fus4-fica--cs-1", nome: "x" }, relacoes: [] }, atualizado_em: now, atualizado_por: "cat-u12",
    });
    await assertFails(lote.commit());
    const adm = await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "risco", "fus4-fica--cs-1", "fus4-outro--cs-2"));
    if (!adm.ok) throw new Error(motivoDe(adm));
    const fica = await lerEnt("risco", "fus4-fica--cs-1");
    if (fica.secretaria_ids.join() !== "cs-1,cs-2") throw new Error("risco devia passar a aparecer nas duas secretarias");
    await assertSucceeds(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "fus4-fica--cs-1"))));
    const d = await desfazerFusaoNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "risco", "x", "fus4-outro--cs-2"));
    if (!d.ok) throw new Error(motivoDe(d));
    await assertFails(getDoc(doc(catDb("cat-u2"), caminho("org-cat", "risco", "fus4-fica--cs-1"))));
  });

  await semearEnt("sistema", "fus5-fica", ["cs-1"], { validacao: validadaPor("cat-u1") });
  await semearEnt("sistema", "fus5-rej", ["cs-1"], { validacao: { ...validadaPor("cat-u1"), status: "rejeitada" } });
  await semearEnt("sistema", "fus5-arq", ["cs-1"], { status_registro: "arquivado" });
  await check("FUS11 rejeitada, arquivada, procedimento e tipos diferentes não se fundem; a validação do que fica não muda", async () => {
    if ((await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "fus5-fica", "fus5-rej"))).ok) throw new Error("rejeitada");
    if ((await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "fus5-fica", "fus5-arq"))).ok) throw new Error("arquivada");
    if ((await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "fus5-fica", "fus5-fica"))).ok) throw new Error("ela mesma");
    if ((await fundirEntidadesNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "fus5-fica", "rel-setor"))).ok) throw new Error("tipos diferentes");
    await semearEnt("sistema", "fus5-ok", ["cs-1"]);
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus5-fica", "fus5-ok"));
    if (!r.ok) throw new Error(motivoDe(r));
    const fica = await lerEnt("sistema", "fus5-fica");
    if (fica.validacao.status !== "validada" || fica.validacao.validado_por_uid !== "cat-u1") throw new Error("validação mudou");
  });
  await check("FUS12 nunca mistura organizações: mesmo id em duas organizações, cada fusão fica na sua", async () => {
    await semearEnt("sistema", "fus6-fica", ["cs-1"]);
    await semearEnt("sistema", "fus6-dup", ["cs-1"]);
    await semearEnt("sistema", "fus6-fica", ["cs-9"], {}, "org-cat2");
    await semearEnt("sistema", "fus6-dup", ["cs-9"], {}, "org-cat2");
    const r = await fundirEntidadesNoBanco(bdDe("cat-ext"), pedidoFusao("cat-ext", "sistema", "fus6-fica", "fus6-dup", "org-cat2"));
    if (!r.ok) throw new Error(motivoDe(r));
    if ((await lerEnt("sistema", "fus6-dup")).status_registro !== "ativo") throw new Error("vazou para a outra organização");
    if ((await lerEnt("sistema", "fus6-dup", "org-cat2")).status_registro !== "mesclado") throw new Error("não fundiu na própria");
    const u1 = catDb("cat-u1");
    await assertFails(updateDoc(doc(u1, caminho("org-cat2", "sistema", "fus6-fica")), { sinonimos: ["x"], atualizado_em: now }));
    const ext = catDb("cat-ext");
    const lote = writeBatch(ext);
    lote.update(doc(ext, caminho("org-cat", "sistema", "fus6-dup")), { status_registro: "mesclado", mesclado_em: { tipo: "sistema", id: "fus6-fica" } });
    await assertFails(lote.commit());
  });
  await check("FUS13 kg_entity_resolutions está bloqueada para todos, até para admin global", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "kg_entity_resolutions/res-fus"), { id: "res-fus", organizacao_id: "org-cat", scope_key: "cs-1", secretaria_ids: ["cs-1"] });
    });
    for (const uid of ["cat-ga", "cat-admin", "cat-u1"]) {
      const db = catDb(uid);
      await assertFails(getDoc(doc(db, "kg_entity_resolutions/res-fus")));
      await assertFails(getDocs(query(collection(db, "kg_entity_resolutions"), where("organizacao_id", "==", "org-cat"))));
      await assertFails(setDoc(doc(db, "kg_entity_resolutions/res-novo"), { id: "res-novo", organizacao_id: "org-cat", scope_key: "cs-1", secretaria_ids: ["cs-1"] }));
      await assertFails(updateDoc(doc(db, "kg_entity_resolutions/res-fus"), { scope_key: "cs-1" }));
      await assertFails(deleteDoc(doc(db, "kg_entity_resolutions/res-fus")));
    }
  });

  await semearEnt("sistema", "fus7-fica", ["cs-1"]);
  await semearEnt("sistema", "fus7-dup", ["cs-1"]);
  await check("FUS14 limite: 150 relações cabem numa fusão de usuário comum; com 151 o app recusa sem gravar", async () => {
    const montar = async (prefixo: string, quantas: number) => {
      await semearEnt("sistema", `${prefixo}-fica`, ["cs-1"]);
      await semearEnt("sistema", `${prefixo}-dup`, ["cs-1"]);
      const alvos = Array.from({ length: quantas }, (_, i) => `${prefixo}-setor-${i}`);
      await env.withSecurityRulesDisabled(async (ctx) => {
        for (const id of alvos) await setDoc(doc(ctx.firestore(), caminho("org-cat", "setor", id)), entidadeBase("setor", id, "org-cat", ["cs-1"]));
      });
      for (const id of alvos) await semearRel(novaRelacao("org-cat", "cat-u1", refRel("setor", id), refRel("sistema", `${prefixo}-dup`), ["cs-1"]));
    };
    await montar("fus8", 150);
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus8-fica", "fus8-dup"));
    if (!r.ok) throw new Error(`150 relações deveriam caber: ${motivoDe(r)}`);
    if ((await lerEnt("sistema", "fus8-dup")).status_registro !== "mesclado") throw new Error("não fundiu");
    await montar("fus9x", 151);
    const demais = await fundirEntidadesNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "fus9x-fica", "fus9x-dup"));
    if (demais.ok) throw new Error("151 relações deveriam ser recusadas");
    if ((await lerEnt("sistema", "fus9x-dup")).status_registro !== "ativo") throw new Error("não pode ter gravado nada");
  });

  console.log("\n== Fusão de entidades: definição escolhida e Desfazer que devolve a validação ==");

  const validadaDef = (uid: string) => ({
    status: "validada",
    validado_por_uid: uid,
    validado_por_nome: uid,
    validado_em: now,
    observacao: null,
    origem: "humano",
  });
  const pendenteDef = { status: "pendente", validado_por_uid: null, validado_por_nome: null, validado_em: null, observacao: null, origem: null };
  const escolhaTexto = { modo: "texto", texto: "Definição final juntando as duas.", origem: "humano" } as const;
  const semearPar = async (prefixo: string, tipo = "sistema", secs = ["cs-1"], orgId = "org-cat") => {
    await semearEnt(tipo, `${prefixo}-fica`, secs, { definicao: "Definição de quem fica.", definicao_origem: "humano", validacao: validadaDef("cat-admin") }, orgId);
    await semearEnt(tipo, `${prefixo}-dup`, secs, { definicao: "Definição da outra." , definicao_origem: "ia" }, orgId);
  };

  await semearPar("def1");
  await check("DEF01 usuário comum funde escolhendo a definição: texto novo e 'a validar' no mesmo lote; registro guarda a validação de antes", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), { ...pedidoFusao("cat-u1", "sistema", "def1-fica", "def1-dup"), definicao: escolhaTexto });
    if (!r.ok) throw new Error(`fusão recusada: ${motivoDe(r)}`);
    const fica = await lerEnt("sistema", "def1-fica");
    const dup = await lerEnt("sistema", "def1-dup");
    if (fica.definicao !== escolhaTexto.texto || fica.validacao.status !== "pendente") throw new Error("definição ou validação erradas");
    const ant = dup.fusao?.definicao_anterior;
    if (!ant || ant.definicao !== "Definição de quem fica." || ant.validacao.validado_por_uid !== "cat-admin" || ant.definicao_depois !== escolhaTexto.texto) {
      throw new Error("registro sem a definição e a validação de antes");
    }
  });
  await check("DEF02 usuário comum (que não foi quem validou) desfaz: definição e validação de antes voltam exatamente", async () => {
    const d = await desfazerFusaoNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "x", "def1-dup"));
    if (!d.ok) throw new Error(`desfazer recusado: ${motivoDe(d)}`);
    if (d.definicao !== "restaurada") throw new Error("devia informar definição restaurada");
    const fica = await lerEnt("sistema", "def1-fica");
    if (fica.definicao !== "Definição de quem fica." || fica.definicao_origem !== "humano") throw new Error("definição não voltou");
    if (JSON.stringify(fica.validacao) !== JSON.stringify(validadaDef("cat-admin"))) throw new Error("validação não voltou igual");
    if ((await lerEnt("sistema", "def1-dup")).status_registro !== "ativo") throw new Error("duplicado não voltou");
  });

  await semearPar("def2");
  await check("DEF03 outras escolhas: 'usar a da outra' e 'manter' (esta não mexe na validação); admin funde e desfaz", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-admin"), { ...pedidoFusao("cat-admin", "sistema", "def2-fica", "def2-dup"), definicao: { modo: "outra" } });
    if (!r.ok) throw new Error(motivoDe(r));
    const fica = await lerEnt("sistema", "def2-fica");
    if (fica.definicao !== "Definição da outra." || fica.definicao_origem !== "ia" || fica.validacao.status !== "pendente") throw new Error("usar a da outra falhou");
    const d = await desfazerFusaoNoBanco(bdDe("cat-admin"), pedidoFusao("cat-admin", "sistema", "x", "def2-dup"));
    if (!d.ok) throw new Error(motivoDe(d));
    if ((await lerEnt("sistema", "def2-fica")).validacao.validado_por_uid !== "cat-admin") throw new Error("admin: validação não voltou");
    const m = await fundirEntidadesNoBanco(bdDe("cat-u1"), { ...pedidoFusao("cat-u1", "sistema", "def2-fica", "def2-dup"), definicao: { modo: "manter" } });
    if (!m.ok) throw new Error(motivoDe(m));
    const f2 = await lerEnt("sistema", "def2-fica");
    if (f2.definicao !== "Definição de quem fica." || f2.validacao.status !== "validada") throw new Error("manter não pode mexer em nada");
    if ((await lerEnt("sistema", "def2-dup")).fusao?.definicao_anterior) throw new Error("manter não guarda definição anterior");
    const d2 = await desfazerFusaoNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "x", "def2-dup"));
    if (!d2.ok || d2.definicao !== "nenhuma") throw new Error("desfazer de fusão sem mudança de definição");
  });

  await semearPar("def3");
  await check("DEF04 definição editada depois da fusão é mantida pelo Desfazer (e fica 'a validar')", async () => {
    const r = await fundirEntidadesNoBanco(bdDe("cat-u1"), { ...pedidoFusao("cat-u1", "sistema", "def3-fica", "def3-dup"), definicao: escolhaTexto });
    if (!r.ok) throw new Error(motivoDe(r));
    await assertSucceeds(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def3-fica")), { definicao: "Editada depois.", definicao_origem: "humano", atualizado_em: now, atualizado_por: "cat-u1" }));
    const d = await desfazerFusaoNoBanco(bdDe("cat-u1"), pedidoFusao("cat-u1", "sistema", "x", "def3-dup"));
    if (!d.ok || d.definicao !== "mantida") throw new Error("devia manter a edição");
    const fica = await lerEnt("sistema", "def3-fica");
    if (fica.definicao !== "Editada depois." || fica.validacao.status !== "pendente") throw new Error("edição perdida ou validação indevida");
  });

  await semearPar("def4");
  await semearPar("def4b");
  await semearPar("def4c", "sistema", ["cs-1", "cs-2"]);
  const fusaoDef4 = await fundirEntidadesNoBanco(bdDe("cat-u1"), { ...pedidoFusao("cat-u1", "sistema", "def4-fica", "def4-dup"), definicao: escolhaTexto });
  if (!fusaoDef4.ok) throw new Error(`preparo DEF: ${motivoDe(fusaoDef4)}`);
  const desfazerNaMao = (uid: string, ficaId: string, dupId: string, ficaCampos: Record<string, unknown>, orgId = "org-cat") => {
    const bd = catDb(uid);
    const lote = writeBatch(bd);
    lote.update(doc(bd, caminho(orgId, "sistema", ficaId)), { atualizado_em: now, atualizado_por: uid, ...ficaCampos });
    lote.update(doc(bd, caminho(orgId, "sistema", dupId)), { status_registro: "ativo", mesclado_em: null, fusao: null, atualizado_em: now, atualizado_por: uid });
    return lote.commit();
  };
  await check("DEF05 negativos: não dá para restaurar validação diferente da guardada, sem desfazer a fusão, ou apontando outro registro", async () => {
    const guardada = validadaDef("cat-admin");
    const outra = { ...validadaDef("cat-admin"), validado_por_nome: "Outro nome" };
    const outroUid = validadaDef("cat-u2");
    // diferente da guardada (nome, outra pessoa, observação)
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: outra, desfeita_fusao_id: "def4-dup" }));
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: outroUid, desfeita_fusao_id: "def4-dup" }));
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: { ...guardada, observacao: "x" }, desfeita_fusao_id: "def4-dup" }));
    // validada de outra pessoa sem ponteiro (o que já era proibido continua proibido)
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: guardada }));
    // restaurar sozinho, sem desfazer a fusão (o registro continua 'mesclado')
    await assertFails(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def4-fica")), { validacao: guardada, desfeita_fusao_id: "def4-dup", atualizado_em: now }));
    await assertFails(updateDoc(doc(catDb("cat-admin"), caminho("org-cat", "sistema", "def4-fica")), { validacao: validadaDef("cat-u2"), desfeita_fusao_id: "def4-dup", atualizado_em: now }));
    // ponteiro para um registro que não é desta fusão / que não existe / que é a própria entidade
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: guardada, desfeita_fusao_id: "def4b-dup" }));
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: guardada, desfeita_fusao_id: "nao-existe" }));
    await assertFails(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: guardada, desfeita_fusao_id: "def4-fica" }));
    if ((await lerEnt("sistema", "def4-dup")).status_registro !== "mesclado") throw new Error("nada disso pode ter gravado");
    if ((await lerEnt("sistema", "def4-fica")).validacao.status !== "pendente") throw new Error("validação não pode ter mudado");
  });
  await check("DEF06 positivo de controle: o mesmo lote, com a validação exata guardada e o ponteiro certo, passa", async () => {
    await assertSucceeds(desfazerNaMao("cat-u1", "def4-fica", "def4-dup", { validacao: validadaDef("cat-admin"), desfeita_fusao_id: "def4-dup" }));
    if ((await lerEnt("sistema", "def4-fica")).validacao.validado_por_uid !== "cat-admin") throw new Error("validação não voltou");
  });
  await check("DEF07 depois de desfeita, a mesma validação não volta a ser aceita por 'ponteiro velho'", async () => {
    await assertSucceeds(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def4-fica")), { validacao: pendenteDef, atualizado_em: now }));
    await assertFails(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def4-fica")), { validacao: validadaDef("cat-admin"), atualizado_em: now }));
    await assertFails(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def4-fica")), { validacao: validadaDef("cat-admin"), desfeita_fusao_id: "def4-dup", atualizado_em: now }));
    await assertFails(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "sistema", "def4-fica")), { validacao: { ...validadaDef("cat-admin"), validado_por_nome: "Z" }, desfeita_fusao_id: "def4-dup", atualizado_em: now }));
    await assertFails(updateDoc(doc(catDb("cat-admin"), caminho("org-cat", "sistema", "def4-fica")), { validacao: validadaDef("cat-u1"), desfeita_fusao_id: "def4-dup", atualizado_em: now }));
  });

  await semearPar("def8");
  await semearPar("def8b", "sistema", ["cs-1", "cs-2"]);
  const fusaoDef8 = await fundirEntidadesNoBanco(bdDe("cat-admin"), { ...pedidoFusao("cat-admin", "sistema", "def8-fica", "def8-dup"), definicao: escolhaTexto });
  if (!fusaoDef8.ok) throw new Error(`preparo DEF8: ${motivoDe(fusaoDef8)}`);
  await check("DEF08 sem permissão: outra secretaria, outra organização e visitante não restauram nada", async () => {
    const guardada = validadaDef("cat-admin");
    await assertFails(desfazerNaMao("cat-u2", "def8-fica", "def8-dup", { validacao: guardada, desfeita_fusao_id: "def8-dup" }));
    await assertFails(desfazerNaMao("cat-ext", "def8-fica", "def8-dup", { validacao: guardada, desfeita_fusao_id: "def8-dup" }));
    const visitante = env.unauthenticatedContext().firestore();
    const lote = writeBatch(visitante);
    lote.update(doc(visitante, caminho("org-cat", "sistema", "def8-fica")), { validacao: guardada, desfeita_fusao_id: "def8-dup" });
    lote.update(doc(visitante, caminho("org-cat", "sistema", "def8-dup")), { status_registro: "ativo", mesclado_em: null, fusao: null });
    await assertFails(lote.commit());
    const d = await desfazerFusaoNoBanco(bdDe("cat-u2"), pedidoFusao("cat-u2", "sistema", "x", "def8-dup"));
    if (d.ok) throw new Error("usuário de outra secretaria não pode desfazer pelo app");
    const e = await desfazerFusaoNoBanco(bdDe("cat-ext"), pedidoFusao("cat-ext", "sistema", "x", "def8-dup"));
    if (e.ok) throw new Error("usuário de outra organização não pode desfazer pelo app");
    if ((await lerEnt("sistema", "def8-dup")).status_registro !== "mesclado") throw new Error("nada pode ter sido gravado");
  });
  await check("DEF09 outra organização: ponteiro para registro de outra organização não vale, nem com o mesmo id", async () => {
    await semearEnt("sistema", "def9-fica", ["cs-9"], { validacao: validadaDef("cat-ext") }, "org-cat2");
    // 'def8-dup' só existe (como mesclado) na org-cat; a regra monta o caminho com a organização da própria entidade
    await assertFails(updateDoc(doc(catDb("cat-ext"), caminho("org-cat2", "sistema", "def9-fica")), {
      validacao: { ...validadaDef("cat-admin") },
      desfeita_fusao_id: "def8-dup",
      atualizado_em: now,
    }));
    await semearEnt("sistema", "def9-fica", ["cs-9"], { validacao: validadaDef("cat-admin") }, "org-cat2");
    await assertFails(updateDoc(doc(catDb("cat-ext"), caminho("org-cat2", "sistema", "def9-fica")), { validacao: pendenteDef, desfeita_fusao_id: "def8-dup", atualizado_em: now }).then(() =>
      updateDoc(doc(catDb("cat-ext"), caminho("org-cat", "sistema", "def8-fica")), { validacao: validadaDef("cat-admin"), desfeita_fusao_id: "def8-dup", atualizado_em: now })
    ));
  });
  await check("DEF10 registro de fusão forjado: a validação 'anterior' tem de ser a que quem fica tem de verdade", async () => {
    await semearPar("def10");
    await semearPar("def10b");
    const dupNome = (await lerEnt("sistema", "def10-dup")).nome;
    const montar = (uid: string, ficaId: string, dupId: string, validacaoAnterior: unknown) => {
      const bd = catDb(uid);
      const lote = writeBatch(bd);
      lote.update(doc(bd, caminho("org-cat", "sistema", ficaId)), {
        sinonimos: [dupNome],
        sinonimos_normalizados: [dupId],
        definicao: "Texto final.",
        definicao_origem: "humano",
        validacao: pendenteDef,
        atualizado_em: now,
        atualizado_por: uid,
      });
      lote.update(doc(bd, caminho("org-cat", "sistema", dupId)), {
        status_registro: "mesclado",
        mesclado_em: { tipo: "sistema", id: ficaId },
        fusao: {
          fica: { tipo: "sistema", id: ficaId, nome: ficaId.toUpperCase() },
          relacoes: [],
          definicao_anterior: { definicao: "Definição de quem fica.", definicao_origem: "humano", validacao: validacaoAnterior, definicao_depois: "Texto final." },
        },
        atualizado_em: now,
        atualizado_por: uid,
      });
      return lote.commit();
    };
    // usuário comum e admin: validação 'anterior' inventada (validada por outra pessoa) é recusada
    await assertFails(montar("cat-u1", "def10-fica", "def10-dup", validadaDef("cat-u2")));
    await assertFails(montar("cat-admin", "def10-fica", "def10-dup", validadaDef("cat-u2")));
    await assertFails(montar("cat-u1", "def10-fica", "def10-dup", pendenteDef));
    await assertFails(montar("cat-u1", "def10-fica", "def10-dup", { ...validadaDef("cat-admin"), observacao: "inventada" }));
    // controle positivo: com a validação verdadeira, o mesmo lote passa (e o registro guarda exatamente ela)
    await assertSucceeds(montar("cat-u1", "def10-fica", "def10-dup", validadaDef("cat-admin")));
    if (JSON.stringify((await lerEnt("sistema", "def10-dup")).fusao.definicao_anterior.validacao) !== JSON.stringify(validadaDef("cat-admin"))) {
      throw new Error("registro com validação diferente");
    }
  });

  const semearRen = async (id: string, validadaPor: string | null, tipo = "setor", orgId = "org-cat", secs = ["cs-1"]) =>
    semearEnt(tipo, id, secs, {
      nome: `Nome ${id}`,
      nome_normalizado: normalizeEntityStem(`Nome ${id}`, tipo as never),
      validacao: validadaPor ? validadaDef(validadaPor) : pendenteDef,
    }, orgId);

  await check("REN1 admin da organização renomeia: nome novo, sinônimo, volta a validar e guarda 'renomeada'", async () => {
    await semearRen("ren1", "cat-admin");
    const ent = (await lerEnt("setor", "ren1")) as never;
    const plano = planejarRenomeacao(ent, "Nome novo ren1", quem("cat-admin"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertSucceeds(updateDoc(doc(catDb("cat-admin"), caminho("org-cat", "setor", "ren1")), plano.campos as never));
    const depois = await lerEnt("setor", "ren1");
    if (depois.nome !== "Nome novo ren1" || depois.validacao.status !== "pendente") throw new Error("renomeação não gravada");
    if (!depois.sinonimos.includes("Nome ren1") || depois.renomeada?.nome_anterior !== "Nome ren1") throw new Error("sinônimo ou histórico ausente");
    if (depois.organizacao_id !== "org-cat") throw new Error("organização mudou");
  });

  await check("REN2 usuário comum NÃO renomeia (nome, nome normalizado nem o campo renomeada)", async () => {
    await semearRen("ren2", null);
    const ent = (await lerEnt("setor", "ren2")) as never;
    const plano = planejarRenomeacao(ent, "Outro nome", quem("cat-u1"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    const ref = doc(catDb("cat-u1"), caminho("org-cat", "setor", "ren2"));
    await assertFails(updateDoc(ref, plano.campos as never));
    await assertFails(updateDoc(ref, { nome: "Outro nome", atualizado_em: now }));
    await assertFails(updateDoc(ref, { nome_normalizado: "outro nome", atualizado_em: now }));
    if ((await lerEnt("setor", "ren2")).nome !== "Nome ren2") throw new Error("nome mudou");
  });

  await check("REN2b limitação conhecida: membro da secretaria grava o campo 'renomeada' sozinho, mas o nome não muda e o app só oferece desfazer se o registro bater com o nome", async () => {
    await semearRen("ren2b", null);
    const ent = (await lerEnt("setor", "ren2b")) as never;
    const plano = planejarRenomeacao(ent, "Nome forjado", quem("cat-u1"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertSucceeds(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "setor", "ren2b")), { renomeada: plano.renomeada, atualizado_em: now } as never));
    const depois = (await lerEnt("setor", "ren2b")) as never;
    if ((depois as { nome: string }).nome !== "Nome ren2b") throw new Error("nome mudou");
    if (renomeacaoQuePodeDesfazer(depois)) throw new Error("registro forjado não deveria permitir desfazer");
  });

  await check("REN3 admin de outra organização não renomeia, e a organização não troca de dono", async () => {
    await semearRen("ren3", null);
    const ent = (await lerEnt("setor", "ren3")) as never;
    const plano = planejarRenomeacao(ent, "Nome de fora", quem("cat-admin"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertFails(updateDoc(doc(catDb("cat-ext"), caminho("org-cat", "setor", "ren3")), plano.campos as never));
    await semearRen("ren3b", null, "setor", "org-cat2", ["cs-9"]);
    await assertFails(updateDoc(doc(catDb("cat-admin"), caminho("org-cat2", "setor", "ren3b")), plano.campos as never));
    await assertFails(updateDoc(doc(catDb("cat-admin"), caminho("org-cat", "setor", "ren3")), { ...plano.campos, organizacao_id: "org-cat2" } as never));
  });

  await check("REN4 desfazer: o admin volta nome e sinônimos, e a própria validação volta junto", async () => {
    await semearRen("ren4", "cat-admin");
    const adminDb = catDb("cat-admin");
    const ref = doc(adminDb, caminho("org-cat", "setor", "ren4"));
    const plano = planejarRenomeacao((await lerEnt("setor", "ren4")) as never, "Nome novo ren4", quem("cat-admin"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertSucceeds(updateDoc(ref, plano.campos as never));
    const desfazer = planejarDesfazerRenomeacao((await lerEnt("setor", "ren4")) as never, quem("cat-admin"), now);
    if (desfazer.ok === false) throw new Error(desfazer.motivo);
    if (desfazer.validacao !== "restaurada") throw new Error("deveria restaurar a validação do próprio admin");
    await assertSucceeds(updateDoc(ref, desfazer.campos as never));
    const depois = await lerEnt("setor", "ren4");
    if (depois.nome !== "Nome ren4" || depois.renomeada !== null || depois.sinonimos.includes("Nome ren4")) throw new Error("não voltou ao que era");
    if (depois.validacao.status !== "validada") throw new Error("validação não voltou");
  });

  await check("REN5 limitação: validação dada por OUTRA pessoa não volta no desfazer (as rules recusam); fica a validar", async () => {
    await semearRen("ren5", "cat-u2");
    const ref = doc(catDb("cat-admin"), caminho("org-cat", "setor", "ren5"));
    const plano = planejarRenomeacao((await lerEnt("setor", "ren5")) as never, "Nome novo ren5", quem("cat-admin"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertSucceeds(updateDoc(ref, plano.campos as never));
    const atual = (await lerEnt("setor", "ren5")) as never;
    const desfazer = planejarDesfazerRenomeacao(atual, quem("cat-admin"), now);
    if (desfazer.ok === false) throw new Error(desfazer.motivo);
    if (desfazer.validacao !== "outra_pessoa") throw new Error("deveria avisar que a validação era de outra pessoa");
    await assertFails(updateDoc(ref, { ...desfazer.campos, validacao: plano.renomeada.validacao_anterior } as never));
    await assertSucceeds(updateDoc(ref, desfazer.campos as never));
    const depois = await lerEnt("setor", "ren5");
    if (depois.nome !== "Nome ren5" || depois.validacao.status !== "pendente") throw new Error("deveria voltar a validar");
  });

  await check("REN6 desfazer por usuário comum é recusado", async () => {
    await semearRen("ren6", null);
    const plano = planejarRenomeacao((await lerEnt("setor", "ren6")) as never, "Nome novo ren6", quem("cat-admin"), now);
    if (plano.ok === false) throw new Error(plano.motivo);
    await assertSucceeds(updateDoc(doc(catDb("cat-admin"), caminho("org-cat", "setor", "ren6")), plano.campos as never));
    const desfazer = planejarDesfazerRenomeacao((await lerEnt("setor", "ren6")) as never, quem("cat-u1"), now);
    if (desfazer.ok === false) throw new Error(desfazer.motivo);
    await assertFails(updateDoc(doc(catDb("cat-u1"), caminho("org-cat", "setor", "ren6")), desfazer.campos as never));
  });

  console.log("\n== _meta — versões e snapshots ==");

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "organizacoes/org-prefeitura-sjc"), org("org-prefeitura-sjc", "admin-global"));
    await setDoc(doc(db, "organizacoes/org-emplog-mxjng87z"), org("org-emplog-mxjng87z", "admin-global"));
    await setDoc(
      doc(db, "organizacoes/org-prefeitura-sjc/membros/user-a"),
      membro("user-a", "org-prefeitura-sjc", "usuario", ["sec-a"])
    );
    await setDoc(
      doc(db, "organizacoes/org-emplog-mxjng87z/membros/user-b"),
      membro("user-b", "org-emplog-mxjng87z", "usuario", ["sec-b"])
    );
    await setDoc(
      doc(db, "organizacoes/org-prefeitura-sjc/membros/admin-org-a"),
      membro("admin-org-a", "org-prefeitura-sjc", "admin")
    );
  });

  await check("META1 membro lê versoes da própria org e não da outra", async () => {
    const dbA = env.authenticatedContext("user-a").firestore();
    await assertSucceeds(
      setDoc(doc(dbA, "organizacoes/org-prefeitura-sjc/_meta/versoes"), {
        catalogo_versao: increment(1),
        atualizado_em: now,
      }, { merge: true })
    );
    await assertSucceeds(getDoc(doc(dbA, "organizacoes/org-prefeitura-sjc/_meta/versoes")));
    await assertFails(getDoc(doc(dbA, "organizacoes/org-emplog-mxjng87z/_meta/versoes")));
  });

  await check("META2 membro da empresa não lê nem grava versoes da Prefeitura", async () => {
    const dbB = env.authenticatedContext("user-b").firestore();
    await assertFails(getDoc(doc(dbB, "organizacoes/org-prefeitura-sjc/_meta/versoes")));
    await assertFails(
      setDoc(doc(dbB, "organizacoes/org-prefeitura-sjc/_meta/versoes"), {
        catalogo_versao: increment(1),
        atualizado_em: now,
      }, { merge: true })
    );
  });

  await check("META3 membro comum não lê snapshot completo; admin da org lê e grava", async () => {
    const userDb = env.authenticatedContext("user-a").firestore();
    const adminDb = env.authenticatedContext("admin-org-a").firestore();
    const snap = {
      organizacao_id: "org-prefeitura-sjc",
      tipo: "snapshot_catalogo",
      versao: 1,
      chunks: 1,
      encoding: "gzip-base64",
      atualizado_em: now,
      payload: "H4sIAAAAAAAAAPvPBgBH3Y/5AgAAAA==",
    };
    await assertFails(setDoc(doc(userDb, "organizacoes/org-prefeitura-sjc/_meta/snapshot_catalogo"), snap));
    await assertSucceeds(setDoc(doc(adminDb, "organizacoes/org-prefeitura-sjc/_meta/snapshot_catalogo"), snap));
    await assertSucceeds(getDoc(doc(adminDb, "organizacoes/org-prefeitura-sjc/_meta/snapshot_catalogo")));
    await assertFails(getDoc(doc(userDb, "organizacoes/org-prefeitura-sjc/_meta/snapshot_catalogo")));
    const dbB = env.authenticatedContext("user-b").firestore();
    await assertFails(getDoc(doc(dbB, "organizacoes/org-prefeitura-sjc/_meta/snapshot_catalogo")));
  });

  await check("META4 versão só sobe de um em um; salto arbitrário é recusado", async () => {
    const dbA = env.authenticatedContext("user-a").firestore();
    await assertFails(
      setDoc(doc(dbA, "organizacoes/org-prefeitura-sjc/_meta/versoes"), {
        catalogo_versao: 99,
        atualizado_em: now,
      }, { merge: true })
    );
    await assertSucceeds(
      setDoc(doc(dbA, "organizacoes/org-prefeitura-sjc/_meta/versoes"), {
        relacoes_versao: increment(1),
        atualizado_em: now,
      }, { merge: true })
    );
  });

  console.log("\n== Numeração dos POPIs (counters) ==");

  const semearNumeracao = (alvo: RulesTestEnvironment) =>
    alvo.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users/num-global"), profile("num-global", "admin"));
      for (const uid of ["num-admin", "num-u1", "num-u2", "num-fora"]) {
        await setDoc(doc(db, `users/${uid}`), profile(uid, "usuario"));
      }
      for (const orgId of ["org-num", "org-num-2"]) await setDoc(doc(db, `organizacoes/${orgId}`), org(orgId, "num-global"));
      await setDoc(doc(db, "organizacoes/org-num/membros/num-admin"), membro("num-admin", "org-num", "admin"));
      await setDoc(doc(db, "organizacoes/org-num/membros/num-u1"), membro("num-u1", "org-num", "usuario", ["num-sec"]));
      await setDoc(doc(db, "organizacoes/org-num/membros/num-u2"), membro("num-u2", "org-num", "usuario", ["num-sec"]));
      await setDoc(doc(db, "organizacoes/org-num-2/membros/num-fora"), membro("num-fora", "org-num-2", "usuario", ["num-sec-2"]));
      await setDoc(doc(db, "secretarias/num-sec"), secretaria("num-sec", "org-num"));
      await setDoc(doc(db, "secretarias/num-sec-2"), secretaria("num-sec-2", "org-num-2"));
      for (const seq of [3, 5]) {
        await setDoc(doc(db, `popis/num-${seq}`), {
          ...popi(`num-${seq}`, "num-sec", "num-u1", "org-num"),
          sequential_number: seq,
        });
      }
    });
  await semearNumeracao(env);
  const numDb = (uid: string) => env.authenticatedContext(uid).firestore() as never as Firestore;
  const pedidoNum = { organizacaoId: "org-num", secretariaId: "num-sec", ano: 2026 };

  await check("NUM1 criações simultâneas recebem números diferentes, a partir do maior existente", async () => {
    const pessoas = ["num-u1", "num-u2", "num-admin", "num-u1", "num-u2", "num-global"];
    const numeros = await Promise.all(pessoas.map((uid) => reservarSequencia(numDb(uid), pedidoNum)));
    const ordenados = [...numeros].sort((a, b) => a - b).join();
    if (ordenados !== "6,7,8,9,10,11") throw new Error(`números: ${ordenados}`);
  });

  await check("NUM2 excluir o último POPI não devolve o número dele", async () => {
    const db = numDb("num-u1");
    const sequencia = await reservarSequencia(db, pedidoNum);
    const ref = doc(db, "popis/num-ultimo");
    await assertSucceeds(setDoc(ref, { ...popi("num-ultimo", "num-sec", "num-u1", "org-num"), sequential_number: sequencia }));
    await assertSucceeds(deleteDoc(ref));
    const seguinte = await reservarSequencia(db, pedidoNum);
    if (seguinte !== sequencia + 1) throw new Error(`esperava ${sequencia + 1}, veio ${seguinte}`);
  });

  await check("NUM3 ano novo recomeça do 1 e número já conhecido pelo app é respeitado", async () => {
    const db = numDb("num-u1");
    const primeiro = await reservarSequencia(db, { ...pedidoNum, ano: 2027 });
    const depois = await reservarSequencia(db, { ...pedidoNum, ano: 2027, maiorConhecido: 20 });
    if (primeiro !== 1 || depois !== 21) throw new Error(`veio ${primeiro} e ${depois}`);
  });

  await check("NUM4 contador não desce, não repete, não é apagado nem listado", async () => {
    const db = numDb("num-admin");
    const ref = doc(db, "counters/num-sec_2026");
    const atual = (await getDoc(ref)).data() as { last_number: number };
    await assertFails(updateDoc(ref, { last_number: atual.last_number - 1 }));
    await assertFails(updateDoc(ref, { last_number: atual.last_number, updated_at: "2026-02-02T00:00:00.000Z" }));
    await assertFails(deleteDoc(ref));
    await assertFails(getDocs(collection(db, "counters")));
  });

  await check("NUM5 quem não acessa a secretaria não lê nem move o contador dela", async () => {
    const db = numDb("num-fora");
    await assertFails(getDoc(doc(db, "counters/num-sec_2026")));
    const contador = (id: string, extra: Record<string, unknown>) => ({
      id, organizacao_id: "org-num-2", secretaria_id: "num-sec-2", year: 2026, last_number: 1, updated_at: now, ...extra,
    });
    await assertFails(setDoc(doc(db, "counters/num-sec_2030"), contador("num-sec_2030", { organizacao_id: "org-num", secretaria_id: "num-sec", year: 2030 })));
    // Secretaria alheia declarada na própria organização, e id que não corresponde à secretaria.
    await assertFails(setDoc(doc(db, "counters/num-sec_2030"), contador("num-sec_2030", { secretaria_id: "num-sec", year: 2030 })));
    await assertFails(setDoc(doc(db, "counters/num-sec_2030"), contador("num-sec_2030", { year: 2030 })));
    await assertSucceeds(setDoc(doc(db, "counters/num-sec-2_2026"), contador("num-sec-2_2026", {})));
  });

  await check("NUM6 mover de organização renumera; fora disso a sequência não muda", async () => {
    const global = numDb("num-global");
    await assertFails(updateDoc(doc(numDb("num-u1"), "popis/num-5"), { sequential_number: 50 }));
    await assertFails(updateDoc(doc(numDb("num-admin"), "popis/num-5"), { sequential_number: 50 }));
    await assertFails(updateDoc(doc(global, "popis/num-5"), { sequential_number: 50 }));
    const sequencia = await reservarSequencia(global, { organizacaoId: "org-num-2", secretariaId: "num-sec-2", ano: 2026 });
    if (sequencia !== 2) throw new Error(`esperava 2, veio ${sequencia}`);
    const destino = { organizacao_id: "org-num-2", secretaria_id: "num-sec-2", sequential_number: sequencia };
    await assertFails(updateDoc(doc(numDb("num-admin"), "popis/num-5"), destino));
    await assertFails(updateDoc(doc(global, "popis/num-5"), { ...destino, year: 2027 }));
    await assertSucceeds(updateDoc(doc(global, "popis/num-5"), destino));
  });

  // Entre o deploy do app e a publicação das rules, `counters` ainda não está liberado.
  const envSemContador = await initializeTestEnvironment({
    projectId: `${PROJECT_ID}-sem-contador`,
    firestore: {
      rules: readFileSync(RULES_PATH, "utf8").replace("match /counters/{counterId}", "match /counters_desligado/{counterId}"),
      host: "127.0.0.1",
      port: 8080,
    },
  });
  await envSemContador.clearFirestore();
  await semearNumeracao(envSemContador);

  await check("NUM7 sem as rules novas, criar POPI segue o maior número do banco; reservar avisa", async () => {
    const db = envSemContador.authenticatedContext("num-u1").firestore() as never as Firestore;
    const sequencia = await gerarSequenciaDeCriacao(db, { ...pedidoNum, maiorConhecido: 3 });
    if (sequencia !== 6) throw new Error(`esperava 6, veio ${sequencia}`);
    await reservarSequencia(db, pedidoNum).then(
      () => { throw new Error("deveria recusar"); },
      (err) => { if (!(err instanceof ContadorIndisponivelError)) throw err; }
    );
  });
  await envSemContador.cleanup();

  await env.cleanup();

  console.log(`\nResultado: ${passed} ok, ${failed} falha(s)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
