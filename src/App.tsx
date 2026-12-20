import React from "react";
import { Routes, Route, Navigate } from "./router";
import { PopiDataProvider } from "./contexts/PopiDataContext";
import { CatalogoProvider } from "./contexts/CatalogoContext";
import { PopIntelligenceProvider } from "./contexts/PopIntelligenceContext";
import AuthGate from "./components/auth/AuthGate";
import AdminRoute from "./components/auth/AdminRoute";
import AppLayout from "./layouts/AppLayout";
import PageLoading from "./components/PageLoading";
import { ROUTES } from "./constants/routes";

const MapeamentoPage = React.lazy(() => import("./pages/MapeamentoPage"));
const PopiFormPage = React.lazy(() => import("./pages/PopiFormPage"));
const PopiWorkspacePage = React.lazy(() => import("./pages/PopiWorkspacePage"));
const PopIntelligencePage = React.lazy(() => import("./pages/PopIntelligencePage"));
const AdminPage = React.lazy(() => import("./pages/AdminPage"));
const OrganizacoesPage = React.lazy(() => import("./pages/admin/OrganizacoesPage"));
const MoverPopiPage = React.lazy(() => import("./pages/admin/MoverPopiPage"));
const SecretariasPage = React.lazy(() => import("./pages/admin/SecretariasPage"));
const UsuariosPage = React.lazy(() => import("./pages/admin/UsuariosPage"));
const PromptsPage = React.lazy(() => import("./pages/admin/PromptsPage"));

function LazyPage({ children }: { children: React.ReactNode }) {
  return (
    <React.Suspense fallback={<PageLoading label="Carregando página..." />}>
      {children}
    </React.Suspense>
  );
}

export default function App() {
  return (
    <PopiDataProvider>
      <CatalogoProvider>
      <PopIntelligenceProvider>
      <AuthGate>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path={ROUTES.home}
              element={<Navigate to={ROUTES.mapeamento} replace />}
            />
            <Route
              path={ROUTES.mapeamento}
              element={
                <LazyPage>
                  <MapeamentoPage />
                </LazyPage>
              }
            />
            <Route
              path={ROUTES.mapeamentoNovo}
              element={
                <LazyPage>
                  <PopiFormPage />
                </LazyPage>
              }
            />
            <Route
              path="/mapeamento/:popiId"
              element={
                <LazyPage>
                  <PopiWorkspacePage />
                </LazyPage>
              }
            />
            <Route
              path="/mapeamento/:popiId/editar"
              element={
                <LazyPage>
                  <PopiFormPage />
                </LazyPage>
              }
            />
            <Route
              path={ROUTES.inteligencia}
              element={
                <LazyPage>
                  <PopIntelligencePage />
                </LazyPage>
              }
            />
            <Route
              path={ROUTES.admin}
              element={
                <AdminRoute>
                  <LazyPage>
                    <AdminPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path={ROUTES.adminOrganizacoes}
              element={
                <AdminRoute>
                  <LazyPage>
                    <OrganizacoesPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path={ROUTES.adminMoverPopi}
              element={
                <AdminRoute>
                  <LazyPage>
                    <MoverPopiPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path={ROUTES.adminSecretarias}
              element={
                <AdminRoute>
                  <LazyPage>
                    <SecretariasPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path={ROUTES.adminUsuarios}
              element={
                <AdminRoute>
                  <LazyPage>
                    <UsuariosPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path={ROUTES.adminPrompts}
              element={
                <AdminRoute>
                  <LazyPage>
                    <PromptsPage />
                  </LazyPage>
                </AdminRoute>
              }
            />
            <Route
              path="*"
              element={<Navigate to={ROUTES.mapeamento} replace />}
            />
          </Route>
        </Routes>
      </AuthGate>
      </PopIntelligenceProvider>
      </CatalogoProvider>
    </PopiDataProvider>
  );
}
