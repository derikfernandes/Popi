/**
 * Montagem lazy do Data Architecture.
 * Mantém o cold start de api/index.ts livre de firebase-admin e da árvore DA.
 * Falha de import → JSON 503 (nunca FUNCTION_INVOCATION_FAILED text/plain).
 *
 * Importante: este arquivo NÃO deve importar `./dataArchitecture` estaticamente
 * (nem `import type` se o emit não apagar) — só `import()` dinâmico.
 */
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from "express";

export interface DataArchitectureMountDeps {
  generateContentWithFallback?: (
    params: { model: string; contents: any; config?: any },
    maxRetries?: number
  ) => Promise<{ text: string; modelUsed?: string }>;
  loadSemanticPromptTemplate?: () => Promise<string | null>;
}

let routerPromise: Promise<Router> | null = null;
let lastLoadError: string | null = null;

function loadDaRouter(deps: DataArchitectureMountDeps): Promise<Router> {
  if (!routerPromise) {
    routerPromise = import("./dataArchitecture.js")
      .then((mod) => {
        const router = express.Router();
        mod.registerDataArchitectureRoutes(router, deps);
        return router;
      })
      .catch((err: any) => {
        lastLoadError = err?.message || String(err);
        routerPromise = null;
        console.error("[data-architecture] lazy import failed:", err);
        throw err;
      });
  }
  return routerPromise;
}

/**
 * Monta `/api/data-architecture/*` com import dinâmico na 1ª request.
 * CJS-safe (sem top-level await).
 */
export function mountDataArchitectureLazy(
  app: Express,
  deps: DataArchitectureMountDeps = {}
): void {
  app.use("/api/data-architecture", (req: Request, res: Response, next: NextFunction) => {
    void loadDaRouter(deps)
      .then((router) => {
        router(req, res, next);
      })
      .catch((err: any) => {
        if (res.headersSent) return;
        res.status(503).json({
          error:
            "Módulo Data Architecture falhou ao carregar no serverless (lazy import).",
          detail: (lastLoadError || err?.message || String(err)).slice(0, 500),
          code: "DA_MODULE_LOAD_FAILED",
          hint:
            "Crash no import de api/dataArchitecture ou firebase-admin — não no Express. Confira includeFiles e logs Vercel.",
        });
      });
  });
}
