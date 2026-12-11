/**
 * Reprodução do permission-denied da Kamilla (POPI Generator / mapeamento).
 *
 * Cenário: rules fase B (docs/firestore.rules.latest ou FIRESTORE_RULES_PATH),
 * admin com Gmail pessoal, id popi-gen-*, secretaria Controladoria.
 *
 * Uso:
 *   FIRESTORE_RULES_PATH=/path/to/rules \
 *     firebase emulators:exec --only firestore "npx tsx scripts/repro-kamilla-firestore.mts"
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, setDoc } from "firebase/firestore";

const PROJECT_ID = "popi-kamilla-repro";
const RULES_PATH = resolve(
  process.env.FIRESTORE_RULES_PATH ||
    resolve(process.cwd(), "firestore.rules")
);

const now = "2026-03-11T12:00:00.000Z";
const ORG_SJC = "org-prefeitura-sjc";
const SEC_CTRL = "sec-controladoria";
const POPI_ID = "popi-gen-1797027628140";
const KAMILLA_UID = "uid-kamilla-ferreira";
const KAMILLA_EMAIL = "kamilla.ar.ferreira@gmail.com";
const KAMILLA_EMAIL_UPPER = "Kamilla.AR.Ferreira@Gmail.com";

function profile(
  uid: string,
  email: string,
  role: "admin" | "usuario",
  opts: { active?: boolean; secretarias?: string[] } = {}
) {
  return {
    uid,
    email,
    display_name: "Kamilla Ferreira",
    photo_url: null,
    role,
    secretaria_ids: opts.secretarias ?? [],
    active: opts.active ?? true,
    created_at: now,
    updated_at: now,
  };
}

function orgDoc() {
  return {
    id: ORG_SJC,
    nome: "Prefeitura de São José dos Campos",
    nome_oficial: "Prefeitura Municipal de São José dos Campos",
    sigla: "PMSJC",
    tipo: "prefeitura",
    active: true,
    created_at: now,
    updated_at: now,
    created_by: "uid-bootstrap",
  };
}

function membro(
  uid: string,
  email: string,
  role: "admin" | "usuario",
  secretarias: string[] = []
) {
  return {
    uid,
    organizacao_id: ORG_SJC,
    email,
    display_name: "Kamilla Ferreira",
    role,
    secretaria_ids: secretarias,
    active: true,
    created_at: now,
    updated_at: now,
    added_by: "uid-bootstrap",
  };
}

function secretaria(orgId?: string) {
  return {
    id: SEC_CTRL,
    name: "Controladoria",
    official_name: "Controladoria Geral do Município",
    acronym: "CGM",
    active: true,
    created_at: now,
    updated_at: now,
    ...(orgId ? { organizacao_id: orgId } : {}),
  };
}

/** Payload como o Generator monta em handleSavePOPIForm (main). */
function popiPayload(opts: {
  uid: string;
  email: string;
  orgId?: string;
  title?: string;
}) {
  return {
    id: POPI_ID,
    report_number: "Controladoria - Nº 007 - 2026",
    sequential_number: 7,
    year: 2026,
    secretaria_id: SEC_CTRL,
    secretaria_name: "Controladoria",
    ...(opts.orgId ? { organizacao_id: opts.orgId } : {}),
    title: opts.title || "Coordenação das respostas do IEG-M",
    department: "Controladoria",
    division: "CONTROLADORIA GERAL DO MUNICÍPIO",
    status: "rascunho",
    routine_category: "",
    improvement_categories: [],
    created_by: opts.uid,
    created_by_email: opts.email,
    created_by_name: "Kamilla Ferreira",
    updated_by: opts.uid,
    created_at: now,
    updated_at: now,
    approved_at: null,
    archived_at: null,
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

async function seedBase(
  env: RulesTestEnvironment,
  opts: {
    kamillaRole: "admin" | "usuario";
    kamillaEmail: string;
    withMembership: boolean;
    memberEmail?: string;
    secretariaOrg?: string;
    existingPopiOrg?: string | null;
  }
) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(
      doc(db, `users/${KAMILLA_UID}`),
      profile(KAMILLA_UID, opts.kamillaEmail, opts.kamillaRole, {
        secretarias: opts.kamillaRole === "usuario" ? [SEC_CTRL] : [],
      })
    );
    await setDoc(doc(db, `organizacoes/${ORG_SJC}`), orgDoc());
    if (opts.withMembership) {
      await setDoc(
        doc(db, `organizacoes/${ORG_SJC}/membros/${KAMILLA_UID}`),
        membro(
          KAMILLA_UID,
          opts.memberEmail ?? opts.kamillaEmail,
          "admin",
          [SEC_CTRL]
        )
      );
    }
    await setDoc(
      doc(db, `secretarias/${SEC_CTRL}`),
      secretaria(opts.secretariaOrg)
    );
    if (opts.existingPopiOrg !== null && opts.existingPopiOrg !== undefined) {
      await setDoc(
        doc(db, `popis/${POPI_ID}`),
        popiPayload({
          uid: KAMILLA_UID,
          email: opts.kamillaEmail,
          orgId: opts.existingPopiOrg || undefined,
        })
      );
    } else if (opts.existingPopiOrg === null) {
      // POPI legado sem organizacao_id (pré-migração)
      await setDoc(
        doc(db, `popis/${POPI_ID}`),
        popiPayload({ uid: KAMILLA_UID, email: opts.kamillaEmail })
      );
    }
  });
}

