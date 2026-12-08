import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";

// Serve the app shell with a 404 status for unknown paths. The client router
// renders the "page not found" view from the same bundle.
try {
  await copyFile(resolve("dist/index.html"), resolve("dist/404.html"));
  console.log("Generated 404.html from the app shell");
} catch (error) {
  console.error("Could not generate 404.html", error);
  process.exitCode = 1;
}
