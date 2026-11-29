import published from "../data/yearArchive.json";
import YearArchiveExperiment, { type ArchiveProps } from "./YearArchiveExperiment";

export default function ArchiveSnapshot(props: ArchiveProps) {
  return <YearArchiveExperiment {...props} snapshot={published} />;
}
