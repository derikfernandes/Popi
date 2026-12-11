import assert from "node:assert/strict";
import { resolveOrganizacaoId, withOrganizacaoId } from "./organizacaoId.ts";
import type { POPI, Secretaria, UserProfile } from "../types";

function basePopi(overrides: Partial<POPI> = {}): POPI {
  return {
    id: "popi-gen-1797027628140",
    report_number: "Controladoria - Nº 007 - 2026",
    sequential_number: 7,
    year: 2026,
    secretaria_id: "sec-controladoria",
    secretaria_name: "Controladoria",
    title: "Coordenação das respostas do IEG-M",
    department: "Controladoria",
    division: "CONTROLADORIA GERAL DO MUNICÍPIO",
    status: "rascunho",
    routine_category: "",
    improvement_categories: [],
    created_by: "uid-kamilla",
    created_by_email: "kamilla.ar.ferreira@gmail.com",
    created_by_name: "Kamilla Ferreira",
    updated_by: "uid-kamilla",
    created_at: "2026-03-11T12:00:00.000Z",
    updated_at: "2026-03-11T12:00:00.000Z",
    approved_at: null,
    archived_at: null,
    ...overrides,
  };
}

const secComOrg: Secretaria = {
  id: "sec-controladoria",
  name: "Controladoria",
  official_name: "Controladoria Geral do Município",
  acronym: "CGM",
  active: true,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  organizacao_id: "org-prefeitura-sjc",
};

const secSemOrg: Secretaria = { ...secComOrg, organizacao_id: undefined };

const profile: UserProfile = {
  uid: "uid-kamilla",
  email: "kamilla.ar.ferreira@gmail.com",
  display_name: "Kamilla Ferreira",
  photo_url: null,
  role: "admin",
  secretaria_ids: [],
  active: true,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  ultima_organizacao_id: "org-prefeitura-sjc",
};

assert.equal(
  resolveOrganizacaoId({
    existingOrgId: "org-a",
    secretaria: secComOrg,
    ultimaOrganizacaoId: "org-b",
  }),
  "org-a",
  "prioridade: POPI existente"
);

assert.equal(
  resolveOrganizacaoId({
    existingOrgId: undefined,
    secretaria: secComOrg,
    ultimaOrganizacaoId: "org-b",
  }),
  "org-prefeitura-sjc",
  "cai na secretaria"
);

assert.equal(
  resolveOrganizacaoId({
    existingOrgId: "",
    secretaria: secSemOrg,
    ultimaOrganizacaoId: "org-prefeitura-sjc",
  }),
  "org-prefeitura-sjc",
  "cai na ultima_organizacao_id do perfil"
);

assert.equal(
  resolveOrganizacaoId({
    existingOrgId: null,
    secretaria: secSemOrg,
    ultimaOrganizacaoId: null,
  }),
  "org-prefeitura-sjc",
  "sem fonte → organização inicial (Prefeitura SJC)"
);

const enriched = withOrganizacaoId(basePopi(), [secComOrg], profile);
assert.equal(enriched.organizacao_id, "org-prefeitura-sjc");

const already = withOrganizacaoId(
  basePopi({ organizacao_id: "org-prefeitura-sjc" }),
  [secSemOrg],
  { ...profile, ultima_organizacao_id: undefined }
);
assert.equal(already.organizacao_id, "org-prefeitura-sjc");

const fromProfile = withOrganizacaoId(basePopi(), [secSemOrg], profile);
assert.equal(fromProfile.organizacao_id, "org-prefeitura-sjc");

const none = withOrganizacaoId(basePopi(), [secSemOrg], {
  ...profile,
  ultima_organizacao_id: undefined,
});
assert.equal(none.organizacao_id, "org-prefeitura-sjc");

console.log("organizacaoId.test.ts: ok");
