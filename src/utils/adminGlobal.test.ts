import assert from "node:assert/strict";
import type { UserProfile } from "../types";
import {
  contarAdminsGlobaisAtivos,
  validarMudancaAdminGlobal,
} from "./adminGlobal.ts";

const now = "2026-01-01T00:00:00.000Z";

function user(
  uid: string,
  role: "admin" | "usuario",
  active = true
): UserProfile {
  return {
    uid,
    email: `${uid}@example.com`,
    display_name: uid,
    photo_url: null,
    role,
    secretaria_ids: [],
    active,
    created_at: now,
    updated_at: now,
  };
}

const a = user("a", "admin");
const b = user("b", "admin");
const comum = user("comum", "usuario");
const pendente = user("pendente", "usuario", false);
const adminInativo = user("inativo", "admin", false);

assert.equal(contarAdminsGlobaisAtivos([a, b, comum, adminInativo]), 2);

// Promover
assert.equal(
  validarMudancaAdminGlobal({ ator: a, alvo: comum, tornarAdmin: true, usuarios: [a, comum] }),
  null
);
assert.match(
  validarMudancaAdminGlobal({ ator: comum, alvo: pendente, tornarAdmin: true, usuarios: [a, comum] })!,
  /Só um admin global/
);
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: pendente, tornarAdmin: true, usuarios: [a, pendente] })!,
  /pendente/
);
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: b, tornarAdmin: true, usuarios: [a, b] })!,
  /já é admin global/
);

// Remover
assert.equal(
  validarMudancaAdminGlobal({ ator: a, alvo: b, tornarAdmin: false, usuarios: [a, b] }),
  null
);
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: a, tornarAdmin: false, usuarios: [a] })!,
  /último admin global/
);
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: a, tornarAdmin: false, usuarios: [a, b] })!,
  /próprio papel/
);
// Outro admin inativo não conta como "outro admin"
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: a, tornarAdmin: false, usuarios: [a, adminInativo] })!,
  /último admin global/
);
assert.match(
  validarMudancaAdminGlobal({ ator: comum, alvo: a, tornarAdmin: false, usuarios: [a, comum] })!,
  /Só um admin global/
);
assert.match(
  validarMudancaAdminGlobal({ ator: a, alvo: comum, tornarAdmin: false, usuarios: [a, comum] })!,
  /não é admin global/
);

console.log("adminGlobal.test: ok");
