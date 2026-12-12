import type { UserProfile } from "../types";
import { isGlobalAdmin } from "../permissions";

export function contarAdminsGlobaisAtivos(usuarios: UserProfile[]): number {
  return usuarios.filter((u) => isGlobalAdmin(u)).length;
}

/**
 * Valida tornar/remover o papel de admin global. Retorna a mensagem de erro
 * (em português) ou `null` se a mudança é permitida.
 *
 * As rules do Firestore reforçam o essencial (só admin global muda o papel e
 * ninguém altera o próprio papel), então o último admin global nunca se remove.
 */
export function validarMudancaAdminGlobal(args: {
  ator: UserProfile | null | undefined;
  alvo: UserProfile;
  tornarAdmin: boolean;
  usuarios: UserProfile[];
}): string | null {
  const { ator, alvo, tornarAdmin, usuarios } = args;

  if (!isGlobalAdmin(ator)) {
    return "Só um admin global pode alterar o papel de admin global.";
  }

  if (tornarAdmin) {
    if (alvo.role === "admin") return "Este usuário já é admin global.";
    if (!alvo.active) {
      return "Este cadastro ainda está pendente. Vincule o usuário a uma organização antes de torná-lo admin global.";
    }
    return null;
  }

  if (alvo.role !== "admin") return "Este usuário não é admin global.";

  const outrosAdmins = contarAdminsGlobaisAtivos(
    usuarios.filter((u) => u.uid !== alvo.uid)
  );
  if (outrosAdmins === 0) {
    return "Não é possível remover o último admin global.";
  }
  if (ator && alvo.uid === ator.uid) {
    return "Você não pode remover o seu próprio papel de admin global. Peça a outro admin global.";
  }
  return null;
}
