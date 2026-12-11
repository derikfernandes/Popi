import assert from "node:assert/strict";
import {
  ORGANIZACAO_INICIAL,
  selectActiveOrganizacao,
  shouldIncludeLegacyDocs,
  withOrganizacaoInicialParaAdminGlobal,
} from "./orgScope.ts";
import { firstSuccessful } from "../orgQueries.ts";
import { LEGACY_ORGANIZACAO_ID } from "./orgIsolation.ts";
import type { Organizacao, UserProfile } from "../types";

const now = "2026-01-01T00:00:00.000Z";

function profile(role: "admin" | "usuario", extra: Partial<UserProfile> = {}): UserProfile {
  return {
    uid: "u1",
    email: "u1@example.com",
    display_name: "U1",
    photo_url: null,
    role,
    secretaria_ids: [],
    active: true,
    created_at: now,
    updated_at: now,
    ...extra,
  };
}

function org(id: string, nome: string): Organizacao {
  return {
    id,
    nome,
    nome_oficial: nome,
    sigla: "X",
    tipo: "empresa",
    active: true,
    created_at: now,
    updated_at: now,
    created_by: "x",
  };
}

const admin = profile("admin");
const comum = profile("usuario");
const empresa = org("org-empresa", "Empresa");

// A organização inicial tem o mesmo id usado pelas rules e pelo script de migração.
assert.equal(ORGANIZACAO_INICIAL.id, LEGACY_ORGANIZACAO_ID);
assert.equal(ORGANIZACAO_INICIAL.id, "org-prefeitura-sjc");

// Admin global sem NENHUMA organização no Firestore ainda recebe a Prefeitura de SJC.
const semNada = withOrganizacaoInicialParaAdminGlobal([], admin);
assert.deepEqual(semNada.map((o) => o.id), [LEGACY_ORGANIZACAO_ID]);

// Admin global com só a Empresa cadastrada: Prefeitura é acrescentada, Empresa continua.
const soEmpresa = withOrganizacaoInicialParaAdminGlobal([empresa], admin);
assert.deepEqual(
  soEmpresa.map((o) => o.id).sort(),
  [LEGACY_ORGANIZACAO_ID, "org-empresa"].sort()
);

// Se o documento da Prefeitura existe, não duplica nem sobrescreve.
const real = { ...org(LEGACY_ORGANIZACAO_ID, "PMSJC real"), tipo: "prefeitura" as const };
const comReal = withOrganizacaoInicialParaAdminGlobal([real, empresa], admin);
assert.equal(comReal.length, 2);
assert.equal(comReal.find((o) => o.id === LEGACY_ORGANIZACAO_ID)?.nome, "PMSJC real");

// Usuário comum nunca ganha organização "de brinde".
assert.deepEqual(withOrganizacaoInicialParaAdminGlobal([], comum), []);
assert.deepEqual(withOrganizacaoInicialParaAdminGlobal([empresa], comum), [empresa]);
// Admin inativo também não.
assert.deepEqual(
  withOrganizacaoInicialParaAdminGlobal([], profile("admin", { active: false })),
  []
);

// Seleção da organização ativa
assert.deepEqual(selectActiveOrganizacao({ orgs: [], profile: comum }), { kind: "none" });
assert.deepEqual(
  selectActiveOrganizacao({ orgs: [empresa], profile: comum }),
  { kind: "org", org: empresa }
);
// Usuário comum com 2 orgs e sem preferência escolhe manualmente.
assert.deepEqual(
  selectActiveOrganizacao({ orgs: [empresa, real], profile: comum }),
  { kind: "choose" }
);
// Admin global sem preferência entra na organização inicial (onde estão os dados legados).
const sel = selectActiveOrganizacao({ orgs: [empresa, real], profile: admin });
assert.equal(sel.kind === "org" && sel.org.id, LEGACY_ORGANIZACAO_ID);
// Preferência (última organização) vence, se existir.
const pref = selectActiveOrganizacao({
  orgs: [empresa, real],
  preferredId: "org-empresa",
  profile: admin,
});
assert.equal(pref.kind === "org" && pref.org.id, "org-empresa");
// Preferência apontando para org que sumiu/inativa: admin global volta para a inicial.
const stale = selectActiveOrganizacao({
  orgs: [empresa, real],
  preferredId: "org-que-nao-existe",
  profile: admin,
});
assert.equal(stale.kind === "org" && stale.org.id, LEGACY_ORGANIZACAO_ID);

// Admin global SEM vínculo e SEM documento da org inicial: entra na Prefeitura de SJC.
const virtual = selectActiveOrganizacao({
  orgs: withOrganizacaoInicialParaAdminGlobal([], admin),
  preferredId: null,
  profile: admin,
});
assert.equal(virtual.kind === "org" && virtual.org.id, LEGACY_ORGANIZACAO_ID);

// Listagem inteira (para achar dados legados) só para admin global na org inicial.
assert.equal(shouldIncludeLegacyDocs(admin, LEGACY_ORGANIZACAO_ID), true);
assert.equal(shouldIncludeLegacyDocs(admin, "org-empresa"), false);
assert.equal(shouldIncludeLegacyDocs(comum, LEGACY_ORGANIZACAO_ID), false);
assert.equal(shouldIncludeLegacyDocs(null, LEGACY_ORGANIZACAO_ID), false);

// Degradação: usa a primeira tentativa que funciona; reporta as que falharam.
{
  const falhas: unknown[] = [];
  const ok = await firstSuccessful(
    [
      async () => {
        throw new Error("failed-precondition: índice ausente");
      },
      async () => "plano B",
      async () => "plano C",
    ],
    (e) => falhas.push(e)
  );
  assert.equal(ok, "plano B");
  assert.equal(falhas.length, 1);
}
await assert.rejects(
  firstSuccessful([
    async () => {
      throw new Error("a");
    },
    async () => {
      throw new Error("b");
    },
  ]),
  /b/
);

console.log("orgScope.test.ts: ok");
