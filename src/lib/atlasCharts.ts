import eastAsia from "../assets/atlas/east-asia.svg?no-inline";
import zhejiangCoast from "../assets/atlas/zhejiang-coast.svg";

// Natural Earth 1:10m, public domain. The clipping rectangles are the exact
// bounds of the north-up Web Mercator images.
type Chart = { image: string; bounds: [[number, number], [number, number]]; minZoom: number; maxZoom: number };

export const regionalChart: Chart = { image: eastAsia, bounds: [[3, 88], [48, 146]], minZoom: 3, maxZoom: 7 };
export const coastalChart: Chart = { image: zhejiangCoast, bounds: [[26.65, 119.5], [29.85, 123.75]], minZoom: 7.5, maxZoom: 10 };

// Public geographic orientation only. The published photo/route extent takes
// over as soon as the catalogue is available.
export const atlasStart: { center: [number, number]; zoom: number } = { center: [25.4, 117.7], zoom: 5 };
