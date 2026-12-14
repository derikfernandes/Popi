import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", { pretendToBeVisual: true });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  KeyboardEvent: dom.window.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { default: FiltroMinimoLigacoes } = await import("./FiltroMinimoLigacoes");
const { definirRegraDeLigacoes, removerRegraDeLigacoes } = await import("../../utils/minimoLigacoes");

let ok = 0;
async function check(nome: string, fn: () => void | Promise<void>) {
  await fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

type Regra = { tipo: string; minimo: number };

function digitar(input: HTMLInputElement, texto: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, texto);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

function escolher(select: HTMLSelectElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value")!.set!;
  setter.call(select, valor);
  select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

/** Monta o campo com um "pai" que guarda as regras, como fazem o Catálogo e o painel do grafo. */
async function montar(inicial: Regra[] = [], variante: "catalogo" | "grafo" = "catalogo") {
  const container = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(container);
  let atuais: Regra[] = inicial;
  let definir: (r: Regra[]) => void = () => {};
  function Pai() {
    const [regras, setRegras] = React.useState<Regra[]>(inicial);
    definir = setRegras;
    atuais = regras;
    return (
      <FiltroMinimoLigacoes
        regras={regras as never}
        aoAdicionar={(tipo, minimo) => setRegras((p) => definirRegraDeLigacoes(p as never, tipo, minimo))}
        aoRemover={(tipo) => setRegras((p) => removerRegraDeLigacoes(p as never, tipo))}
        variante={variante}
        idDoTeste="campo"
      />
    );
  }
  const raiz = createRoot(container);
  await act(async () => raiz.render(<Pai />));
  const q = <T extends Element>(sel: string) => container.querySelector(sel) as T;
  return {
    container,
    q,
    input: () => q<HTMLInputElement>('[data-testid="campo"]'),
    select: () => q<HTMLSelectElement>('[data-testid="campo-tipo"]'),
    botao: () => q<HTMLButtonElement>('[data-testid="campo-adicionar"]'),
    regras: () => atuais,
    chips: () => Array.from(container.querySelectorAll('[data-testid^="campo-regra-"]')).map((c) => c.textContent?.replace("×", "").trim()),
    limparDeFora: () => act(async () => definir([])),
    desmontar: () => act(async () => raiz.unmount()),
  };
}

async function adicionar(m: Awaited<ReturnType<typeof montar>>, tipo: string, numero: string) {
  await act(async () => escolher(m.select(), tipo));
  await act(async () => digitar(m.input(), numero));
  await act(async () => m.botao().click());
}

console.log("== Campo 'Mínimo de ligações por tipo' ==");

await check("aparece em português: seletor com 'Todos os tipos' e os tipos existentes, número e botão", () => {
  const html = renderToStaticMarkup(<FiltroMinimoLigacoes regras={[]} aoAdicionar={() => {}} aoRemover={() => {}} />);
  assert.match(html, /Mínimo de ligações por tipo/);
  assert.match(html, /Todos os tipos/);
  assert.match(html, /Sistemas e Ferramentas/);
  assert.match(html, /Procedimentos/);
  assert.match(html, /type="number"/);
  assert.match(html, /Adicionar regra/);
  assert.doesNotMatch(html, /campo-regras|data-testid="filtro-minimo-ligacoes-regra-/, "sem regras, sem chips");
});

await check("o botão só liga com um número válido; 0, vazio e negativo não adicionam", async () => {
  const m = await montar();
  assert.equal(m.botao().disabled, true);
  for (const t of ["0", "-3", "abc"]) {
    await act(async () => digitar(m.input(), t));
    assert.equal(m.botao().disabled, true, t);
  }
  await act(async () => digitar(m.input(), "2"));
  assert.equal(m.botao().disabled, false);
  assert.deepEqual(m.regras(), []);
  await m.desmontar();
});

await check("escolher o tipo, digitar o número e adicionar cria a regra como chip e limpa o número", async () => {
  const m = await montar();
  await adicionar(m, "sistema", "3");
  assert.deepEqual(m.regras(), [{ tipo: "sistema", minimo: 3 }]);
  assert.deepEqual(m.chips(), ["Sistemas e Ferramentas: mín. 3"]);
  assert.equal(m.input().value, "", "campo pronto para a próxima regra");
  await m.desmontar();
});

await check("Enter no campo numérico também adiciona", async () => {
  const m = await montar();
  await act(async () => digitar(m.input(), "4"));
  await act(async () => m.input().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  assert.deepEqual(m.regras(), [{ tipo: "todos", minimo: 4 }]);
  await m.desmontar();
});

await check("uma regra por tipo: repetir o tipo troca o mínimo; vários tipos viram vários chips", async () => {
  const m = await montar();
  await adicionar(m, "sistema", "3");
  await adicionar(m, "setor", "2");
  await act(async () => escolher(m.select(), "cargo"));
  assert.equal(m.botao().textContent, "Adicionar regra", "tipo ainda sem regra");
  await act(async () => escolher(m.select(), "sistema"));
  assert.equal(m.botao().textContent, "Atualizar regra", "avisa que vai trocar a regra existente");
  await adicionar(m, "sistema", "5");
  assert.deepEqual(m.regras(), [
    { tipo: "sistema", minimo: 5 },
    { tipo: "setor", minimo: 2 },
  ]);
  assert.equal(m.chips().length, 2);
  await m.desmontar();
});

await check("'Todos os tipos' também vira regra, com o nome certo no chip", async () => {
  const m = await montar();
  await adicionar(m, "todos", "1");
  assert.deepEqual(m.chips(), ["Todos os tipos: mín. 1"]);
  await m.desmontar();
});

await check("o botão × do chip remove só aquela regra", async () => {
  const m = await montar([
    { tipo: "sistema", minimo: 3 },
    { tipo: "setor", minimo: 2 },
  ]);
  assert.equal(m.chips().length, 2);
  await act(async () => m.q<HTMLButtonElement>('[data-testid="campo-remover-sistema"]').click());
  assert.deepEqual(m.regras(), [{ tipo: "setor", minimo: 2 }]);
  assert.equal(m.q('[data-testid="campo-remover-sistema"]'), null);
  assert.match(m.q('[data-testid="campo-remover-setor"]').getAttribute("aria-label") || "", /Remover regra de Setores e Departamentos/);
  await m.desmontar();
});

await check("quando as regras são zeradas por fora (Limpar filtros, troca de organização), os chips somem", async () => {
  const m = await montar([{ tipo: "sistema", minimo: 3 }]);
  assert.equal(m.chips().length, 1);
  await m.limparDeFora();
  assert.equal(m.chips().length, 0);
  assert.equal(m.q('[data-testid="campo-regras"]'), null);
  await m.desmontar();
});

await check("a versão do painel do grafo usa o mesmo componente, com título e ajuda", async () => {
  const m = await montar([], "grafo");
  assert.match(m.container.textContent || "", /Mínimo de ligações por tipo/);
  assert.match(m.container.textContent || "", /Tipos sem regra aparecem inteiros/);
  await m.desmontar();
});

await check("no grafo a ajuda explica a diferença: regra de tipo conta o que está visível; 'Todos os tipos' conta todas as relações ativas", async () => {
  const m = await montar([], "grafo");
  const texto = m.container.textContent || "";
  assert.match(texto, /conta só as ligações com o que está visível no grafo/);
  assert.match(texto, /"Todos os tipos": conta todas as relações ativas, mesmo as com nós escondidos/);
  assert.match(texto, /o nó precisa passar nas duas/);
  await m.desmontar();
  const c = await montar([], "catalogo");
  assert.doesNotMatch(c.container.textContent || "", /visível no grafo/);
  await c.desmontar();
});

console.log(`\n${ok} verificações passaram.`);
