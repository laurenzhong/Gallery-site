import { lazy, Suspense, type ComponentType } from "react";

function dashboardPane(load: () => Promise<{ default: ComponentType }>) {
  const Dashboard = lazy(load);
  return function DashboardPane() {
    return (
      <Suspense fallback={<p role="status" style={{ padding: 16 }}>正在加载面板…</p>}>
        <Dashboard />
      </Suspense>
    );
  };
}

export const PhotoImportDashboard = dashboardPane(() =>
  import("./PhotoImportDashboard").then((module) => ({ default: module.PhotoImportDashboard })),
);
export const PhotoLibraryDashboard = dashboardPane(() =>
  import("./PhotoLibraryDashboard").then((module) => ({ default: module.PhotoLibraryDashboard })),
);
export const PhotoMapEditorDashboard = dashboardPane(() =>
  import("./PhotoMapEditorDashboard").then((module) => ({ default: module.PhotoMapEditorDashboard })),
);
