/**
 * Migração: cria a organização inicial e preenche `organizacao_id` nos docs existentes.
 *
 * Credencial (na máquina do usuário):
 *   gcloud auth application-default login
 *   # ou GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
 *
 * Modos:
 *   npx tsx scripts/migrate-organizacoes.mts --dry-run
 *   npx tsx scripts/migrate-organizacoes.mts --backup
 *   npx tsx scripts/migrate-organizacoes.mts --apply --org-id=org-prefeitura-sjc
 *   npx tsx scripts/migrate-organizacoes.mts --verify
 *   npx tsx scripts/migrate-organizacoes.mts --rollback --backup-file=backups/organizacoes-....json
 *
 * Defaults (decisão do usuário): Prefeitura de São José dos Campos.
 * Idempotente: só grava onde `organizacao_id` ainda está ausente.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { initializeApp, applicationDefault, getApps } from "firebase-admin/app";
import {
  getFirestore,
  FieldValue,
  type Firestore,
  type DocumentReference,
  type DocumentData,
  type WriteBatch,
} from "firebase-admin/firestore";

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "popi-5768a";

const DEFAULTS = {
  orgId: "org-prefeitura-sjc",
  orgNome: "Prefeitura de São José dos Campos",
  orgNomeOficial: "Prefeitura Municipal de São José dos Campos",
  orgSigla: "PMSJC",
  orgTipo: "prefeitura" as const,
};

const COLLECTIONS_WITH_ORG = [
  "secretarias",
  "popis",
  "popi_intelligence",
  "kg_entity_resolutions",
  "kg_cross_relations",
  "kg_validations",
  "kg_diagnostics",
  "kg_runs",
] as const;

type Mode = "dry-run" | "backup" | "apply" | "verify" | "rollback";

interface CliArgs {
  mode: Mode;
  orgId: string;
  orgNome: string;
  orgNomeOficial: string;
  orgSigla: string;
  orgTipo: string;
  backupFile?: string;
}

interface BackupDoc {
  path: string;
  before: Record<string, unknown> | null;
}

interface BackupFile {
  created_at: string;
  project_id: string;
  org_id: string;
  docs: BackupDoc[];
}

function parseArgs(argv: string[]): CliArgs {
  const flags = new Set(argv.filter((a) => a.startsWith("--") && !a.includes("=")));
  const kv = Object.fromEntries(
    argv
      .filter((a) => a.startsWith("--") && a.includes("="))
      .map((a) => {
        const i = a.indexOf("=");
        return [a.slice(2, i), a.slice(i + 1)];
      })
  );

  let mode: Mode = "dry-run";
  if (flags.has("--apply")) mode = "apply";
  else if (flags.has("--backup")) mode = "backup";
  else if (flags.has("--verify")) mode = "verify";
  else if (flags.has("--rollback")) mode = "rollback";
  else if (flags.has("--dry-run")) mode = "dry-run";

  return {
    mode,
    orgId: kv["org-id"] || DEFAULTS.orgId,
    orgNome: kv["org-nome"] || DEFAULTS.orgNome,
    orgNomeOficial: kv["org-nome-oficial"] || DEFAULTS.orgNomeOficial,
    orgSigla: kv["org-sigla"] || DEFAULTS.orgSigla,
    orgTipo: kv["org-tipo"] || DEFAULTS.orgTipo,
    backupFile: kv["backup-file"],
  };
}

function initDb(): Firestore {
  if (!getApps().length) {
    initializeApp({
      credential: applicationDefault(),
      projectId: PROJECT_ID,
    });
  }
  return getFirestore();
}

async function commitInChunks(
  db: Firestore,
  ops: Array<(batch: WriteBatch) => void>,
  dryRun: boolean
): Promise<number> {
  if (dryRun || ops.length === 0) return ops.length;
  let written = 0;
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    const slice = ops.slice(i, i + 400);
    for (const op of slice) op(batch);
    await batch.commit();
    written += slice.length;
  }
  return written;
}

async function collectMissingOrgDocs(
  db: Firestore,
  orgId: string
): Promise<{ path: string; ref: DocumentReference; data: DocumentData }[]> {
  const out: {
    path: string;
    ref: DocumentReference;
    data: DocumentData;
  }[] = [];

  for (const col of COLLECTIONS_WITH_ORG) {
    const snap = await db.collection(col).get();
    for (const doc of snap.docs) {
      const data = doc.data();
      if (!data.organizacao_id) {
        out.push({ path: `${col}/${doc.id}`, ref: doc.ref, data });
      } else if (data.organizacao_id !== orgId) {
        console.warn(
          `  ! ${col}/${doc.id} já tem organizacao_id=${data.organizacao_id} (diferente de ${orgId}) — ignorado`
        );
      }
    }
  }

  // Fallback kg_extraction sob popis/*/classifications
  const popis = await db.collection("popis").get();
  for (const popi of popis.docs) {
    const kgRef = popi.ref.collection("classifications").doc("kg_extraction");
    const kgSnap = await kgRef.get();
    if (kgSnap.exists) {
      const data = kgSnap.data() || {};
      if (!data.organizacao_id) {
        out.push({
          path: `popis/${popi.id}/classifications/kg_extraction`,
          ref: kgRef,
          data,
        });
      }
    }
  }

  return out;
}

