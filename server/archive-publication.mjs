export function hasArchivePublication(documents) {
  return Array.isArray(documents?.photos) && Array.isArray(documents.storyCoverIds);
}

export function archiveDocumentBody(renderer, rows, documents, year, frame) {
  const markup = renderer.archiveMarkup(documents, year, frame);
  const state = JSON.stringify(documents).replace(/</g, "\\u003c");
  return markup + "</div><script>" + rows + "</script><script>window.__archiveDocument=" + state + "</script>";
}