async function main() {
  console.log(`Rules: ${RULES_PATH}`);
  const rules = readFileSync(RULES_PATH, "utf8");
  // Comentários da fase A também mencionam "fase B"; use o cabeçalho da seção.
  const isPhaseB =
    rules.includes("ORGANIZAÇÕES (fase B") ||
    rules.includes("canAccessSecretariaIn");
  console.log(`Detectado: ${isPhaseB ? "fase B (estrito)" : "fase A / outro"}`);

  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: "127.0.0.1",
      port: 8080,
    },
  });

  console.log("\n== Hipótese e-mail / domínio ==");

  await seedBase(env, {
    kamillaRole: "admin",
    kamillaEmail: KAMILLA_EMAIL,
    withMembership: true,
    secretariaOrg: ORG_SJC,
    existingPopiOrg: undefined,
  });
  await check(
    "Admin Gmail + org_id no write → create permitido (e-mail NÃO bloqueia)",
    async () => {
      const db = env.authenticatedContext(KAMILLA_UID).firestore();
      await assertSucceeds(
        setDoc(
          doc(db, `popis/${POPI_ID}`),
          popiPayload({
            uid: KAMILLA_UID,
            email: KAMILLA_EMAIL,
            orgId: ORG_SJC,
          })
        )
      );
    }
  );

  await seedBase(env, {
    kamillaRole: "admin",
    kamillaEmail: KAMILLA_EMAIL_UPPER,
    withMembership: true,
    memberEmail: KAMILLA_EMAIL,
    secretariaOrg: ORG_SJC,
    existingPopiOrg: undefined,
  });
  await check(
    "E-mail em caixa diferente no perfil vs membro → create com org_id ok",
    async () => {
      const db = env.authenticatedContext(KAMILLA_UID).firestore();
      await assertSucceeds(
        setDoc(
          doc(db, `popis/${POPI_ID}`),
          popiPayload({
            uid: KAMILLA_UID,
            email: KAMILLA_EMAIL_UPPER,
            orgId: ORG_SJC,
          })
        )
      );
    }
  );

  console.log("\n== Update versão #2 (com e sem organizacao_id no payload) ==");

  await seedBase(env, {
    kamillaRole: "admin",
    kamillaEmail: KAMILLA_EMAIL,
    withMembership: true,
    secretariaOrg: ORG_SJC,
    existingPopiOrg: ORG_SJC,
  });
  await check(
    "Update versão #2: setDoc full SEM organizacao_id (local sem org) → negado",
    async () => {
      const db = env.authenticatedContext(KAMILLA_UID).firestore();
      // Generator faz setDoc do documento inteiro; se o estado local perdeu org_id, some do payload
      await assertFails(
        setDoc(
          doc(db, `popis/${POPI_ID}`),
          popiPayload({
            uid: KAMILLA_UID,
            email: KAMILLA_EMAIL,
            title: "Coordenação das respostas do IEG-M (editado)",
          })
        )
      );
    }
  );

  await seedBase(env, {
    kamillaRole: "admin",
    kamillaEmail: KAMILLA_EMAIL,
    withMembership: true,
    secretariaOrg: ORG_SJC,
    existingPopiOrg: ORG_SJC,
  });
  await check(
    "Update versão #2 COM organizacao_id → permitido",
    async () => {
      const db = env.authenticatedContext(KAMILLA_UID).firestore();
      await assertSucceeds(
        setDoc(
          doc(db, `popis/${POPI_ID}`),
          popiPayload({
            uid: KAMILLA_UID,
            email: KAMILLA_EMAIL,
            orgId: ORG_SJC,
            title: "Coordenação das respostas do IEG-M (editado)",
          })
        )
      );
    }
  );

  console.log("\n== Admin global / membership ==");

  await seedBase(env, {
    kamillaRole: "admin",
    kamillaEmail: KAMILLA_EMAIL,
    withMembership: false,
    secretariaOrg: ORG_SJC,
    existingPopiOrg: undefined,
  });
  await check(
    "Admin global SEM membro da org, write COM org_id → permitido",
    async () => {
      const db = env.authenticatedContext(KAMILLA_UID).firestore();
      await assertSucceeds(
        setDoc(
          doc(db, `popis/${POPI_ID}`),
          popiPayload({
            uid: KAMILLA_UID,
            email: KAMILLA_EMAIL,
            orgId: ORG_SJC,
          })
        )
      );
    }
  );

  if (isPhaseB) {
    console.log("\n== Fase B — negações específicas ==");

    await seedBase(env, {
      kamillaRole: "admin",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: true,
      secretariaOrg: ORG_SJC,
      existingPopiOrg: undefined,
    });
    await check(
      "Admin + Gmail + popi-gen-* SEM organizacao_id → CREATE negado",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertFails(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({ uid: KAMILLA_UID, email: KAMILLA_EMAIL })
          )
        );
      }
    );

    await seedBase(env, {
      kamillaRole: "admin",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: true,
      secretariaOrg: undefined,
      existingPopiOrg: undefined,
    });
    await check(
      "Write COM org_id mas secretaria sem organizacao_id → negado (secretariaDaOrg)",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertFails(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({
              uid: KAMILLA_UID,
              email: KAMILLA_EMAIL,
              orgId: ORG_SJC,
            })
          )
        );
      }
    );

    await seedBase(env, {
      kamillaRole: "admin",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: false,
      secretariaOrg: ORG_SJC,
      existingPopiOrg: undefined,
    });
    await check(
      "Admin global SEM membro, write SEM org_id → negado",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertFails(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({ uid: KAMILLA_UID, email: KAMILLA_EMAIL })
          )
        );
      }
    );

    await seedBase(env, {
      kamillaRole: "usuario",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: true,
      secretariaOrg: ORG_SJC,
      existingPopiOrg: undefined,
    });
    await check(
      "Membro admin da org, write COM org_id → permitido",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertSucceeds(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({
              uid: KAMILLA_UID,
              email: KAMILLA_EMAIL,
              orgId: ORG_SJC,
            })
          )
        );
      }
    );

    await seedBase(env, {
      kamillaRole: "usuario",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: false,
      secretariaOrg: ORG_SJC,
      existingPopiOrg: undefined,
    });
    await check(
      "users.role=usuario SEM membership, write COM org_id → negado",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertFails(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({
              uid: KAMILLA_UID,
              email: KAMILLA_EMAIL,
              orgId: ORG_SJC,
            })
          )
        );
      }
    );
  } else {
    console.log("\n== Controle fase A ==");
    await seedBase(env, {
      kamillaRole: "admin",
      kamillaEmail: KAMILLA_EMAIL,
      withMembership: false,
      secretariaOrg: ORG_SJC,
      existingPopiOrg: undefined,
    });
    await check(
      "Fase A: admin create SEM organizacao_id → permitido",
      async () => {
        const db = env.authenticatedContext(KAMILLA_UID).firestore();
        await assertSucceeds(
          setDoc(
            doc(db, `popis/${POPI_ID}`),
            popiPayload({ uid: KAMILLA_UID, email: KAMILLA_EMAIL })
          )
        );
      }
    );
  }

  await env.cleanup();
  console.log(`\nResultado: ${passed} ok, ${failed} falha(s)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
