import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePopiData } from "./PopiDataContext";
import {
  atualizarValidacaoDeEntidades,
  carregarCatalogoDaOrganizacao,
  desfazerFusao as desfazerFusaoNoCatalogo,
  desfazerRenomeacaoDaEntidade,
  descartarPossivelDuplicata,
  renomearEntidade as renomearEntidadeNoCatalogo,
  type ResultadoDesfazerRenomeacao,
  type ResultadoRenomear,
  fundirEntidades as fundirEntidadesNoCatalogo,
  guardarCatalogoEmCache,
  previaFusao as previaFusaoNoCatalogo,
  publicarCatalogoEmCache,
  reclassificarEntidade,
  salvarDefinicaoDaEntidade,
} from "../firebaseCatalogo";
import type { ResultadoDesfazer, ResultadoFusao, ResultadoPrevia } from "../firebaseFusaoCore";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo";
import { candidatosParaFundir, podeDesfazerFusao } from "../utils/fusaoEntidades";
import type { EscolhaDeDefinicao } from "../utils/definicaoNaFusao";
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
  /** Pede a carga do catálogo. Telas que não usam o catálogo não chamam. */
  solicitarCatalogo: () => void;
  recarregar: (opcoes?: { silencioso?: boolean }) => Promise<void>;
  /** Aplica catálogo já em memória (após lote/edição) sem reler o Firestore. */
  aplicarCatalogoEmMemoria: (proximo: CatalogoPorTipo) => void;
  podeValidar: (entidade: EntidadeCatalogo) => boolean;
  validar: (entidades: EntidadeCatalogo[], acao: AcaoValidacao, observacao?: string) => Promise<boolean>;
  salvarDefinicao: (entidade: EntidadeCatalogo, texto: string, validarJunto: boolean) => Promise<boolean>;
  mudarTipo: (entidade: EntidadeCatalogo, novoTipo: KnowledgeEntityType) => Promise<boolean>;
  descartarDuplicata: (entidade: EntidadeCatalogo) => Promise<boolean>;
  /** Só administrador da organização. Nunca lança: o motivo vem no resultado. */
  renomear: (entidade: EntidadeCatalogo, novoNome: string) => Promise<ResultadoRenomear>;
  desfazerRenomeacao: (entidade: EntidadeCatalogo) => Promise<ResultadoDesfazerRenomeacao>;
  /** Entidades do mesmo tipo com que esta pode ser fundida por quem está logado. */
  candidatosParaFundir: (entidade: EntidadeCatalogo) => EntidadeCatalogo[];
  previaFusao: (fica: EntidadeCatalogo, duplicado: EntidadeCatalogo, definicao?: EscolhaDeDefinicao | null) => Promise<ResultadoPrevia>;
  fundir: (fica: EntidadeCatalogo, duplicado: EntidadeCatalogo, definicao?: EscolhaDeDefinicao | null) => Promise<ResultadoFusao>;
  /** Registros fundidos nesta entidade que a pessoa ainda pode desfazer. */
  fusoesQuePodeDesfazer: (fica: EntidadeCatalogo) => EntidadeCatalogo[];
  desfazerFusao: (registro: EntidadeCatalogo) => Promise<ResultadoDesfazer>;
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
  const { organizacaoAtiva, userProfile, membroAtivo, visiblePopis } = usePopiData();
  const organizacaoId = organizacaoAtiva?.id || null;

  const [catalogo, setCatalogo] = useState<CatalogoPorTipo>(emptyCatalogoPorTipo);
  const [carregando, setCarregando] = useState(false);
  const [tiposComFalha, setTiposComFalha] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [solicitado, setSolicitado] = useState(false);
  const [jaCarregou, setJaCarregou] = useState(false);
  const organizacaoDaUltimaLeitura = useRef<string | null>(null);
  const catalogoRef = useRef(catalogo);
  catalogoRef.current = catalogo;

  const solicitarCatalogo = useCallback(() => {
    setSolicitado(true);
  }, []);

  const recarregar = useCallback(
    async (opcoes?: { silencioso?: boolean }) => {
      if (!organizacaoId) return;
      if (!opcoes?.silencioso) setCarregando(true);
      try {
        const resultado = await carregarCatalogoDaOrganizacao(organizacaoId, userProfile, membroAtivo);
        if (organizacaoDaUltimaLeitura.current !== null && organizacaoDaUltimaLeitura.current !== organizacaoId) return;
        setCatalogo(resultado.catalogo);
        setTiposComFalha(resultado.tiposComFalha);
        setJaCarregou(true);
      } finally {
        setCarregando(false);
      }
    },
    [organizacaoId, userProfile, membroAtivo]
  );

  const aplicarCatalogoEmMemoria = useCallback((proximo: CatalogoPorTipo) => {
    setCatalogo(proximo);
    setTiposComFalha([]);
    setJaCarregou(true);
  }, []);

  const publicarAposEdicao = useCallback(
    (proximo: CatalogoPorTipo) => {
      if (!organizacaoId || !userProfile) return;
      void publicarCatalogoEmCache(organizacaoId, { perfil: userProfile, membro: membroAtivo }, proximo);
    },
    [organizacaoId, userProfile, membroAtivo]
  );

  useEffect(() => {
    organizacaoDaUltimaLeitura.current = organizacaoId;
    setCatalogo(emptyCatalogoPorTipo());
    setJaCarregou(false);
    setTiposComFalha([]);
  }, [organizacaoId]);

  useEffect(() => {
    if (!solicitado || !organizacaoId) return;
    void recarregar();
  }, [solicitado, organizacaoId, recarregar]);

  useEffect(() => {
    if (!jaCarregou || !organizacaoId || carregando || tiposComFalha.length === KNOWLEDGE_ENTITY_TYPES.length) return;
    guardarCatalogoEmCache(organizacaoId, userProfile, catalogo);
  }, [jaCarregou, organizacaoId, userProfile, catalogo, carregando, tiposComFalha]);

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
        let proximo = catalogoRef.current;
        for (const e of permitidas) proximo = substituir(proximo, e, escrito);
        catalogoRef.current = proximo;
        setCatalogo(proximo);
        publicarAposEdicao(proximo);
      }),
    [executar, organizacaoId, podeValidar, quem, publicarAposEdicao]
  );

  const salvarDefinicao = useCallback(
    (entidade: EntidadeCatalogo, texto: string, validarJunto: boolean) =>
      executar(async () => {
        if (!organizacaoId) return;
        const campos = await salvarDefinicaoDaEntidade(organizacaoId, entidade, texto, validarJunto, quem);
        const proximo = substituir(catalogoRef.current, entidade, campos);
        catalogoRef.current = proximo;
        setCatalogo(proximo);
        publicarAposEdicao(proximo);
      }),
    [executar, organizacaoId, quem, publicarAposEdicao]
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
        const proximo = substituir(catalogoRef.current, entidade, campos);
        catalogoRef.current = proximo;
        setCatalogo(proximo);
        publicarAposEdicao(proximo);
      }),
    [executar, organizacaoId, quem.uid, publicarAposEdicao]
  );

  const renomear = useCallback(
    async (entidade: EntidadeCatalogo, novoNome: string): Promise<ResultadoRenomear> => {
      if (!organizacaoId || !ehAdmin) return { ok: false, motivo: "Só o administrador da organização pode renomear entidades." };
      setOcupado(true);
      setErro(null);
      try {
        const resultado = await renomearEntidadeNoCatalogo(organizacaoId, entidade, novoNome, quem);
        if (resultado.ok) {
          const proximo = substituir(catalogoRef.current, entidade, resultado.campos);
          catalogoRef.current = proximo;
          setCatalogo(proximo);
          publicarAposEdicao(proximo);
        }
        return resultado;
      } catch (err) {
        console.warn("Catálogo: não foi possível renomear.", err);
        return { ok: false, motivo: mensagemDeErro(err) };
      } finally {
        setOcupado(false);
      }
    },
    [organizacaoId, ehAdmin, quem, publicarAposEdicao]
  );

  const desfazerRenomeacao = useCallback(
    async (entidade: EntidadeCatalogo): Promise<ResultadoDesfazerRenomeacao> => {
      if (!organizacaoId || !ehAdmin) return { ok: false, motivo: "Só o administrador da organização pode desfazer uma renomeação." };
      setOcupado(true);
      setErro(null);
      try {
        const resultado = await desfazerRenomeacaoDaEntidade(organizacaoId, entidade, quem);
        if (resultado.ok) {
          const proximo = substituir(catalogoRef.current, entidade, resultado.campos);
          catalogoRef.current = proximo;
          setCatalogo(proximo);
          publicarAposEdicao(proximo);
        }
        return resultado;
      } catch (err) {
        console.warn("Catálogo: não foi possível desfazer a renomeação.", err);
        return { ok: false, motivo: mensagemDeErro(err) };
      } finally {
        setOcupado(false);
      }
    },
    [organizacaoId, ehAdmin, quem, publicarAposEdicao]
  );

  const pendentes = useMemo(() => pendentesPorTipo(catalogo), [catalogo]);

  const candidatos = useCallback(
    (entidade: EntidadeCatalogo) =>
      candidatosParaFundir(
        userProfile,
        membroAtivo,
        entidade,
        (catalogo[entidade.tipo] || []).filter((e) => e.status_registro === "ativo")
      ),
    [userProfile, membroAtivo, catalogo]
  );

  const pedidoDeFusao = useCallback(
    (fica: EntidadeCatalogo, duplicado: EntidadeCatalogo, definicao?: EscolhaDeDefinicao | null) => ({
      organizacaoId: organizacaoId || "",
      perfil: userProfile,
      membro: membroAtivo,
      tipo: fica.tipo,
      ficaId: fica.id,
      duplicadoId: duplicado.id,
      quem,
      definicao: definicao ?? null,
    }),
    [organizacaoId, userProfile, membroAtivo, quem]
  );

  const previaFusao = useCallback(
    (fica: EntidadeCatalogo, duplicado: EntidadeCatalogo, definicao?: EscolhaDeDefinicao | null) =>
      previaFusaoNoCatalogo(pedidoDeFusao(fica, duplicado, definicao)),
    [pedidoDeFusao]
  );

  const fundir = useCallback(
    async (fica: EntidadeCatalogo, duplicado: EntidadeCatalogo, definicao?: EscolhaDeDefinicao | null): Promise<ResultadoFusao> => {
      setOcupado(true);
      setErro(null);
      try {
        const resultado = await fundirEntidadesNoCatalogo(pedidoDeFusao(fica, duplicado, definicao));
        if (resultado.ok) await recarregar({ silencioso: true });
        return resultado;
      } catch (err) {
        console.warn("Catálogo: não foi possível fundir.", err);
        return { ok: false, motivo: mensagemDeErro(err) };
      } finally {
        setOcupado(false);
      }
    },
    [pedidoDeFusao, recarregar]
  );

  const fusoesQuePodeDesfazer = useCallback(
    (fica: EntidadeCatalogo) =>
      (catalogo[fica.tipo] || []).filter(
        (e) =>
          e.status_registro === "mesclado" &&
          e.mesclado_em?.id === fica.id &&
          !!e.fusao &&
          podeDesfazerFusao(userProfile, membroAtivo, e, fica).ok
      ),
    [catalogo, userProfile, membroAtivo]
  );

  const popiParaSecretaria = useMemo(() => new Map(visiblePopis.map((p) => [p.id, p.secretaria_id])), [visiblePopis]);

  const desfazerFusao = useCallback(
    async (registro: EntidadeCatalogo): Promise<ResultadoDesfazer> => {
      setOcupado(true);
      setErro(null);
      try {
        const resultado = await desfazerFusaoNoCatalogo({
          organizacaoId: organizacaoId || "",
          perfil: userProfile,
          membro: membroAtivo,
          tipo: registro.tipo,
          duplicadoId: registro.id,
          quem,
          secretariaDoPopi: (popiId) => popiParaSecretaria.get(popiId),
        });
        if (resultado.ok) await recarregar({ silencioso: true });
        return resultado;
      } catch (err) {
        console.warn("Catálogo: não foi possível desfazer a fusão.", err);
        return { ok: false, motivo: mensagemDeErro(err) };
      } finally {
        setOcupado(false);
      }
    },
    [organizacaoId, userProfile, membroAtivo, quem, popiParaSecretaria, recarregar]
  );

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
      solicitarCatalogo,
      recarregar,
      aplicarCatalogoEmMemoria,
      podeValidar,
      validar,
      salvarDefinicao,
      mudarTipo,
      descartarDuplicata,
      renomear,
      desfazerRenomeacao,
      candidatosParaFundir: candidatos,
      previaFusao,
      fundir,
      fusoesQuePodeDesfazer,
      desfazerFusao,
    }),
    [
      catalogo,
      carregando,
      tiposComFalha,
      pendentes,
      ehAdmin,
      ocupado,
      erro,
      solicitarCatalogo,
      recarregar,
      aplicarCatalogoEmMemoria,
      podeValidar,
      validar,
      salvarDefinicao,
      mudarTipo,
      descartarDuplicata,
      renomear,
      desfazerRenomeacao,
      candidatos,
      previaFusao,
      fundir,
      fusoesQuePodeDesfazer,
      desfazerFusao,
    ]
  );

  return <CatalogoContext.Provider value={valor}>{children}</CatalogoContext.Provider>;
}

/** Lê o contexto sem pedir a carga. O provider de Intelligence usa isto até a tela abrir. */
export function useCatalogoEstado(): CatalogoContextValue {
  const ctx = useContext(CatalogoContext);
  if (!ctx) throw new Error("useCatalogo deve ser usado dentro de <CatalogoProvider>.");
  return ctx;
}

export function useCatalogo(): CatalogoContextValue {
  const ctx = useCatalogoEstado();
  const solicitarCatalogo = ctx.solicitarCatalogo;
  useEffect(() => {
    solicitarCatalogo();
  }, [solicitarCatalogo]);
  return ctx;
}
