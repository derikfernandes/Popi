/**
 * Ensaio da migração do catálogo de entidades (SOMENTE ensaio e emulador).
 *
 * Monta, em memória, o catálogo que sairia das análises atuais (`popi_intelligence`) e
 * imprime um relatório por organização. Este script NÃO conversa com o Firestore de produção:
 * ele só lê de um arquivo JSON ou do emulador, e só grava (com --aplicar-no-emulador) no emulador.
 *
 * Uso:
 *   # a partir de um arquivo com a lista de análises (array de PopiIntelligenceDoc)
 *   npx tsx scripts/migrate-catalogo-entidades.mts --arquivo analises.json
 *
 *   # a partir do emulador (FIRESTORE_EMULATOR_HOST obrigatório)
 *   firebase emulators:exec --only firestore "npx tsx scripts/migrate-catalogo-entidades.mts"
 *   firebase emulators:exec --only firestore "npx tsx scripts/migrate-catalogo-entidades.mts --aplicar-no-emulador"
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, getDocs, writeBatch } from "firebase/firestore";
import { planejarMigracaoCatalogo } from "../src/utils/catalogoEntidades";
import type { PopiIntelligenceDoc } from "../src/types/intelligence";

const args = process.argv.slice(2);
const idxArquivo = args.indexOf("--arquivo");
const arquivo = idxArquivo >= 0 ? args[idxArquivo + 1] : null;
const aplicar = args.includes("--aplicar-no-emulador");
const host = process.env.FIRESTORE_EMULATOR_HOST || "";

function recusar(motivo: string): never {
  console.error(`Recusado: ${motivo}`);
  process.exit(1);
}

if (aplicar && !host) {
  recusar("--aplicar-no-emulador só funciona com o emulador do Firestore ligado (FIRESTORE_EMULATOR_HOST).");
}
if (host && !/^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/.test(host)) {
  recusar(`o emulador precisa ser local (host atual: ${host}).`);
}
if (!arquivo && !host) {
  recusar("informe --arquivo <analises.json> ou rode dentro do emulador (firebase emulators:exec).");
}

async function main() {
  let analises: PopiIntelligenceDoc[] = [];
  let env: Awaited<ReturnType<typeof initializeTestEnvironment>> | null = null;

  if (arquivo) {
    analises = JSON.parse(readFileSync(resolve(process.cwd(), arquivo), "utf-8"));
  }

  if (host) {
    const [h, portaTexto] = host.split(":");
    env = await initializeTestEnvironment({
      projectId: "popi-ensaio-catalogo",
      firestore: { host: h, port: Number(portaTexto) || 8080 },
    });
    if (!arquivo) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const snap = await getDocs(collection(ctx.firestore(), "popi_intelligence"));
        analises = snap.docs.map((d) => d.data() as PopiIntelligenceDoc);
      });
    }
  }

  const { catalogoPorOrganizacao, relatorio } = planejarMigracaoCatalogo(analises, new Date().toISOString());

  console.log("Ensaio do catálogo de entidades");
  console.log(`POPIs analisados: ${relatorio.totalPopis} | entidades que seriam criadas: ${relatorio.totalEntidades}`);
  for (const [orgId, r] of Object.entries(relatorio.organizacoes)) {
    console.log(`\n${orgId}: ${r.popisLidos} POPIs, ${r.entidades} entidades (${r.validadas} validadas, ${r.pendentes} a validar)`);
    for (const [tipo, qtd] of Object.entries(r.porTipo).sort()) console.log(`  ${tipo}: ${qtd}`);
  }

  if (aplicar && env) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const firestore = ctx.firestore();
      for (const [orgId, lista] of Object.entries(catalogoPorOrganizacao)) {
        for (let i = 0; i < lista.length; i += 400) {
          const lote = writeBatch(firestore);
          for (const ent of lista.slice(i, i + 400)) {
            lote.set(doc(firestore, `organizacoes/${orgId}/${ent.tipo}/${ent.id}`), ent as never);
          }
          await lote.commit();
        }
      }
    });
    console.log("\nGravado no emulador (nada foi enviado à produção).");
  } else {
    console.log("\nNada foi gravado (ensaio).");
  }

  if (env) await env.cleanup();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