async function dryRunReport(db: Firestore, args: CliArgs) {
  console.log(`Projeto: ${PROJECT_ID}`);
  console.log(`Org alvo: ${args.orgId} — ${args.orgNome} (${args.orgSigla})`);

  const orgSnap = await db.doc(`organizacoes/${args.orgId}`).get();
  console.log(`\nOrganização ${args.orgId}: ${orgSnap.exists ? "já existe" : "será criada"}`);

  const missing = await collectMissingOrgDocs(db, args.orgId);
  const byCol = new Map<string, number>();
  for (const m of missing) {
    const col = m.path.split("/")[0];
    byCol.set(col, (byCol.get(col) || 0) + 1);
  }
  console.log("\nDocumentos sem organizacao_id:");
  if (missing.length === 0) console.log("  (nenhum)");
  for (const [col, n] of [...byCol.entries()].sort()) {
    console.log(`  ${col}: ${n}`);
  }

  const users = await db.collection("users").get();
  let active = 0;
  let pending = 0;
  let withoutSec = 0;
  const problems: string[] = [];

  for (const u of users.docs) {
    const data = u.data();
    if (data.active === false) {
      pending++;
      continue;
    }
    active++;
    const secs: string[] = Array.isArray(data.secretaria_ids) ? data.secretaria_ids : [];
    if (secs.length === 0 && data.role !== "admin") {
      withoutSec++;
      problems.push(`usuário ativo sem secretaria: ${u.id} (${data.email || "?"})`);
    }
    const memberRef = db.doc(`organizacoes/${args.orgId}/membros/${u.id}`);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) {
      console.log(
        `  vínculo a criar: ${u.id} role=${data.role} secretarias=${secs.length}`
      );
    }
  }

  // POPIs com secretaria inexistente
  const secs = await db.collection("secretarias").get();
  const secIds = new Set(secs.docs.map((d) => d.id));
  const popis = await db.collection("popis").get();
  for (const p of popis.docs) {
    const sid = p.data().secretaria_id;
    if (sid && !secIds.has(sid)) {
      problems.push(`POPI ${p.id} aponta secretaria inexistente: ${sid}`);
    }
  }

  console.log(`\nUsuários: ${active} ativos, ${pending} pendentes, ${withoutSec} ativos sem secretaria`);
  if (problems.length) {
    console.log("\nProblemas:");
    for (const p of problems) console.log(`  ! ${p}`);
  } else {
    console.log("\nNenhum problema estrutural encontrado.");
  }
}

