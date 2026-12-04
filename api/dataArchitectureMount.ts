/**
 * Montagem lazy do Data Architecture.
 * Mantém o cold start de api/index.ts livre de firebase-admin e da árvore DA.
 * Falha de import → JSON 503 (nunca FUNCTION_INVOCATION_FAILED text/plain).
 *
 * Em produção/Vercel carrega `dataArchitecture.bundled.js` (esbuild), que embute
 * src/modules/data-architecture e evita ERR_MODULE_NOT_FOUND de imports ESM bare
 * apontando para .ts em /var/task. Em dev, cai no fonte `dataArchitecture.js`.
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

async function importDataArchitectureModule(): Promise<{
  registerDataArchitectureRoutes: (
    router: Router,
    deps?: DataArchitectureMountDeps
  ) => void;
}> {
  try {
    return await import("./dataArchitecture.bundled.js");
  } catch (bundleErr: any) {
    // Dev local (tsx) sem bundle ainda.
    try {
      return await import("./dataArchitecture.js");
    } catch (srcErr: any) {
      const detail = [
        `bundled: ${bundleErr?.message || bundleErr}`,
        `source: ${srcErr?.message || srcErr}`,
      ].join(" | ");
      throw new Error(detail);
    }
  }
}

function loadDaRouter(deps: DataArchitectureMountDeps): Promise<Router> {
  if (!routerPromise) {
    routerPromise = importDataArchitectureModule()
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
          detail: (lastLoadError || err?.message || String(err)).slice(0, 700),
          code: "DA_MODULE_LOAD_FAILED",
          hint:
            "Em Vercel o build deve gerar api/dataArchitecture.bundled.js (npm run da:bundle-api). Sem o bundle, Node ESM não resolve .ts em /var/task.",
        });
      });
  });
}
