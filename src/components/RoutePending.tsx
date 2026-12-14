import { useState } from "react";

// React replaces the document root before lazy views and their data are
// necessarily ready. Move the original nodes so in-flight images survive.
export function RoutePending() {
  const [entry] = useState(() => document.getElementById("route-entry"));
  return entry
    ? <div className="site-route-pending" ref={node => { if (node && entry.parentNode !== node) node.append(entry); }} />
    : <span className="site-route-pending sr-only" role="status">正在载入页面内容</span>;
}
