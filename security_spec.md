# Security Specification & Threat Model (TDD)

## 1. Data Invariants

1. **Secretarias (Municipal Secretariats)**: Secretariats represent the municipal infrastructure structure. Standard users cannot create, edit, or delete secretariats. Standard users can only view active secretariats.
2. **POPI Access Control**:
   - Master documents of POPI represent public or internal processes.
   - Any authenticated municipal user can retrieve and edit, but deleting a POPI requires special verification or is not allowed. To protect resource limits, only authenticated users can write.
   - User id (`created_by` / `updated_by`) must be correct representation of `request.auth.uid`.
3. **Temporal Integrity**: All writes requiring timestamp (`created_at`, `updated_at`) must align strictly with the server hour (`request.time`).
4. **Id Integrity & Size limits**: All ID fields must be strictly validated alphanumeric, and no field can exceed a safe packet budget (size boundaries).

---

## 2. The "Dirty Dozen" Malicious Payloads (Vulnerability Vector Spec)

Below are the 12 exploitation vectors targeted by the system:

1. **T01_SPOOF_SECRETARIAT_CREATION**: Unauthenticated attacker tries to insert a fake secretariat.
2. **T02_NON_ADMIN_SECRETARIAT_MODIFICATION**: Non-admin authenticated user tries to edit or deactivate a secretariat.
3. **T03_POPI_UNAUTHENTICATED_READ**: Anonymous call attempting to scraper-read overall public POPIs.
4. **T04_POPI_SPOOF_CREATOR**: User authenticated as `user_A` tries to create a POPI with `created_by` parameter set to `user_B`.
5. **T05_POPI_INVALID_STATE_BYPASS**: Attacker tries to create a POPI directly with status `aprovado` without passing through raw/edit stages (`rascunho`).
6. **T06_POPI_OVERWHELMING_TITLE**: Attacker attempts a Denial of Wallet / Resource exhaustion attack by injecting a 5MB unicode string inside `title`.
7. **T07_POPI_INPUT_HIJACK**: Attacker tries to modify `current` inputs for a POPI they don't have privileges to edit, or with a missing master POPI.
8. **T08_POPI_DOCUMENT_INJECT_MALICIOUS_SCRIPTS**: Attacker attempts to update the Mermaid code of document `current` adding unescaped/oversized field values.
9. **T09_POPI_VERSION_TAMPERING**: Attacker attempts to manual overwrite or delete historical `/versions/{versionId}` entries to cover up malicious state changes.
10. **T10_PROMPT_CROSS_USER_EDIT**: User `user_A` attempts to write/edit a `CustomPrompts` document inside `user_B`'s `/users/{userId}/prompts` subpath.
11. **T11_IMMUTABLE_FIELD_OVERRIDE**: Attacker attempts to rewrite `created_at` or `sequential_number` of an existing active POPI document during update.
12. **T12_SPOOF_EMAIL_VERIFIED**: User attempts to fetch/write data passing an unverified email token where verification is required.

### Organizações (isolamento por organização) — vetores T13+

13. **T13_ADMIN_CREATE_ORG**: Admin global cria organização.
14. **T14_USER_CREATE_ORG_DENIED**: Usuário comum / admin de org não cria organização.
15. **T15_MEMBER_CROSS_ORG_READ**: Membro da org A não lê org B sem vínculo.
16. **T16_GLOBAL_ADMIN_READ_ALL_ORGS**: Admin global lê todas as organizações.
17. **T17_COLLECTION_GROUP_OWN_MEMBERSHIPS**: Collection group `membros` só retorna o próprio `uid`.
18. **T18_ORG_ADMIN_MANAGE_MEMBERS**: Só admin da org (ou global) nomeia membros.
19. **T19_POPI_ORG_ID_IMMUTABLE**: Usuário não muda `organizacao_id` do POPI.
20. **T20_POPI_ORG_ID_PRESERVED**: Update que mantém `organizacao_id` é permitido.
21. **T21_SECRETARIA_ORG_ID_IMMUTABLE**: Update que muda `organizacao_id` da secretaria é negado.
22. **T22_OWNER_ULTIMA_ORG**: Dono do perfil pode gravar `ultima_organizacao_id`.
23. **T23–T24**: Isolamento de POPI por organização + secretaria do membro.
24. **T28**: Admin global pode mover POPI para outra org (secretaria da destino); secretaria errada → negado.
25. **T29–T32**: Listagens exigem `where(organizacao_id==)`; sem filtro ou filtro alheio → negado.
26. **T33**: Criar POPI na org A com secretaria da org B → negado.
27. **T34–T37**: Intelligence / `kg_*` isolados por organização.
28. **T38–T39**: Admin de org não edita prompts globais nem membros de outra org.
29. **T27_PENDING_NO_ORG**: Usuário pendente não lê organizações.
30. **T40**: Subcoleções (`inputs`) seguem a organização do POPI pai.
31. **NUM1–NUM7**: Numeração (`counters`) sem número repetido em criações simultâneas; o contador só sobe, não é apagado e só é acessado por quem acessa a secretaria; a sequência do POPI só muda quando o admin global troca a organização.

Rodar: `npm run test:rules` (requer Java + emulador Firestore).

---

## 3. Test Runner Design

All "Dirty Dozen" scenarios would terminate with `PERMISSION_DENIED` in a local emulator runtime environment:

```ts
// scripts/test-firestore-rules.mts
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";

describe("Fortress FireStore Rules - Red Team Audit Suite", () => {
  it("rejects unauthorized actions defined in Dirty Dozen", async () => {
    // Assert all 12 paths fail with PERMISSION_DENIED under invalid conditions
  });
});
```
