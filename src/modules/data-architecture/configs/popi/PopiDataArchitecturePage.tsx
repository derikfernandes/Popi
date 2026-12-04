import React, { useMemo } from "react";
import { usePopiData } from "../../../../contexts/PopiDataContext.js";
import { db } from "../../../../firebase.js";
import { isAdminProfile } from "../../../../permissions.js";
import { FirestoreMetadataClient } from "../../adapters/firestore-client/firestoreMetadataClient.js";
import { DataArchitectureProvider } from "../../ui/context/DataArchitectureContext.js";
import DataArchitectureShell from "../../ui/layout/DataArchitectureShell.js";
import { popiArchitectureConfig } from "./popiArchitectureConfig.js";

/**
 * Ponte POPi → módulo agnóstico Data Architecture.
 * Todo acoplamento ao POPi fica restrito a configs/popi/.
 */
export default function PopiDataArchitecturePage() {
  const { currentUser, userProfile } = usePopiData();

  const repository = useMemo(() => new FirestoreMetadataClient(db), []);

  const actor = useMemo(
    () => ({
      uid: userProfile?.uid || currentUser?.uid || "unknown",
      email: userProfile?.email || currentUser?.email || null,
      display_name:
        userProfile?.display_name || currentUser?.displayName || null,
    }),
    [userProfile, currentUser]
  );

  const getIdToken = useMemo(
    () => async () => {
      if (!currentUser) throw new Error("Usuário não autenticado.");
      return currentUser.getIdToken();
    },
    [currentUser]
  );

  if (!isAdminProfile(userProfile)) {
    return (
      <div className="text-sm text-slate-500">
        Acesso restrito a administradores.
      </div>
    );
  }

  return (
    <DataArchitectureProvider
      repository={repository}
      actor={actor}
      getIdToken={getIdToken}
    >
      <DataArchitectureShell projectName={popiArchitectureConfig.projectName} />
    </DataArchitectureProvider>
  );
}
