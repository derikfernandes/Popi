import React from "react";
import { usePopiData } from "../../contexts/PopiDataContext";
import AdminUsers from "../../components/AdminUsers";
import OrgFilter from "../../components/OrgFilter";

export default function UsuariosPage() {
  const { secretarias, currentUser } = usePopiData();

  if (!currentUser) return null;

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      <OrgFilter />
      <AdminUsers secretarias={secretarias} currentUid={currentUser.uid} />
    </div>
  );
}
