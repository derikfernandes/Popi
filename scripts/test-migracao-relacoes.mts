/**
 * Testa o script `migrate-relacoes.mts` de ponta a ponta no emulador do Firestore
 * (nunca toca produção): ensaio, backup, recusas, aplicar, repetir, desfazer e apagar resoluções.
 *
 *   npm run test:migracao-relacoes
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const host = process.env.FIRESTORE_EMULATOR_HOST || "";
assert.ok(/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host), "rode dentro do emulador (npm run test:migracao-relacoes)");

if (!getApps().length) initializeApp({ projectId: "popi-5768a" });
const db = getFirestore();

const EMPRESA = "org-empresa";
const PREFEITURA = "org-prefeitura-sjc";
const agora = "2026-05-01T10:00:00.000Z";

function analise(popiId: string, org: string | undefined, sec: string, entidades: string[], relacoes: Array<[string, string]>) {
  return {
    popi_id: popiId,
    secretaria_id: sec,
    secretaria_name: sec,
    ...(org ? { organizacao_id: org } : {}),
    department: "Compras",
    division: "",
    report_number: "001/2026",
    popi_title: `Procedimento ${popiId}`,
    popi_status: "aprovado",
    source_hash: "h",
    popi_updated_at: agora,
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u",
    model_used: "m",
    summary_digest: "r",
    entities: entidades.map((nome) => ({
      local_id: `loc_${nome}`,
      normalized_key: `ent_sistema_${nome.toLowerCase().replace(/\s+/g, "-")}`,
      name: nome,
      entity_type: "sistema",
      description: nome,
      confidence: 0.9,
      evidences: [],
    })),
    relations: relacoes.map(([s, t]) => ({
      local_id: `r_${s}_${t}`,
      source_key: s,
      target_key: t,
      relation_type: "UTILIZA",
      origin_kind: "documented",
      description: "d",
      justification: "j",
      confidence: 0.9,
      evidences: [],
    })),
    improvement_signals: [],
  };
}

function rodar(...argumentos: string[]) {
  const r = spawnSync("npx", ["tsx", "scripts/migrate-relacoes.mts", ...argumentos], {
    cwd: process.cwd(),
    env: process.env,
    encoding: "utf-8",
  });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

async function contar(caminho: string) {
  return (await db.collection(caminho).get()).size;
}

async function main() {
  await db.doc("popi_intelligence/p-emp").set(analise("p-emp", EMPRESA, "sec-emp", ["ADMC", "Compras Web"], [["procedimento_atual", "loc_ADMC"]]));
  await db.doc("popi_intelligence/p-pref").set(analise("p-pref", PREFEITURA, "sec-pref", ["ADMC"], [["procedimento_atual", "loc_ADMC"]]));
  await db.doc("popi_intelligence/p-legado").set(analise("p-legado", undefined, "sec-pref", ["Protocolo"], [["procedimento_atual", "loc_Protocolo"]]));
  await db.doc("kg_entity_resolutions/res-1").set({
    id: "res-1",
    canonical_key: "ent_sistema_admc",
    canonical_name: "ADMC",
    entity_type: "sistema",
    member_normalized_keys: ["ent_sistema_admc", "ent_sistema_compras-web"],
    aliases: ["ADMC", "Compras Web"],
    justification: "mesmo sistema",
    confidence: 0.9,
    needs_human_review: false,
    source_popi_ids: ["p-emp"],
    secretaria_ids: ["sec-emp"],
    organizacao_id: EMPRESA,
    scope_key: "sec-emp",
    analyzed_at: agora,
  });

  console.log("1. Ensaio não grava nada");
  let r = rodar();
  assert.equal(r.codigo, 0, r.saida);
  assert.match(r.saida, /Ensaio concluído: nada foi gravado/);
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 0);
  assert.equal(await contar(`organizacoes/${EMPRESA}/sistema`), 0);
  assert.match(r.saida, new RegExp(`Organização ${EMPRESA}`));
  assert.match(r.saida, new RegExp(`Organização ${PREFEITURA}`));

  console.log("2. Aplicar sem backup é recusado");
  r = rodar("--aplicar");
  assert.equal(r.codigo, 1);
  assert.match(r.saida, /exige o arquivo de backup/);
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 0);

  console.log("3. Backup só lê e grava arquivo local");
  r = rodar("--backup");
  assert.equal(r.codigo, 0, r.saida);
  const arquivo = /Backup gravado em: (.+)/.exec(r.saida)?.[1]?.trim();
  assert.ok(arquivo && existsSync(arquivo));
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 0);

  console.log("4. Aplicar com o backup");
  r = rodar("--aplicar", `--backup-file=${arquivo}`);
  assert.equal(r.codigo, 0, r.saida);
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 1);
  assert.equal(await contar(`organizacoes/${PREFEITURA}/relacao`), 2, "Prefeitura e legado (sem org) juntos na Prefeitura");
  assert.equal(await contar(`organizacoes/${EMPRESA}/sistema`), 2);
  const duplicada = (await db.collection(`organizacoes/${EMPRESA}/sistema`).get()).docs.map((d) => d.data()).filter((d) => d.possivel_duplicata_de);
  assert.equal(duplicada.length, 1);
  assert.equal(duplicada[0].status_registro, "ativo", "nada é fundido");
  assert.equal(await contar("kg_entity_resolutions"), 1, "a coleção antiga continua intacta");
  const relEmpresa = (await db.collection(`organizacoes/${EMPRESA}/relacao`).get()).docs[0].data();
  assert.equal(relEmpresa.organizacao_id, EMPRESA);
  assert.deepEqual(relEmpresa.popi_ids, ["p-emp"]);

  console.log("5. Repetir não muda nada, e o backup antigo não vale mais");
  r = rodar("--aplicar", `--backup-file=${arquivo}`);
  assert.equal(r.codigo, 1);
  assert.match(r.saida, /os dados mudaram desde o backup/);
  r = rodar();
  assert.match(r.saida, /Entidades novas no catálogo \.+ 0/);
  assert.match(r.saida, /Relações novas \.+ 0/);

  console.log("6. Desfazer remove só o que a migração criou");
  r = rodar("--desfazer", `--backup-file=${arquivo}`);
  assert.equal(r.codigo, 0, r.saida);
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 0);
  assert.equal(await contar(`organizacoes/${EMPRESA}/sistema`), 0);
  assert.equal(await contar("popi_intelligence"), 3);
  assert.equal(await contar("kg_entity_resolutions"), 1);

  console.log("7. Apagar resoluções: ensaio não apaga; sem backup que as contenha é recusado");
  r = rodar("--apagar-resolucoes");
  assert.equal(r.codigo, 0, r.saida);
  assert.equal(await contar("kg_entity_resolutions"), 1);
  r = rodar("--apagar-resolucoes", "--executar");
  assert.equal(r.codigo, 1);
  assert.match(r.saida, /exige o arquivo de backup/);
  assert.equal(await contar("kg_entity_resolutions"), 1);
  r = rodar("--apagar-resolucoes", "--executar", `--backup-file=${arquivo}`);
  assert.equal(r.codigo, 0, r.saida);
  assert.equal(await contar("kg_entity_resolutions"), 0);

  console.log("8. Filtro por organização não toca nas outras");
  r = rodar("--backup", `--org-id=${EMPRESA}`);
  const arquivoEmpresa = /Backup gravado em: (.+)/.exec(r.saida)?.[1]?.trim();
  assert.ok(arquivoEmpresa);
  r = rodar("--aplicar", `--org-id=${EMPRESA}`, `--backup-file=${arquivoEmpresa}`);
  assert.equal(r.codigo, 0, r.saida);
  assert.equal(await contar(`organizacoes/${EMPRESA}/relacao`), 1);
  assert.equal(await contar(`organizacoes/${PREFEITURA}/relacao`), 0);

  const dir = resolve(process.cwd(), "backups");
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) if (f.startsWith("relacoes-")) rmSync(resolve(dir, f));
  }
  console.log("\nOK: migração testada no emulador (nada em produção).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
