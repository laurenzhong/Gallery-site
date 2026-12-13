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

const WorkbenchPane = dashboardPane(() =>
  import("./Workbench").then((module) => ({ default: module.Workbench })),
);
const ImportPane = dashboardPane(() =>
  import("./PhotoImportDashboard").then((module) => ({ default: module.PhotoImportDashboard })),
);
const LibraryPane = dashboardPane(() =>
  import("./PhotoLibraryDashboard").then((module) => ({ default: module.PhotoLibraryDashboard })),
);
const MapPane = dashboardPane(() =>
  import("./PhotoMapEditorDashboard").then((module) => ({ default: module.PhotoMapEditorDashboard })),
);

export function Workbench() { return <WorkbenchPane/>; }
export function PhotoImportDashboard() { return <ImportPane/>; }
export function PhotoLibraryDashboard() { return <LibraryPane/>; }
export function PhotoMapEditorDashboard() { return <MapPane/>; }
