/**
 * Classificação de erros Firestore/HTTP em mensagens legíveis (PT).
 * Compartilhado entre servidor e cliente.
 */

export type DaErrorCode =
  | "QUOTA_EXHAUSTED"
  | "PERMISSION_DENIED"
  | "UNAUTHENTICATED"
  | "NOT_ADMIN"
  | "ADMIN_SDK_NOT_CONFIGURED"
  | "NETWORK"
  | "NOT_FOUND"
  | "PAUSED"
  | "UNKNOWN";

export function errorText(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  const e = err as { message?: unknown; code?: unknown; details?: unknown };
  return [e.code, e.message, e.details].filter((x) => typeof x === "string" || typeof x === "number").join(" ");
}

export function isQuotaError(err: unknown): boolean {
  const text = errorText(err);
  const code = (err as { code?: unknown })?.code;
  return (
    code === 8 ||
    code === "resource-exhausted" ||
    code === "RESOURCE_EXHAUSTED" ||
    code === "QUOTA_EXHAUSTED" ||
    /RESOURCE_EXHAUSTED|resource-exhausted|Quota exceeded|quota/i.test(text)
  );
}

export function isPermissionError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return code === 7 || code === "permission-denied" || /PERMISSION_DENIED|permission-denied|insufficient permissions/i.test(errorText(err));
}

export function classifyError(err: unknown): DaErrorCode {
  const code = (err as { code?: unknown })?.code;
  if (typeof code === "string" && ["QUOTA_EXHAUSTED", "PERMISSION_DENIED", "UNAUTHENTICATED", "NOT_ADMIN", "ADMIN_SDK_NOT_CONFIGURED", "NETWORK", "PAUSED", "NOT_FOUND"].includes(code)) {
    return code as DaErrorCode;
  }
  if (isQuotaError(err)) return "QUOTA_EXHAUSTED";
  if (isPermissionError(err)) return "PERMISSION_DENIED";
  if ((err as { name?: string })?.name === "AbortError") return "PAUSED";
  if (/Failed to fetch|NetworkError|network/i.test(errorText(err))) return "NETWORK";
  return "UNKNOWN";
}

export const QUOTA_MESSAGE =
  "A cota gratuita do Firestore (plano Spark) acabou por hoje (RESOURCE_EXHAUSTED). " +
  "O que já foi lido continua na tela e a análise do código segue completa. " +
  "A cota diária volta por volta da meia-noite no horário do Pacífico (~5h em Brasília).";

export function friendlyMessage(code: DaErrorCode, fallback?: string): string {
  switch (code) {
    case "QUOTA_EXHAUSTED":
      return QUOTA_MESSAGE;
    case "PERMISSION_DENIED":
      return "O Firestore recusou a leitura (regras de segurança). Confirme que seu usuário é admin ativo.";
    case "UNAUTHENTICATED":
      return "Sessão expirada. Entre novamente.";
    case "NOT_ADMIN":
      return "Acesso restrito a administradores ativos.";
    case "ADMIN_SDK_NOT_CONFIGURED":
      return "O servidor não tem as credenciais do Firebase Admin (FIREBASE_ADMIN_*). A leitura do banco fica indisponível; a análise do código continua funcionando.";
    case "NETWORK":
      return "Falha de rede ao falar com o servidor.";
    case "PAUSED":
      return "Análise pausada.";
    case "NOT_FOUND":
      return "Recurso não encontrado no servidor.";
    default:
      return fallback || "Erro inesperado.";
  }
}
