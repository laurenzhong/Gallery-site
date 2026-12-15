type Status = "complete" | "unavailable" | "error";
export type SuggestionProgress = Record<Status, number> & { total: number; done: number };

// Location inference is separate from the upload queue. A slow model cannot
// delay another import, and overlapping batches still share the same two slots.
export function createImportSuggestions(
  request: (id: string, importBatch: string) => Promise<{ status: Status }>,
  report: (progress: SuggestionProgress) => void,
) {
  const pending = new Map<string, string>();
  const running = new Set<string>();
  const empty = () => ({ total: 0, done: 0, complete: 0, unavailable: 0, error: 0 });
  let progress = empty();
  async function run() {
    while (pending.size && running.size < 2) {
      const [id, batch] = pending.entries().next().value!;
      pending.delete(id);
      running.add(id);
      let status: Status;
      try {
        status = (await request(id, batch)).status;
      } catch {
        status = "error";
      }
      running.delete(id);
      progress[status]++;
      progress.done++;
      report({ ...progress });
    }
  }
  return (ids: Iterable<string>, batch: string) => {
    if (progress.done === progress.total) progress = empty();
    for (const id of ids) {
      if (running.has(id) || pending.has(id)) continue;
      pending.set(id, batch);
      progress.total++;
    }
    if (pending.size) {
      report({ ...progress });
      void run();
      void run();
    }
  };
}
