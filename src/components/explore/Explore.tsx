import { Reader, type ExploreProps } from "./Reader";
import snapshotCovers from "./yearbookStoryCovers.json";
import Yearbook from "./Yearbook";

export default function Explore(props: ExploreProps) {
  return (
    <Reader {...props} snapshotCovers={snapshotCovers}>
      {view => <Yearbook settings={props.yearbook} {...view} />}
    </Reader>
  );
}
