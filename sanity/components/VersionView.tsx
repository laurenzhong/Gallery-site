import { lazy, Suspense } from "react";
import type { UserViewComponent } from "sanity/structure";
const History = lazy(() => import("./VersionPanel"));
export const VersionView: UserViewComponent = props => (
  <Suspense fallback={<p role="status">正在打开版本记录…</p>}>
    <History key={props.documentId} {...props} />
  </Suspense>
);
