import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "./router";
import App from "./App.tsx";
import "./index.css";

// Após um deploy, abas já abertas pedem chunks com hash antigo que não existem mais.
// Recarrega (uma vez) para buscar o index.html novo, mantendo a URL atual.
const CHUNK_RELOAD_KEY = "popi_chunk_reload_at";
window.addEventListener("vite:preloadError", () => {
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
  if (Date.now() - last < 10_000) return;
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);
