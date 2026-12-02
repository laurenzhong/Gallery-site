export type ImportSelection = { files: File[]; folderName?: string };

export function selectedFolder(files: File[]): ImportSelection {
  const folderName = files[0]?.webkitRelativePath.split("/")[0];
  if (!folderName) throw new Error("没有读到文件夹里的照片，请重新选择文件夹。");
  return { folderName, files };
}

async function readDirectory(entry: FileSystemDirectoryEntry, files: File[]) {
  const reader = entry.createReader();
  for (;;) {
    const children = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!children.length) return;
    for (const child of children) {
      if (child.isDirectory) await readDirectory(child as FileSystemDirectoryEntry, files);
      else if (child.isFile) {
        const file = await new Promise<File>((resolve, reject) => (child as FileSystemFileEntry).file(resolve, reject));
        files.push(file);
      }
    }
  }
}

export async function droppedPhotos(transfer: DataTransfer): Promise<ImportSelection> {
  // Capture the entries and files while the drop event still has access to them.
  const items = Array.from(transfer.items ?? []).filter((item) => item.kind === "file");
  const entries = items.map((item) => item.webkitGetAsEntry?.());
  const directories = entries.filter((entry) => entry?.isDirectory);
  if (!directories.length) return { files: Array.from(transfer.files) };
  if (entries.length !== 1) throw new Error("每次请拖入一个相册文件夹，散张照片可以另一次导入。");
  const root = directories[0] as FileSystemDirectoryEntry;
  const files: File[] = [];
  await readDirectory(root, files);
  return { folderName: root.name, files };
}
