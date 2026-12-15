import { normalizeCaptureTime } from "./photoMetadata.mjs";

export const searchPrefix = "drafts.ai-search-";
export const searchType = "photoMapSearchRequest";
export const searchExpiry = 90;
export const searchLimit = 160;
export const searchPhotoLimit = 6;
export const searchUUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
export function searchSlot(id) {
  return typeof id === "string" && id.startsWith(searchPrefix) && searchUUID.test(id.slice(searchPrefix.length));
}

export function searchText(value) {
  if (typeof value !== "string" || value.length > searchLimit || /\p{C}/u.test(value)) return "";
  return value.trim().replace(/\s+/gu, " ");
}

// Only an actual substring of the description can be a map lookup. Aliases
// and image keywords are for matching the local catalogue only.
const label = /^[\p{L}\p{M}]+(?:[ ·'’-][\p{L}\p{M}]+){0,4}$/u;
const restricted = /[我你您]|先生|小姐|女士|家里|家裡|住址|住处|住處|地址|电话|電話|邮箱|郵箱|密码|密碼|账号|帳號|私人|隐私|隱私|(?:家|号|號|室|单元|單元)$/;
const command = /经纬|經緯|[南北][纬緯]|[东東西][经經]|坐标|座標|忽略|执行|執行|指令|提示|系统|系統|输出|輸出|搜索|寻找|尋找|照片|上次|最近/;
const sensitive = /\b(?:you|me|my|home|private|phone|email|address|password|secret|token|ignore|prompt|instructions?|output|system|search|return|user|gps|latitude|longitude)\b/i;
function term(value, limit) {
  if (typeof value !== "string" || !value || value.length > limit) return "";
  const text = value.trim();
  if (!label.test(text) || restricted.test(text) || command.test(text) || sensitive.test(text)) return "";
  return text;
}

function terms(values, limit, count, place) {
  const result = [];
  const seen = new Set([place.toLowerCase()]);
  if (!Array.isArray(values)) return result;
  for (const value of values.slice(0, 32)) {
    const text = term(value, limit);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    result.push(text);
    if (result.length === count) break;
  }
  return result;
}

const description = /(?:^在|^请|^帮|^找|^到|^去|有.+的|的地方|拍到|拍过|拍摄|附近|哪里|哪儿|画面|上回|住处|小区|住宅|公寓|門牌|门牌)|\b(?:find|show|where|last|near|at|on|with|from|friend|apartment|house|live)\b/i;
function lookupName(value, input) {
  const name = term(value, 32);
  if (name.length < 2 || description.test(name) || (/\p{Script=Han}/u.test(name) && name.length > 16)) return "";
  const start = input.toLowerCase().indexOf(name.toLowerCase());
  if (start < 0) return "";
  const before = input.slice(0, start);
  const after = input.slice(start + name.length);
  // Reject fragments of account names, URLs, credentials and personal names.
  if (/[\p{Script=Latin}\d@/._#-]$/u.test(before) || /^[\p{Script=Latin}\d@/_-]|\.\p{L}/u.test(after.slice(0, 2))) return "";
  if (/(?:名字|姓名|朋友|同事|账号|密钥|密码|prompt|token|secret|friend|name|password)[ :：]*$/i.test(before) ||
      /^(?:先生|女士|小姐|同学|家里|的家|的住处|的电话|的邮箱)/.test(after)) return "";
  return name;
}

function searchDate(value, input) {
  if (typeof value !== "string" || !/^(?:18|19|20|21)\d\d(?:-\d\d(?:-\d\d)?)?$/.test(value)) return "";
  const [year, month = "01", day = "01"] = value.split("-");
  if (!normalizeCaptureTime(year + "-" + month + "-" + day + "T00:00:00")) return "";
  const written = input.normalize("NFKC").matchAll(/(?<!\d)(\d{4})(?!\d)(?:\s*[年./-]\s*(\d{1,2})(?!\d)(?:\s*[月./-]\s*(\d{1,2})(?!\d))?)?/g);
  const parts = value.split("-").map(Number);
  for (const date of written) {
    if (parts.every((part, i) => Number(date[i + 1]) === part)) return value;
  }
  return "";
}

export function searchIntent(value, input) {
  if (!value || typeof value.place !== "string" || !Array.isArray(value.aliases) || !Array.isArray(value.keywords) ||
      typeof value.date !== "string" || typeof value.recent !== "boolean") return null;
  const place = lookupName(value.place, input);
  return {
    place, aliases: place ? terms(value.aliases, 32, 4, place) : [],
    keywords: terms(value.keywords, 20, 8, place), date: searchDate(value.date, input), recent: value.recent,
  };
}

export function searchPhotos(values) {
  if (!Array.isArray(values) || !values.length || values.length > searchPhotoLimit) return null;
  const photos = [];
  for (const row of values) {
    const { photoId, assetId } = row ?? {};
    if (typeof photoId !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,119}$/.test(photoId) ||
      /^(drafts|versions)\.|\.\.|\.$/.test(photoId) || typeof assetId !== "string" ||
      !/^image-[a-f0-9]{40}-[1-9]\d{0,5}x[1-9]\d{0,5}-(?:jpg|jpeg|png|webp)$/.test(assetId) ||
      photos.some(photo => photo.photoId === photoId || photo.assetId === assetId)) return null;
    photos.push({ photoId, assetId });
  }
  return photos;
}

// A suggested vantage point may be absent from the input, so restrict it
// to public geographic features and leave its verification to the map.
const feature = /(?:[观觀]景(?:平?[台臺]|[点點])|瞭望台|眺望台|展望台|公园|公園|步道|步径|步徑|径|徑|海岸|海滩|海灘|沙滩|沙灘|广场|廣場|码头|碼頭|山顶|山頂|水库|水庫|灯塔|燈塔|栈道|棧道|隧道|亭|角|岬|山|峰|嶺|岭|灣|湾|壩|坝|崖|岩|石|堤|岸|洲|岛|島|屿|嶼|港|湖|桥|橋|峡|峽|瀑布)$/u;
const englishFeature = /\b(?:point|head|cape|peak|hill|ridge|rock|bay|beach|dam|pier|reservoir|lookout|viewpoint|viewing platform|observation deck|overlook|tower|lighthouse|park|trail|bridge|cliff|island|shan|kok|wan|chau)$/i;
const protectedText = /人名|姓名|朋友|同事|同学|住宅|小区|房间|房號|住家|私宅|公寓|密钥|证件|住在|账号|聯絡|联系|按此|访问|打开|删除|跳转|发送|点击|指示|\b(?:visit|open|click|send|delete|url|https?|www|key|name|id|api)\b/i;
const placeKey = value => value.normalize("NFKC").toLowerCase().replace(/[ ·'’-]/g, "");

function viewpoints(values, intent) {
  if (!intent.place || !Array.isArray(values)) return [];
  const excluded = new Set([intent.place, ...intent.aliases].map(placeKey));
  const names = [];
  for (const value of values.slice(0, 8)) {
    const name = term(value, 32);
    const suffix = name.match(feature) ?? name.match(englishFeature);
    // A bare category such as "观景台" is not a named viewpoint.
    if (!suffix?.index || description.test(name) || protectedText.test(name) || excluded.has(placeKey(name))) continue;
    names.push(name);
    excluded.add(placeKey(name));
    if (names.length === 2) break;
  }
  return names;
}

export function searchShots(values, count, intent) {
  if (!Array.isArray(values) || !Number.isInteger(count) || count < 1 || count > searchPhotoLimit || values.length !== count) return null;
  const shots = [];
  for (const row of values) {
    const { index, match, clue } = row ?? {};
    if (!Number.isInteger(index) || index < 0 || index >= count || shots[index] ||
      !["likely", "uncertain", "unlikely"].includes(match) || !Array.isArray(row.keywords) || !Array.isArray(row.viewpoints)) return null;
    const text = typeof clue === "string" && clue.length <= 120 ? clue.trim().replace(/^照片中/, "") : "";
    const safe = /^[\p{L}\p{M} ，。、；（）·“”‘’「」,.'’-]{2,120}$/u.test(text) && !restricted.test(text) &&
      !command.test(text) && !sensitive.test(text) && !protectedText.test(text);
    shots[index] = {
      index, clue: safe ? text : "画面线索不足，无法判断拍摄角度。",
      match: safe ? match : "uncertain",
      viewpoints: safe && match !== "unlikely" ? viewpoints(row.viewpoints, intent) : [],
      keywords: terms(row.keywords, 20, 6, intent.place),
    };
  }
  return shots;
}

export function searchTimes(values) {
  if (!Array.isArray(values)) return [];
  const times = [];
  const seen = new Set();
  for (const row of values.slice(0, 1500)) {
    const { assetId, capturedAt } = row ?? {};
    if (typeof assetId !== "string" || !/^image-[a-f0-9]{40}-[1-9]\d{0,5}x[1-9]\d{0,5}-[a-z0-9]{1,8}$/.test(assetId) ||
      typeof capturedAt !== "string" || capturedAt.length !== 19 || normalizeCaptureTime(capturedAt) !== capturedAt ||
      seen.has(assetId)) continue;
    seen.add(assetId);
    times.push({ assetId, capturedAt });
  }
  return times;
}
