import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", { pretendToBeVisual: true });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { default: FiltroMinimoLigacoes, textoDoMinimo } = await import("./FiltroMinimoLigacoes");

let ok = 0;
async function check(nome: string, fn: () => void | Promise<void>) {
  await fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function digitar(input: HTMLInputElement, texto: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, texto);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

/** Monta o campo com um "pai" que guarda o valor, como faz o filtro de verdade. */
async function montar(inicial = 0, variante: "catalogo" | "grafo" = "catalogo") {
  const container = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(container);
  const chamadas: number[] = [];
  let definir: (n: number) => void = () => {};
  function Pai() {
    const [valor, setValor] = React.useState(inicial);
    definir = setValor;
    return <FiltroMinimoLigacoes valor={valor} aoMudar={(n) => (chamadas.push(n), setValor(n))} variante={variante} idDoTeste="campo" />;
  }
  const raiz = createRoot(container);
  await act(async () => raiz.render(<Pai />));
  const input = container.querySelector("input") as HTMLInputElement;
  return { container, input, chamadas, definirDeFora: (n: number) => act(async () => definir(n)), desmontar: () => act(async () => raiz.unmount()) };
}

console.log("== Campo 'Mínimo de ligações' ==");

await check("aparece com rótulo em português e sem valor quando não há filtro", () => {
  const html = renderToStaticMarkup(<FiltroMinimoLigacoes valor={0} aoMudar={() => {}} />);
  assert.match(html, /Mínimo de ligações/);
  assert.match(html, /type="number"/);
  assert.match(html, /min="0"/);
  assert.doesNotMatch(html, /value="0"/);
  assert.match(html, /Vazio ou 0 mostra todas/);
});

await check("a versão do painel do grafo traz o título e a explicação", () => {
  const html = renderToStaticMarkup(<FiltroMinimoLigacoes valor={2} aoMudar={() => {}} variante="grafo" idDoTeste="grafo-campo" />);
  assert.match(html, /Mínimo de ligações/);
  assert.match(html, /value="2"/);
  assert.match(html, /pelo menos esse número de relações ativas/);
});

await check("digitar um número avisa o filtro; apagar volta para 0 (sem filtro)", async () => {
  const { input, chamadas, desmontar } = await montar();
  await act(async () => digitar(input, "3"));
  assert.deepEqual(chamadas, [3]);
  await act(async () => digitar(input, ""));
  assert.deepEqual(chamadas, [3, 0]);
  await desmontar();
});

await check("digitar 0, negativo ou texto vale como sem filtro e não repete aviso", async () => {
  const { input, chamadas, desmontar } = await montar();
  await act(async () => digitar(input, "0"));
  await act(async () => digitar(input, "-4"));
  assert.deepEqual(chamadas, [], "continua em 0, nada a avisar");
  await act(async () => digitar(input, "5"));
  await act(async () => digitar(input, "0"));
  assert.deepEqual(chamadas, [5, 0]);
  await desmontar();
});

await check("quando o filtro é limpo por fora (Limpar filtros), o campo esvazia", async () => {
  const { input, definirDeFora, desmontar } = await montar();
  await act(async () => digitar(input, "4"));
  assert.equal(input.value, "4");
  await definirDeFora(0);
  assert.equal(input.value, "");
  await desmontar();
});

await check("textoDoMinimo: 0 vira vazio", () => {
  assert.equal(textoDoMinimo(0), "");
  assert.equal(textoDoMinimo(7), "7");
});

console.log(`\n${ok} verificações passaram.`);
