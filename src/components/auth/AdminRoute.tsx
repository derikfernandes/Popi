import React from "react";
import { Navigate } from "../../router";
import { ROUTES } from "../../constants/routes";
import { usePopiData } from "../../contexts/PopiDataContext";
import { canAccessAdminPanel } from "../../permissions";

/** Protege rotas administrativas (admin global ou admin da organização). */
export default function AdminRoute({ children }: { children: React.ReactNode }) {
  const { userProfile, membroAtivo } = usePopiData();

  if (!canAccessAdminPanel(userProfile, membroAtivo)) {
    return <Navigate to={ROUTES.mapeamento} replace />;
  }

  return <>{children}</>;
}
