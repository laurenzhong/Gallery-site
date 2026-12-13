import { categoryType } from "./category";
import { albumType } from "./album";
import { homepageLayoutType } from "./homepageLayout";
import { pageLayoutType } from "./pageLayout";
import { pageContentType } from "./pageContent";
import { placeType } from "./place";
import { photoType } from "./photo";
import { photobalconyLayoutType } from "./photobalconyLayout";
import { siteSettingsType } from "./siteSettings";
import { storyType } from "./story";
import { siteCopyType } from "./siteCopy";
import { mapRouteType } from "./mapRoute";
import { galleryFeatureDocuments } from "./galleryFeatures";

export const schemaTypes = [
  albumType,
  categoryType,
  homepageLayoutType,
  pageLayoutType,
  pageContentType,
  ...galleryFeatureDocuments.map(({ type }) => type),
  placeType,
  photobalconyLayoutType,
  photoType,
  storyType,
  siteSettingsType,
  siteCopyType,
  mapRouteType,
];
