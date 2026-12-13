import { galleryAssetBase } from "../lib/imageUrl";

export type ExhibitionEdition = {
  id: string;
  title: string;
  name: string;
  introduction: string;
  cover: string;
  sound: "surf" | "wind";
  chapters: { title: string; frames: string[] }[];
};

// Ordered archive hash prefixes keep the sequence independent of upload order.
export const featuredExhibition: ExhibitionEdition = {
  id: "blue", title: "Before the Blue", name: "蓝调之前",
  introduction: "雾气里，码头从一片剪影慢慢亮起来。",
  cover: galleryAssetBase + "420ca1cfde422a50c8a8b60e07b0ea08d211cc24-6048x4032.jpg",
  sound: "surf",
  chapters: [
    { title: "雾中的轮廓", frames: ["ddba94", "0044ce", "8eb59a", "aadd79"] },
    { title: "最后一束日光", frames: ["4a9147", "71dd1d", "252866", "420ca1"] },
    { title: "灯火初上", frames: ["c5318c", "192807", "35b9c2", "ded5df"] },
  ],
};

export const exhibitions: ExhibitionEdition[] = [
  featuredExhibition,
  {
    id: "harbour", title: "Harbour Diaries", name: "港湾日记",
    introduction: "从石屋巷口走到码头，跟着渔港的灯火回家。",
    cover: galleryAssetBase + "6ac852e89fb5e124445983ffbfd208812a8567dc-6048x4032.jpg",
    sound: "surf",
    chapters: [
      { title: "从石巷出发", frames: ["b67816", "4b39de", "e032c6"] },
      { title: "海上人家", frames: ["49b206", "bfacb5", "6ac852", "d679fa"] },
      { title: "渔港的夜", frames: ["3aa14a", "b01dcf", "77cc09", "e5e68c"] },
    ],
  },
  {
    id: "coast", title: "Between Mountains and Sea", name: "山海之间",
    introduction: "翻过一段岩脊，远处的海就在脚边。",
    cover: galleryAssetBase + "2b434bebb1216c28caedca853943a71cefc17df5-6048x4032.jpg",
    sound: "wind",
    chapters: [
      { title: "穿过山脊", frames: ["18dee8", "2b434b", "824e08"] },
      { title: "石阶与礁岩", frames: ["96ef56", "6c2c08", "bfff86", "4c50d3"] },
      { title: "海岸线", frames: ["beec86", "cf66da", "c9cd1c", "4458f7"] },
    ],
  },
  {
    id: "quiet", title: "The Quiet Hours", name: "寂静时刻",
    introduction: "从冬日山巅到林间小径，留意光停下的地方。",
    cover: galleryAssetBase + "bd676052d2e833b9279dbc945cec805ff3981899-6048x4032.jpg",
    sound: "wind",
    chapters: [
      { title: "雪落无声", frames: ["bd6760", "fbd5e8", "7913a7"] },
      { title: "林间", frames: ["b64bc4", "2bd042", "bd30b7", "0c2e7c", "0fe138"] },
      { title: "夜幕", frames: ["83f429", "6427b3"] },
    ],
  },
  {
    id: "city", title: "Above the City", name: "城市之上",
    introduction: "沿着楼宇的轮廓，在玻璃和湖面之间寻找天空。",
    cover: galleryAssetBase + "3c1985b7a6cfa353e62b95ff0df4cc6f5af5e385-6048x4032.jpg",
    sound: "wind",
    chapters: [
      { title: "仰望城市", frames: ["c94d35", "46cb4b", "ac68ca", "280d75"] },
      { title: "水岸倒影", frames: ["2a6c75", "73a1c5", "01b624"] },
      { title: "天色渐暗", frames: ["0a858c", "3d045d", "3c1985"] },
    ],
  },
];

export const exhibitionHref = (edition: ExhibitionEdition) => `/exhibition?set=${edition.id}`;