async function makeBackup(db: Firestore, args: CliArgs): Promise<string> {
  const docs: BackupDoc[] = [];
  const missing = await collectMissingOrgDocs(db, args.orgId);
  for (const m of missing) {
    docs.push({
      path: m.path,
      before: { ...m.data },
    });
  }

  const users = await db.collection("users").get();
  for (const u of users.docs) {
    const data = u.data();
    docs.push({
      path: `users/${u.id}`,
      before: {
        role: data.role,
        secretaria_ids: data.secretaria_ids,
        active: data.active,
        ultima_organizacao_id: data.ultima_organizacao_id ?? null,
      },
    });
    const memberPath = `organizacoes/${args.orgId}/membros/${u.id}`;
    const memberSnap = await db.doc(memberPath).get();
    docs.push({
      path: memberPath,
      before: memberSnap.exists ? (memberSnap.data() as Record<string, unknown>) : null,
    });
  }

  const orgPath = `organizacoes/${args.orgId}`;
  const orgSnap = await db.doc(orgPath).get();
  docs.push({
    path: orgPath,
    before: orgSnap.exists ? (orgSnap.data() as Record<string, unknown>) : null,
  });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = resolve(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `organizacoes-${stamp}.json`);
  const payload: BackupFile = {
    created_at: new Date().toISOString(),
    project_id: PROJECT_ID,
    org_id: args.orgId,
    docs,
  };
  writeFileSync(file, JSON.stringify(payload, null, 2));
  console.log(`Backup gravado: ${file} (${docs.length} entradas)`);
  return file;
}

async function applyMigration(db: Firestore, args: CliArgs, dryRun: boolean) {
  const now = new Date().toISOString();
  console.log(dryRun ? "[dry-run] apply" : "[apply]");

  // 1. Organização
  const orgRef = db.doc(`organizacoes/${args.orgId}`);
  const orgSnap = await orgRef.get();
  if (!orgSnap.exists) {
    const orgDoc = {
      id: args.orgId,
      nome: args.orgNome,
      nome_oficial: args.orgNomeOficial,
      sigla: args.orgSigla,
      tipo: args.orgTipo,
      active: true,
      created_at: now,
      updated_at: now,
      created_by: "migration-script",
    };
    console.log(`  criar organização ${args.orgId}`);
    if (!dryRun) await orgRef.set(orgDoc);
  } else {
    console.log(`  organização ${args.orgId} já existe`);
  }

  // 2. Campos organizacao_id
  const missing = await collectMissingOrgDocs(db, args.orgId);
  const fieldOps: Array<(batch: WriteBatch) => void> = missing.map(
    (m) => (batch) =>
      batch.set(m.ref, { organizacao_id: args.orgId }, { merge: true })
  );
  const writtenFields = await commitInChunks(db, fieldOps, dryRun);
  console.log(`  organizacao_id em ${writtenFields} documento(s)`);

  // 3. Membros — decisão: manter admins atuais como admin global + admin da org
  //    (usuário: qualquer admin cria org / admin vê todas as orgs)
  const users = await db.collection("users").get();
  let membersCreated = 0;
  let membersSkipped = 0;
  let pendingSkipped = 0;

  for (const u of users.docs) {
    const data = u.data();
    if (data.active === false) {
      pendingSkipped++;
      continue;
    }

    const memberRef = db.doc(`organizacoes/${args.orgId}/membros/${u.id}`);
    const memberSnap = await memberRef.get();
    const secs: string[] = Array.isArray(data.secretaria_ids) ? data.secretaria_ids : [];
    const role = data.role === "admin" ? "admin" : "usuario";

    if (!memberSnap.exists) {
      const membro = {
        uid: u.id,
        organizacao_id: args.orgId,
        email: data.email || "",
        display_name: data.display_name || data.email || u.id,
        role,
        secretaria_ids: secs,
        active: true,
        created_at: now,
        updated_at: now,
        added_by: "migration-script",
      };
      if (!dryRun) await memberRef.set(membro);
      membersCreated++;
    } else {
      membersSkipped++;
    }

    if (data.ultima_organizacao_id !== args.orgId) {
      if (!dryRun) {
        await u.ref.set(
          { ultima_organizacao_id: args.orgId, updated_at: now },
          { merge: true }
        );
      }
    }
  }

  console.log(
    `  membros: ${membersCreated} criados, ${membersSkipped} já existiam, ${pendingSkipped} pendentes sem vínculo`
  );
  console.log("  nota: role global dos admins NÃO foi rebaixado (decisão: qualquer admin cria/vê orgs)");
}

