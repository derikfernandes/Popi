/**
 * Migração das relações entre entidades para `organizacoes/{org}/relacao` e fim do uso de
 * `kg_entity_resolutions`.
 *
 * ESTE SCRIPT NÃO GRAVA NADA SEM O OK DO DÉRIK. O modo padrão só lê e mostra o que faria.
 *
 * Credencial (na máquina de quem roda):
 *   gcloud auth application-default login
 *   # ou GOOGLE_APPLICATION_CREDENTIALS=/caminho/service-account.json
 *
 * Passo a passo (cada passo é um comando; só os dois últimos gravam):
 *   1) Ensaio (só leitura): mostra, por organização, o que seria criado e ajustado.
 *        npx tsx scripts/migrate-relacoes.mts
 *        npx tsx scripts/migrate-relacoes.mts --org-id=org-prefeitura-sjc
 *   2) Backup (só leitura de produção, grava um arquivo na sua máquina, pasta backups/):
 *        npx tsx scripts/migrate-relacoes.mts --backup
 *   3) Aplicar (só depois do ok do Dérik). Precisa de TRÊS confirmações:
 *        CONFIRMO_OK_DO_DERIK=sim npx tsx scripts/migrate-relacoes.mts --aplicar \
 *          --confirmo-ok-do-derik --backup-file=backups/relacoes-....json
 *   4) Desfazer a migração, se preciso:
 *        CONFIRMO_OK_DO_DERIK=sim npx tsx scripts/migrate-relacoes.mts --desfazer \
 *          --confirmo-ok-do-derik --backup-file=backups/relacoes-....json
 *   5) Depois de tudo conferido, apagar as resoluções antigas (passo separado, também com ok do Dérik):
 *        npx tsx scripts/migrate-relacoes.mts --apagar-resolucoes                      (ensaio)
 *        CONFIRMO_OK_DO_DERIK=sim npx tsx scripts/migrate-relacoes.mts --apagar-resolucoes --executar \
 *          --confirmo-ok-do-derik --backup-file=backups/relacoes-....json
 *
 * O que a migração faz (nunca apaga nem sobrescreve o que já existe):
 *  - cria no catálogo as entidades que ainda faltam (a partir das análises dos POPIs);
 *  - cria as relações entre entidades (das análises e do formato antigo `kg_cross_relations`);
 *  - leva as validações humanas de relação para o documento da relação;
 *  - equivalências antigas (`kg_entity_resolutions`): somam sinônimos quando apontam para uma só
 *    entidade; quando apontam para várias, marcam as outras como "possível duplicata" (sem fundir);
 *    as rejeitadas não fazem nada; as validadas viram validação humana da entidade principal.
 * Cada organização é processada separada. Documento sem organização é da Prefeitura de SJC.
 *
 * Com FIRESTORE_EMULATOR_HOST (só local) funciona igual, sem as confirmações de produção.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { KNOWLEDGE_ENTITY_TYPES } from "../src/types/intelligence";
import type {
  KgCrossRelationDoc,
  KgEntityResolutionDoc,
  KgValidationDoc,
  PopiIntelligenceDoc,
} from "../src/types/intelligence";
import type { EntidadeCatalogo } from "../src/types/catalogo";
import type { RelacaoCatalogo } from "../src/types/relacao";
import { effectiveOrganizacaoId } from "../src/utils/orgIsolation";
import { planejarMigracaoRelacoes, type PlanoMigracaoRelacoes } from "../src/utils/migracaoRelacoes";

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "popi-5768a";
const HOST_EMULADOR = process.env.FIRESTORE_EMULATOR_HOST || "";
const EM_EMULADOR = Boolean(HOST_EMULADOR);

type Modo = "ensaio" | "backup" | "aplicar" | "desfazer" | "apagar-resolucoes";

function recusar(motivo: string): never {
  console.error(`\nRecusado: ${motivo}\n`);
  process.exit(1);
}

function lerArgumentos(argv: string[]) {
  const flags = new Set(argv.filter((a) => a.startsWith("--") && !a.includes("=")));
  const valores = Object.fromEntries(
    argv
      .filter((a) => a.startsWith("--") && a.includes("="))
      .map((a) => [a.slice(2, a.indexOf("=")), a.slice(a.indexOf("=") + 1)])
  ) as Record<string, string>;
  let modo: Modo = "ensaio";
  if (flags.has("--apagar-resolucoes")) modo = "apagar-resolucoes";
  else if (flags.has("--desfazer")) modo = "desfazer";
  else if (flags.has("--aplicar")) modo = "aplicar";
  else if (flags.has("--backup")) modo = "backup";
  return {
    modo,
    orgId: valores["org-id"] || null,
    arquivoBackup: valores["backup-file"] || null,
    executar: flags.has("--executar"),
    confirmouNoComando: flags.has("--confirmo-ok-do-derik"),
  };
}

const args = lerArgumentos(process.argv.slice(2));

if (EM_EMULADOR && !/^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/.test(HOST_EMULADOR)) {
  recusar(`o emulador precisa ser local (host atual: ${HOST_EMULADOR}).`);
}

const grava =
  args.modo === "aplicar" ||
  args.modo === "desfazer" ||
  (args.modo === "apagar-resolucoes" && args.executar);

if (grava && !EM_EMULADOR) {
  if (!args.confirmouNoComando || process.env.CONFIRMO_OK_DO_DERIK !== "sim") {
    recusar(
      "gravar em produção exige o ok do Dérik. Rode com --confirmo-ok-do-derik e CONFIRMO_OK_DO_DERIK=sim (só depois do ok dele)."
    );
  }
}
if (grava && !args.arquivoBackup) {
  recusar("gravar exige o arquivo de backup: informe --backup-file=<arquivo gerado por --backup>.");
}

function iniciarBanco(): Firestore {
  if (!getApps().length) {
    initializeApp(EM_EMULADOR ? { projectId: PROJECT_ID } : { credential: applicationDefault(), projectId: PROJECT_ID });
  }
  return getFirestore();
}

interface Dados {
  analises: PopiIntelligenceDoc[];
  cruzadas: KgCrossRelationDoc[];
  validacoes: KgValidationDoc[];
  resolucoes: KgEntityResolutionDoc[];
  catalogo: Map<string, EntidadeCatalogo[]>;
  relacoes: Map<string, RelacaoCatalogo[]>;
}

async function lerColecao<T>(db: Firestore, nome: string): Promise<T[]> {
  const snap = await db.collection(nome).get();
  return snap.docs.map((d) => ({ ...(d.data() as object), id: (d.data() as { id?: string }).id || d.id }) as T);
}

async function lerDados(db: Firestore, orgIds: Set<string> | null): Promise<Dados> {
  const [analises, cruzadas, validacoes, resolucoes] = await Promise.all([
    lerColecao<PopiIntelligenceDoc>(db, "popi_intelligence"),
    lerColecao<KgCrossRelationDoc>(db, "kg_cross_relations"),
    lerColecao<KgValidationDoc>(db, "kg_validations"),
    lerColecao<KgEntityResolutionDoc>(db, "kg_entity_resolutions"),
  ]);
  const dessaOrg = (org?: string) => !orgIds || orgIds.has(effectiveOrganizacaoId(org));
  const orgs = new Set<string>([
    ...analises.map((a) => effectiveOrganizacaoId(a.organizacao_id)),
    ...resolucoes.map((r) => effectiveOrganizacaoId(r.organizacao_id)),
  ]);
  const catalogo = new Map<string, EntidadeCatalogo[]>();
  const relacoes = new Map<string, RelacaoCatalogo[]>();
  for (const org of orgs) {
    if (orgIds && !orgIds.has(org)) continue;
    const lista: EntidadeCatalogo[] = [];
    for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
      const snap = await db.collection(`organizacoes/${org}/${tipo}`).get();
      for (const d of snap.docs) lista.push({ ...(d.data() as object), id: d.id, tipo } as EntidadeCatalogo);
    }
    catalogo.set(org, lista);
    const relSnap = await db.collection(`organizacoes/${org}/relacao`).get();
    relacoes.set(org, relSnap.docs.map((d) => ({ ...(d.data() as object), id: d.id }) as RelacaoCatalogo));
  }
  return {
    analises: analises.filter((a) => dessaOrg(a.organizacao_id)),
    cruzadas: cruzadas.filter((c) => dessaOrg(c.organizacao_id)),
    validacoes: validacoes.filter((v) => dessaOrg(v.organizacao_id)),
    resolucoes: resolucoes.filter((r) => dessaOrg(r.organizacao_id)),
    catalogo,
    relacoes,
  };
}

function planejar(dados: Dados, agoraIso: string): PlanoMigracaoRelacoes[] {
  const porOrg = <T extends { organizacao_id?: string }>(lista: T[]) => {
    const mapa = new Map<string, T[]>();
    for (const item of lista) {
      const org = effectiveOrganizacaoId(item.organizacao_id);
      mapa.set(org, [...(mapa.get(org) || []), item]);
    }
    return mapa;
  };
  const analises = porOrg(dados.analises);
  const cruzadas = porOrg(dados.cruzadas);
  const validacoes = porOrg(dados.validacoes);
  const resolucoes = porOrg(dados.resolucoes);
  return [...dados.catalogo.keys()].sort().map((organizacaoId) =>
    planejarMigracaoRelacoes({
      organizacaoId,
      analises: analises.get(organizacaoId) || [],
      catalogoExistente: dados.catalogo.get(organizacaoId) || [],
      relacoesExistentes: dados.relacoes.get(organizacaoId) || [],
      cruzadas: cruzadas.get(organizacaoId) || [],
      validacoes: validacoes.get(organizacaoId) || [],
      resolucoes: resolucoes.get(organizacaoId) || [],
      agoraIso,
    })
  );
}

function impressaoDoPlano(planos: PlanoMigracaoRelacoes[]): string {
  const resumo = planos.map((p) => ({
    org: p.organizacaoId,
    criarEntidades: p.entidadesCriar.map((e) => `${e.tipo}/${e.id}`).sort(),
    ajustarEntidades: p.entidadesAjustar.map((e) => `${e.tipo}/${e.id}`).sort(),
    criarRelacoes: p.relacoesCriar.map((r) => r.id).sort(),
    atualizarRelacoes: p.relacoesAtualizar.map((r) => r.id).sort(),
  }));
  return createHash("sha256").update(JSON.stringify(resumo)).digest("hex");
}

function imprimirRelatorio(planos: PlanoMigracaoRelacoes[], dados: Dados) {
  console.log("Migração das relações entre entidades (nada é apagado; o ensaio não grava nada)\n");
  if (planos.length === 0) console.log("Nenhuma organização com análises encontrada.");
  for (const p of planos) {
    const r = p.relatorio;
    console.log(`Organização ${p.organizacaoId}  (${r.analises} POPIs analisados)`);
    console.log(`  Entidades novas no catálogo ........ ${r.entidadesNovas}`);
    console.log(`  Entidades existentes ajustadas ..... ${r.entidadesAjustadas}  (sinônimos, aviso de possível duplicata, validação)`);
    console.log(`  Relações novas ..................... ${r.relacoesNovas}`);
    console.log(`  Relações existentes atualizadas .... ${r.relacoesAtualizadas}  (já iguais: ${r.relacoesJaIguais})`);
    console.log(`  Relações do formato antigo ......... ${r.relacoesDoFormatoAntigo}  (sem entidade no catálogo, não migradas: ${r.relacoesDoFormatoAntigoSemEntidade})`);
    console.log(`  Validações de relação levadas ...... ${r.validacoesDeRelacaoMigradas}  (sem par: ${r.validacoesDeRelacaoSemPar})`);
    const q = r.resolucoes;
    console.log(`  Equivalências antigas .............. ${q.total}`);
    console.log(`     sinônimos somados ............... ${q.sinonimosSomados}`);
    console.log(`     possíveis duplicatas marcadas ... ${q.possiveisDuplicatasMarcadas}  (continuam separadas até alguém decidir)`);
    console.log(`     validadas aplicadas ............. ${q.validadasAplicadas}`);
    console.log(`     rejeitadas (sem efeito) ......... ${q.rejeitadasSemEfeito}`);
    console.log(`     ignoradas por visibilidade ...... ${q.ignoradasPorVisibilidade}  (risco/controle/dado de outra secretaria)`);
    console.log(`     sem entidade no catálogo ........ ${q.semEntidadeNoCatalogo}`);
    console.log("");
  }
  console.log(`Equivalências antigas encontradas no total: ${dados.resolucoes.length}`);
}

function caminhoBackup(): string {
  const dir = resolve(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  return resolve(dir, `relacoes-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
}

async function fazerBackup(db: Firestore, dados: Dados, planos: PlanoMigracaoRelacoes[]) {
  const antes: Array<{ path: string; data: unknown }> = [];
  for (const p of planos) {
    for (const aj of p.entidadesAjustar) {
      const snap = await db.doc(`organizacoes/${p.organizacaoId}/${aj.tipo}/${aj.id}`).get();
      antes.push({ path: snap.ref.path, data: snap.exists ? snap.data() : null });
    }
    for (const aj of p.relacoesAtualizar) {
      const snap = await db.doc(`organizacoes/${p.organizacaoId}/relacao/${aj.id}`).get();
      antes.push({ path: snap.ref.path, data: snap.exists ? snap.data() : null });
    }
  }
  const criados = planos.flatMap((p) => [
    ...p.entidadesCriar.map((e) => `organizacoes/${p.organizacaoId}/${e.tipo}/${e.id}`),
    ...p.relacoesCriar.map((r) => `organizacoes/${p.organizacaoId}/relacao/${r.id}`),
  ]);
  const arquivo = caminhoBackup();
  writeFileSync(
    arquivo,
    JSON.stringify(
      {
        tipo: "backup-migracao-relacoes",
        criado_em: new Date().toISOString(),
        projeto: PROJECT_ID,
        emulador: EM_EMULADOR,
        plano: impressaoDoPlano(planos),
        organizacoes: planos.map((p) => p.organizacaoId),
        documentos_antes_do_ajuste: antes,
        documentos_que_serao_criados: criados,
        kg_entity_resolutions: dados.resolucoes,
        kg_cross_relations: dados.cruzadas,
        kg_validations: dados.validacoes,
      },
      null,
      2
    )
  );
  console.log(`\nBackup gravado em: ${arquivo}`);
  console.log(`  ${antes.length} documento(s) que serão ajustados, ${criados.length} que serão criados,`);
  console.log(`  ${dados.resolucoes.length} equivalência(s) antiga(s), ${dados.cruzadas.length} relação(ões) antiga(s), ${dados.validacoes.length} validação(ões).`);
}

interface Backup {
  tipo: string;
  projeto: string;
  emulador: boolean;
  plano: string;
  organizacoes: string[];
  documentos_antes_do_ajuste: Array<{ path: string; data: Record<string, unknown> | null }>;
  documentos_que_serao_criados: string[];
  kg_entity_resolutions: KgEntityResolutionDoc[];
}

function lerBackup(): Backup {
  const caminho = resolve(process.cwd(), args.arquivoBackup!);
  if (!existsSync(caminho)) recusar(`arquivo de backup não encontrado: ${caminho}`);
  const backup = JSON.parse(readFileSync(caminho, "utf-8")) as Backup;
  if (backup.tipo !== "backup-migracao-relacoes") recusar("esse arquivo não é um backup desta migração.");
  if (backup.projeto !== PROJECT_ID) recusar(`o backup é do projeto ${backup.projeto}, e este é ${PROJECT_ID}.`);
  if (backup.emulador !== EM_EMULADOR) recusar("backup de emulador não vale para produção (e vice-versa).");
  return backup;
}

async function aplicarEmLotes(db: Firestore, operacoes: Array<(lote: FirebaseFirestore.WriteBatch) => void>) {
  for (let i = 0; i < operacoes.length; i += 400) {
    const lote = db.batch();
    for (const op of operacoes.slice(i, i + 400)) op(lote);
    await lote.commit();
  }
}

async function aplicar(db: Firestore, planos: PlanoMigracaoRelacoes[], backup: Backup) {
  if (impressaoDoPlano(planos) !== backup.plano) {
    recusar("os dados mudaram desde o backup. Rode --backup de novo e confira o ensaio antes de aplicar.");
  }
  const operacoes: Array<(lote: FirebaseFirestore.WriteBatch) => void> = [];
  for (const p of planos) {
    for (const ent of p.entidadesCriar) {
      operacoes.push((l) => l.create(db.doc(`organizacoes/${p.organizacaoId}/${ent.tipo}/${ent.id}`), ent as never));
    }
    for (const aj of p.entidadesAjustar) {
      operacoes.push((l) => l.update(db.doc(`organizacoes/${p.organizacaoId}/${aj.tipo}/${aj.id}`), aj.campos));
    }
    for (const rel of p.relacoesCriar) {
      operacoes.push((l) => l.create(db.doc(`organizacoes/${p.organizacaoId}/relacao/${rel.id}`), rel as never));
    }
    for (const aj of p.relacoesAtualizar) {
      operacoes.push((l) => l.update(db.doc(`organizacoes/${p.organizacaoId}/relacao/${aj.id}`), aj.campos));
    }
  }
  await aplicarEmLotes(db, operacoes);
  console.log(`\nMigração aplicada: ${operacoes.length} operação(ões). Nada foi apagado.`);
}

async function desfazer(db: Firestore, backup: Backup) {
  const operacoes: Array<(lote: FirebaseFirestore.WriteBatch) => void> = [];
  for (const caminho of backup.documentos_que_serao_criados) {
    operacoes.push((l) => l.delete(db.doc(caminho)));
  }
  for (const item of backup.documentos_antes_do_ajuste) {
    if (item.data) operacoes.push((l) => l.set(db.doc(item.path), item.data as never));
  }
  await aplicarEmLotes(db, operacoes);
  console.log(`\nMigração desfeita: ${backup.documentos_que_serao_criados.length} documento(s) criado(s) removido(s), ${backup.documentos_antes_do_ajuste.length} restaurado(s).`);
}

async function apagarResolucoes(db: Firestore, dados: Dados) {
  console.log(`Equivalências antigas (kg_entity_resolutions): ${dados.resolucoes.length}`);
  if (!args.executar) {
    console.log("Ensaio: nada foi apagado. Para apagar, use --executar (com o ok do Dérik e o backup).");
    return;
  }
  const backup = lerBackup();
  const noBackup = new Set(backup.kg_entity_resolutions.map((r) => r.id));
  const faltando = dados.resolucoes.filter((r) => !noBackup.has(r.id));
  if (faltando.length > 0) {
    recusar(`${faltando.length} equivalência(s) não estão no backup. Rode --backup de novo antes de apagar.`);
  }
  await aplicarEmLotes(
    db,
    dados.resolucoes.map((r) => (l) => l.delete(db.collection("kg_entity_resolutions").doc(r.id)))
  );
  console.log(`Apagadas ${dados.resolucoes.length} equivalência(s) antiga(s).`);
}

async function main() {
  const db = iniciarBanco();
  console.log(`Projeto: ${PROJECT_ID}${EM_EMULADOR ? " (EMULADOR local)" : " (PRODUÇÃO — este passo só lê)"}`);
  console.log(`Modo: ${args.modo}${args.orgId ? `  | organização: ${args.orgId}` : ""}\n`);

  const orgFiltro = args.orgId ? new Set([args.orgId]) : null;
  const dados = await lerDados(db, orgFiltro);

  if (args.modo === "apagar-resolucoes") return apagarResolucoes(db, dados);
  if (args.modo === "desfazer") return desfazer(db, lerBackup());

  const planos = planejar(dados, new Date().toISOString());
  imprimirRelatorio(planos, dados);

  if (args.modo === "backup") await fazerBackup(db, dados, planos);
  else if (args.modo === "aplicar") await aplicar(db, planos, lerBackup());
  else console.log("Ensaio concluído: nada foi gravado.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
