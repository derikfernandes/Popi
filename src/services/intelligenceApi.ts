import type { POPI, POPIInput, POPIDocument } from "../types";
import type {
  DiagnosticContext,
  ExtractedPopiEntity,
  ExtractedPopiRelation,
  ImprovementSignal,
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  PopiIntelligenceDoc,
} from "../types/intelligence";
import { RequestAbortedError } from "./popiApi";
import type { ContextoCatalogoIA } from "../utils/catalogoContexto";

export interface ExtractPopiIntelligenceResponse {
  summary_digest: string;
  entities: ExtractedPopiEntity[];
  relations: ExtractedPopiRelation[];
  improvement_signals: ImprovementSignal[];
  embedding?: number[];
  model_used: string;
}

export interface ResolveAndLinkResponse {
  cross_relations: KgCrossRelationDoc[];
  diagnostics: KgDiagnosticDoc[];
}

async function parseError(res: Response, fallback: string): Promise<string> {
  const withStatus = `${fallback} (HTTP ${res.status})`;
  try {
    const body = (await res.json()) as { error?: string };
    return body.error || withStatus;
  } catch {
    return withStatus;
  }
}

async function postIntelligenceJson<T>(
  url: string,
  payload: unknown,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (signal?.aborted) {
    throw new RequestAbortedError();
  }

  if (!res.ok) {
    throw new Error(await parseError(res, "Falha na comunicação com o serviço de IA."));
  }

  return (await res.json()) as T;
}

export async function extractPopiIntelligence(params: {
  popi: POPI;
  inputs?: POPIInput | null;
  document?: POPIDocument | null;
  customPrompt?: string;
  catalogo?: ContextoCatalogoIA | null;
  signal?: AbortSignal;
}): Promise<ExtractPopiIntelligenceResponse> {
  return postIntelligenceJson<ExtractPopiIntelligenceResponse>(
    "/api/intelligence/extract-popi",
    {
      popi: params.popi,
      inputs: params.inputs || null,
      document: params.document || null,
      customPrompt: params.customPrompt,
      ...(params.catalogo ? { catalogo: params.catalogo } : {}),
    },
    params.signal
  );
}

export async function resolveAndLinkKnowledge(params: {
  extractions: PopiIntelligenceDoc[];
  customPrompt?: string;
  signal?: AbortSignal;
}): Promise<ResolveAndLinkResponse> {
  return postIntelligenceJson<ResolveAndLinkResponse>(
    "/api/intelligence/resolve-and-link",
    {
      extractions: params.extractions,
      customPrompt: params.customPrompt,
    },
    params.signal
  );
}

export interface GenerateDiagnosticsResponse {
  diagnostics: KgDiagnosticDoc[];
  dropped: Record<string, number>;
  model_used: string | null;
  note?: string;
}

export async function generateOrganizationalDiagnostics(params: {
  context: DiagnosticContext;
  customPrompt?: string;
  catalogo?: ContextoCatalogoIA | null;
  signal?: AbortSignal;
}): Promise<GenerateDiagnosticsResponse> {
  return postIntelligenceJson<GenerateDiagnosticsResponse>(
    "/api/intelligence/diagnostics",
    {
      context: params.context,
      customPrompt: params.customPrompt,
      ...(params.catalogo ? { catalogo: params.catalogo } : {}),
    },
    params.signal
  );
}

export interface JuntarDefinicoesResponse {
  definicao: string;
  model_used: string;
}

/** Sugestão da IA para juntar duas definições. Só manda tipo, nome e definição de cada lado. */
export async function juntarDefinicoesComIA(params: {
  tipo: string;
  a: { organizacao_id: string; nome: string; definicao: string };
  b: { organizacao_id: string; nome: string; definicao: string };
  signal?: AbortSignal;
}): Promise<JuntarDefinicoesResponse> {
  const resposta = await postIntelligenceJson<JuntarDefinicoesResponse>(
    "/api/intelligence/juntar-definicoes",
    { tipo: params.tipo, a: params.a, b: params.b },
    params.signal
  );
  const texto = typeof resposta?.definicao === "string" ? resposta.definicao.trim() : "";
  if (!texto) throw new Error("A IA não devolveu um texto utilizável.");
  if (texto.length > 1000) throw new Error("A IA devolveu um texto longo demais.");
  return { ...resposta, definicao: texto };
}
