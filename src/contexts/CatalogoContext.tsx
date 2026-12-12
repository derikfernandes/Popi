import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePopiData } from "./PopiDataContext";
import {
  atualizarValidacaoDeEntidades,
  carregarCatalogoDaOrganizacao,
  descartarPossivelDuplicata,
  guardarCatalogoEmCache,
  reclassificarEntidade,
  salvarDefinicaoDaEntidade,
} from "../firebaseCatalogo";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../types/intelligence";
import {
  emptyCatalogoPorTipo,
  pendentesPorTipo,
  podeAdministrarCatalogo,
  podeValidarEntidadeCatalogo,
} from "../utils/catalogoEntidades";

interface CatalogoContextValue {
  catalogo: CatalogoPorTipo;
  carregando: boolean;
  tiposComFalha: string[];
  pendentes: Partial<Record<KnowledgeEntityType, number>>;
  ehAdmin: boolean;
  ocupado: boolean;
  erro: string | null;
  limparErro: () => void;
  recarregar: (opcoes?: { silencioso?: boolean }) => Promise<void>;
  podeValidar: (entidade: EntidadeCatalogo) => boolean;
  validar: (entidades: EntidadeCatalogo[], acao: AcaoValidacao, observacao?: string) => Promise<boolean>;
  salvarDefinicao: (entidade: EntidadeCatalogo, texto: string, validarJunto: boolean) => Promise<boolean>;
  mudarTipo: (entidade: EntidadeCatalogo, novoTipo: KnowledgeEntityType) => Promise<boolean>;
  descartarDuplicata: (entidade: EntidadeCatalogo) => Promise<boolean>;
}

const CatalogoContext = createContext<CatalogoContextValue | null>(null);

function mensagemDeErro(err: unknown): string {
  const codigo = (err as { code?: string } | null)?.code;
  if (codigo === "permission-denied") {
    return "Você não tem permissão para fazer isso com esta entidade.";
  }
  return err instanceof Error && err.message ? err.message : "Não foi possível salvar agora. Tente de novo.";
}

function substituir(catalogo: CatalogoPorTipo, alvo: EntidadeCatalogo, campos: Record<string, unknown>): CatalogoPorTipo {
  return {
    ...catalogo,
    [alvo.tipo]: catalogo[alvo.tipo].map((e) => (e.id === alvo.id ? ({ ...e, ...campos } as EntidadeCatalogo) : e)),
  };
}

