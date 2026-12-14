import { galleryAssetBase } from "../lib/imageUrl.ts";

export type ExhibitionEdition = {
  id: string;
  title: string;
  name: string;
  introduction: string;
  caption?: string;
  cover: string;
  sound: "surf" | "wind";
  chapters: { title: string; frames: string[] }[];
};

// Ordered archive hash prefixes keep the sequence independent of upload order.
export const featuredExhibition: ExhibitionEdition = {
  id: "blue", title: "Before the Blue", name: "蓝调之前",
  caption: "薄雾散去，码头亮起灯火。",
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

// The menu opens the first visible show. A named link must never silently
// present another exhibition when the original is no longer available.
export function selectExhibition(editions: ExhibitionEdition[], id: string | null) {
  return id ? editions.find(item => item.id === id) : editions[0];
}

export const exhibitionHref = (edition: ExhibitionEdition) => `/exhibition?set=${edition.id}`;

export const defaultReel = [
  "18dee88aa7f0ebe7da8806b62ac2eff015eb91e8",
  "4c50d35e89c625df71a707c27a8acb58dca2ec18",
  "809edd62e7ce006190862ece49e3f3b12f12c190",
  "6cf17fe4183fc272e69bddcc8098aab7060f0947",
  "b64bc4d8b8abdf2ae550cce103a884ac9447e3e3",
  "c78657e7907e65775ee2b8d6e78fafb1fd0e2792",
  "e032c6ae430900256dcd52e441406cfef3b7352c",
  "750d987b2eee9ec914d17b57a3e974dff16590b2",
  "2a6c75f6dd5b9660521f00705ca1e79118efd36d",
  "aadd79a6ae2dc40a13b2009865e7c08f31048337",
  "5b62d1480b3154d0f9a14120733c84c106a2faea",
  "420ca1cfde422a50c8a8b60e07b0ea08d211cc24",
  "c5318ce4a84cce393788ad105c85cb91d9b4f738",
  "35b9c27e728428bf4e129a641e83a91ecd4320fb",
  "ded5dfa1064904bbb83d5b1b1724e896655495a6",
  "ee38fa1b59bce4b470b1c61ddec0bf90bcc4c2f8",
  "88569618f06b96b5f398fe609ddda7a9a2a009de",
  "2ee564988a376fe32782d6d6b2055fd0a04e4954",
  "e5e68cf50db7ec4caba33276577500faef67c309",
  "c37dc7e517d9eac15019242c4aea533330ed7b4a",
];