async function verify(db: Firestore, args: CliArgs) {
  let ok = true;
  for (const col of COLLECTIONS_WITH_ORG) {
    const snap = await db.collection(col).get();
    let missing = 0;
    for (const d of snap.docs) {
      if (!d.data().organizacao_id) missing++;
    }
    if (missing > 0) {
      ok = false;
      console.log(`  ✗ ${col}: ${missing} sem organizacao_id`);
    } else {
      console.log(`  ✓ ${col}: todos com organizacao_id (${snap.size})`);
    }
  }

  const users = await db.collection("users").get();
  let activeWithout = 0;
  for (const u of users.docs) {
    const data = u.data();
    if (data.active === false) continue;
    const m = await db.doc(`organizacoes/${args.orgId}/membros/${u.id}`).get();
    if (!m.exists) {
      activeWithout++;
      console.log(`  ✗ usuário ativo sem vínculo: ${u.id}`);
    }
  }
  if (activeWithout === 0) {
    console.log("  ✓ todo usuário ativo tem vínculo na org inicial");
  } else {
    ok = false;
  }

  const org = await db.doc(`organizacoes/${args.orgId}`).get();
  if (!org.exists) {
    ok = false;
    console.log(`  ✗ organização ${args.orgId} não existe`);
  } else {
    console.log(`  ✓ organização ${args.orgId} existe`);
  }

  if (!ok) {
    process.exitCode = 1;
    console.log("\nVerificação FALHOU");
  } else {
    console.log("\nVerificação OK");
  }
}

async function rollback(db: Firestore, backupFile: string) {
  if (!existsSync(backupFile)) {
    throw new Error(`Backup não encontrado: ${backupFile}`);
  }
  const payload = JSON.parse(readFileSync(backupFile, "utf8")) as BackupFile;
  console.log(`Rollback a partir de ${backupFile} (${payload.docs.length} entradas)`);

  for (const entry of payload.docs) {
    const ref = db.doc(entry.path);
    if (entry.before === null) {
      // Documento criado pela migração → apagar
      const snap = await ref.get();
      if (snap.exists) {
        await ref.delete();
        console.log(`  delete ${entry.path}`);
      }
    } else if (entry.path.startsWith("users/")) {
      // Restaura só campos tocados
      await ref.set(
        {
          ultima_organizacao_id:
            entry.before.ultima_organizacao_id === null
              ? FieldValue.delete()
              : entry.before.ultima_organizacao_id,
        },
        { merge: true }
      );
      console.log(`  restore users fields ${entry.path}`);
    } else if (COLLECTIONS_WITH_ORG.some((c) => entry.path.startsWith(`${c}/`)) ||
      entry.path.includes("/classifications/kg_extraction")) {
      // Remove organizacao_id se o before não tinha
      if (!("organizacao_id" in (entry.before || {})) || entry.before?.organizacao_id == null) {
        await ref.set({ organizacao_id: FieldValue.delete() }, { merge: true });
        console.log(`  unset organizacao_id ${entry.path}`);
      }
    } else if (entry.path.startsWith("organizacoes/") && entry.path.includes("/membros/")) {
      // membro criado → already handled by before===null; if before existed, leave
    }
  }
  console.log("Rollback concluído (melhor esforço).");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`Modo: ${args.mode}`);

  if (args.mode === "apply") {
    console.log(
      "Dica: rode --backup imediatamente antes do --apply. Este script não força o backup."
    );
  }

  const db = initDb();

  switch (args.mode) {
    case "dry-run":
      await dryRunReport(db, args);
      break;
    case "backup":
      await makeBackup(db, args);
      break;
    case "apply":
      await applyMigration(db, args, false);
      break;
    case "verify":
      await verify(db, args);
      break;
    case "rollback":
      if (!args.backupFile) {
        throw new Error("--rollback exige --backup-file=backups/...");
      }
      await rollback(db, resolve(process.cwd(), args.backupFile));
      break;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