export function CatalogoProvider({ children }: { children: React.ReactNode }) {
  const { organizacaoAtiva, userProfile, membroAtivo } = usePopiData();
  const organizacaoId = organizacaoAtiva?.id || null;

  const [catalogo, setCatalogo] = useState<CatalogoPorTipo>(emptyCatalogoPorTipo);
  const [carregando, setCarregando] = useState(true);
  const [tiposComFalha, setTiposComFalha] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const organizacaoDaUltimaLeitura = useRef<string | null>(null);

  const recarregar = useCallback(
    async (opcoes?: { silencioso?: boolean }) => {
      if (!organizacaoId) return;
      if (!opcoes?.silencioso) setCarregando(true);
      try {
        const resultado = await carregarCatalogoDaOrganizacao(organizacaoId, userProfile, membroAtivo);
        if (organizacaoDaUltimaLeitura.current !== null && organizacaoDaUltimaLeitura.current !== organizacaoId) return;
        setCatalogo(resultado.catalogo);
        setTiposComFalha(resultado.tiposComFalha);
      } finally {
        setCarregando(false);
      }
    },
    [organizacaoId, userProfile, membroAtivo]
  );

  useEffect(() => {
    organizacaoDaUltimaLeitura.current = organizacaoId;
    setCatalogo(emptyCatalogoPorTipo());
  }, [organizacaoId]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  useEffect(() => {
    if (!organizacaoId || carregando || tiposComFalha.length === KNOWLEDGE_ENTITY_TYPES.length) return;
    guardarCatalogoEmCache(organizacaoId, userProfile, catalogo);
  }, [organizacaoId, userProfile, catalogo, carregando, tiposComFalha]);

  const ehAdmin = podeAdministrarCatalogo(userProfile, membroAtivo);
  const quem = useMemo(
    () => ({ uid: userProfile?.uid || "", nome: userProfile?.display_name || userProfile?.email || "" }),
    [userProfile]
  );

  const podeValidar = useCallback(
    (entidade: EntidadeCatalogo) => podeValidarEntidadeCatalogo(userProfile, membroAtivo, entidade),
    [userProfile, membroAtivo]
  );

  const executar = useCallback(async (acao: () => Promise<void>): Promise<boolean> => {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      return true;
    } catch (err) {
      console.warn("Catálogo: não foi possível salvar.", err);
      setErro(mensagemDeErro(err));
      return false;
    } finally {
      setOcupado(false);
    }
  }, []);

  const validar = useCallback(
    (entidades: EntidadeCatalogo[], acao: AcaoValidacao, observacao?: string) =>
      executar(async () => {
        if (!organizacaoId) return;
        const permitidas = entidades.filter(podeValidar);
        if (permitidas.length === 0) throw new Error("Nenhuma das entidades escolhidas pode ser validada por você.");
        const escrito = await atualizarValidacaoDeEntidades(
          organizacaoId,
          permitidas.map((e) => ({ tipo: e.tipo, id: e.id })),
          acao,
          quem,
          observacao
        );
        setCatalogo((atual) => {
          let proximo = atual;
          for (const e of permitidas) proximo = substituir(proximo, e, escrito);
          return proximo;
        });
      }),
    [executar, organizacaoId, podeValidar, quem]
  );

  const salvarDefinicao = useCallback(
    (entidade: EntidadeCatalogo, texto: string, validarJunto: boolean) =>
      executar(async () => {
        if (!organizacaoId) return;
        const campos = await salvarDefinicaoDaEntidade(organizacaoId, entidade, texto, validarJunto, quem);
        setCatalogo((atual) => substituir(atual, entidade, campos));
      }),
    [executar, organizacaoId, quem]
  );

  const mudarTipo = useCallback(
    (entidade: EntidadeCatalogo, novoTipo: KnowledgeEntityType) =>
      executar(async () => {
        if (!organizacaoId) return;
        await reclassificarEntidade(organizacaoId, entidade, novoTipo, quem.uid);
        await recarregar({ silencioso: true });
      }),
    [executar, organizacaoId, quem.uid, recarregar]
  );

  const descartarDuplicata = useCallback(
    (entidade: EntidadeCatalogo) =>
      executar(async () => {
        if (!organizacaoId) return;
        const campos = await descartarPossivelDuplicata(organizacaoId, entidade, quem.uid);
        setCatalogo((atual) => substituir(atual, entidade, campos));
      }),
    [executar, organizacaoId, quem.uid]
  );

  const pendentes = useMemo(() => pendentesPorTipo(catalogo), [catalogo]);

  const valor = useMemo<CatalogoContextValue>(
    () => ({
      catalogo,
      carregando,
      tiposComFalha,
      pendentes,
      ehAdmin,
      ocupado,
      erro,
      limparErro: () => setErro(null),
      recarregar,
      podeValidar,
      validar,
      salvarDefinicao,
      mudarTipo,
      descartarDuplicata,
    }),
    [catalogo, carregando, tiposComFalha, pendentes, ehAdmin, ocupado, erro, recarregar, podeValidar, validar, salvarDefinicao, mudarTipo, descartarDuplicata]
  );

  return <CatalogoContext.Provider value={valor}>{children}</CatalogoContext.Provider>;
}

export function useCatalogo(): CatalogoContextValue {
  const ctx = useContext(CatalogoContext);
  if (!ctx) throw new Error("useCatalogo deve ser usado dentro de <CatalogoProvider>.");
  return ctx;
}
