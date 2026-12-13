export const exploreRooms = [
  { id: "light-clock", title: "Light Clock", name: "光影时钟", description: "拖动时间刻度，或用一分钟看完从清晨到夜晚的 20 帧。" },
  { id: "yearbook", title: "Yearbook", name: "摄影年鉴", description: "翻开摄影书，看每个月的画面和这一年的颜色。" },
] as const;

export type ExploreRoom = (typeof exploreRooms)[number]["id"];

export function explorePage(path: string) {
  return exploreRooms.find(room => path === "/" + room.id);
}
