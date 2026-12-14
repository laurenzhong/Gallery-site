import { hashes, objects, photoHash, text, type Fields } from "./galleryFeatureFields.ts";
import { fieldAreas, type FieldArea } from "../components/fieldReader/fieldLinks.ts";

export const illustrations = [
  "c78657e7907e65775ee2b8d6e78fafb1fd0e2792",
  "83f429d30a4a9fc5f6c892c5678958ec41ef1e45",
  "750d987b2eee9ec914d17b57a3e974dff16590b2",
  "809edd62e7ce006190862ece49e3f3b12f12c190",
  "ccc07c17c644e865e6b8180b93ea62db66bd3b38",
  "961070a32e455e9dea2f91960adaa5edbf0e781c",
];

type Region = Exclude<FieldArea, "maclehose">;
export type AtlasSettings = {
  title: string; photosLabel: string; routesLabel: string; intro: string;
  showStats: boolean; showTrailCard: boolean; trailAvailable: boolean;
  trailTitle: string; trailIntro: string; trailCover?: string;
  areas: { id: Region; label: string }[];
  stations: {
    id: string; title: string; localTitle: string; photo?: string; note: string;
    time?: string; routeNote?: string; extraPhotos?: string[];
  }[];
};

export const atlasDefaults: AtlasSettings = {
  title: "Field atlas", photosLabel: "Photo map", routesLabel: "Routes",
  intro: "点选地图上的照片，或选择地区浏览一组作品。",
  showStats: true, showTrailCard: true, trailAvailable: true,
  trailTitle: fieldAreas.maclehose, trailIntro: "浪茄湾至北潭凹",
  areas: Object.entries(fieldAreas).flatMap(([id, label]) => id === "maclehose" ? [] : [{ id: id as Region, label }]),
  stations: [
    { id: "long-ke-wan", title: "Long Ke Wan", localTitle: "浪茄湾", photo: illustrations[0],
      note: "从浪茄湾离开海岸，沿小径往北，向西湾出发。" },
    { id: "sai-wan", title: "Sai Wan", localTitle: "西湾", photo: illustrations[1],
      note: "小径绕过海岬，降至西湾。穿过海滩，再沿山坡往上走。" },
    { id: "ham-tin-wan", title: "Ham Tin Wan", localTitle: "咸田湾", photo: illustrations[2],
      note: "在咸田湾，沿着长长的沙滩横穿海湾。" },
    { id: "tai-long-village", title: "Tai Long Village", localTitle: "大浪村", photo: illustrations[3],
      note: "从大浪村穿过，转向内陆。山路从这里通往赤径。" },
    { id: "chek-keng", title: "Chek Keng", localTitle: "赤径", photo: illustrations[4],
      note: "在赤径，山路贴着海湾延伸，随后是通往北潭凹的最后一段上坡。" },
    { id: "pak-tam-au", title: "Pak Tam Au", localTitle: "北潭凹", photo: illustrations[5],
      note: "小径与公路在北潭凹相遇，麦理浩径第二段在此结束。" },
  ],
};

export function atlasSettings(doc: Fields): AtlasSettings {
  const defaults = atlasDefaults;
  const areas: AtlasSettings["areas"] = [];
  // Labels and order are editorial. The region IDs and coordinate rules are stable.
  const remaining = new Set(defaults.areas);
  for (const area of objects(doc.areas)) {
    const known = defaults.areas.find(row => row.id === area.id);
    if (known && remaining.delete(known)) areas.push({ ...known, label: text(area.label, known.label) });
  }
  const stops = objects((doc.trail as Fields | undefined)?.stops);
  const entries = objects(doc.stations);
  return {
    title: text(doc.title, defaults.title), photosLabel: text(doc.photosLabel, defaults.photosLabel),
    routesLabel: text(doc.routesLabel, defaults.routesLabel), intro: text(doc.intro, defaults.intro),
    showStats: doc.showStats !== false, showTrailCard: doc.showTrailCard !== false,
    trailTitle: text(doc.trailTitle, defaults.trailTitle), trailIntro: text(doc.trailIntro, defaults.trailIntro),
    trailCover: photoHash(doc.trailCover), trailAvailable: doc.trail !== null,
    areas: [...areas, ...remaining],
    stations: defaults.stations.map(station => {
      const item = entries.find(row => row.id === station.id);
      const stop = stops.find(row => row.id === station.id);
      return {
        id: station.id, title: text(stop?.title, station.title), localTitle: text(stop?.localTitle, station.localTitle),
        note: text(item?.note, station.note), photo: item ? photoHash(item.photo) : station.photo,
        ...(stop && {
          time: text(stop.time) || undefined, routeNote: text(stop.note) || undefined,
          extraPhotos: hashes(stop.extraPhotos),
        }),
      };
    }),
  };
}
