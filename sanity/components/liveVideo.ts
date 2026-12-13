import { FFmpeg } from "@ffmpeg/ffmpeg";
import workerURL from "@ffmpeg/ffmpeg/worker?worker&url";
import coreURL from "@ffmpeg/core?url";
import wasmURL from "@ffmpeg/core/wasm?url";

type Stream = {
  codec_type: string;
  codec_name: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  side_data_list?: { rotation?: number }[];
};
type Probe = {
  streams?: Stream[];
  format?: { duration?: string; tags?: Record<string, string> };
};

const invalidVideo = "无法读取视频，请在 iPhone「照片」里打开实况照片，点「…」后选择「存储为视频」。";

// The transcoder runs in a dedicated, single-threaded worker. Load it only for
// video selections. Never send the original QuickTime metadata (e.g. GPS) to the CDN.
async function withTranscoder<T>(signal: AbortSignal, task: (ffmpeg: FFmpeg) => Promise<T>) {
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal.addEventListener("abort", terminate, { once: true });
  const timeout = setTimeout(terminate, 150_000);
  try {
    await ffmpeg.load({ classWorkerURL: workerURL, coreURL, wasmURL });
    return await task(ffmpeg);
  } catch (reason) {
    if (!ffmpeg.loaded) throw new Error("视频处理工具未能加载或已超时，请检查网络后重试。");
    if (reason instanceof Error && !(reason instanceof SyntaxError)) throw reason;
    throw new Error(invalidVideo);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}

// The WASM MJPEG encoder can stall on detailed frames when generating optimal
// Huffman tables. Standard tables affect file size, not the decoded pixels.
const jpegOutput = [
  "-map", "0:v:0", "-map_metadata", "-1", "-frames:v", "1", "-q:v", "2",
  "-huffman", "default", "-threads", "1", "-f", "image2", "-update", "1", "cover.jpg",
];

async function readFrame(ffmpeg: FFmpeg, video: File, time: number, duration: number) {
  const data = await ffmpeg.readFile("cover.jpg");
  if (!(data instanceof Uint8Array) || !data.byteLength) throw new Error("未读取到画面，请选择另一帧。");
  const file = new File([data as Uint8Array<ArrayBuffer>], video.name.replace(/\.mp4$/i, ".jpg"), { type: "image/jpeg" });
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    return { file, time, duration, dimensions: { width: image.naturalWidth, height: image.naturalHeight } };
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

export type LiveCover = Awaited<ReturnType<typeof readFrame>>;

export async function removeLiveAudio(video: File, signal: AbortSignal) {
  // Strip the track from the uploaded bytes. A muted player alone would still
  // make the microphone recording available in the MP4.
  return withTranscoder(signal, async ffmpeg => {
    await ffmpeg.writeFile("sound.mp4", new Uint8Array(await video.arrayBuffer()));
    const status = await ffmpeg.exec([
      "-v", "error", "-xerror", "-i", "sound.mp4", "-map", "0:v:0", "-an",
      "-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "copy", "-movflags", "+faststart", "silent.mp4",
    ], 30_000);
    if (status !== 0) throw new Error("无法移除原声，请重试。");
    const data = await ffmpeg.readFile("silent.mp4");
    if (!(data instanceof Uint8Array) || !data.byteLength) throw new Error(invalidVideo);
    return new File([data as Uint8Array<ArrayBuffer>], video.name, { type: "video/mp4" });
  });
}

export function changeLiveCover(video: File, position: number, duration: number, signal: AbortSignal) {
  return withTranscoder(signal, async ffmpeg => {
    await ffmpeg.writeFile("live.mp4", new Uint8Array(await video.arrayBuffer()));
    const time = Math.max(0, Math.min(position, duration - 0.05));
    const status = await ffmpeg.exec(["-v", "error", "-ss", time.toFixed(3), "-i", "live.mp4", ...jpegOutput], 20_000);
    if (status !== 0) throw new Error("无法生成封面，请选择另一帧。");
    return readFrame(ffmpeg, video, time, duration);
  });
}

export async function prepareLiveVideo(source: File, signal: AbortSignal, progress: (text: string) => void) {
  if (!source.size) throw new Error(invalidVideo);
  if (source.size > 64 * 1024 * 1024) throw new Error("视频超过 64 MB，请先在「照片」中裁短。");
  progress("正在载入视频处理工具…");
  return withTranscoder(signal, async ffmpeg => {
    progress("正在读取视频…");
    await ffmpeg.writeFile("input.mov", new Uint8Array(await source.arrayBuffer()));
    // In core 0.12.10 ffprobe returns -1 even on success. Validate its JSON instead.
    await ffmpeg.ffprobe([
      "-v", "error", "-f", "mov", "-show_entries",
      "stream=codec_type,codec_name,pix_fmt,width,height:stream_side_data=rotation:format=duration:format_tags=com.apple.quicktime.creationdate,creation_time",
      "-of", "json", "-o", "info.json", "input.mov",
    ], 15_000);
    const info = JSON.parse(await ffmpeg.readFile("info.json", "utf8") as string) as Probe;
    const video = info.streams?.find(stream => stream.codec_type === "video");
    const audio = info.streams?.find(stream => stream.codec_type === "audio");
    const duration = Number(info.format?.duration);
    if (!video?.width || !video.height || !Number.isFinite(duration) || duration <= 0) throw new Error(invalidVideo);
    if (duration > 15) throw new Error("实况视频最长 15 秒，请在「照片」中裁短后再选择。");
    if (video.width * video.height > 4096 * 2160) throw new Error("视频分辨率超过 4K，请先导出较小的版本。");

    const copy = video.codec_name === "h264" && video.pix_fmt === "yuv420p" &&
      Math.max(video.width, video.height) <= 1920 && !video.side_data_list?.some(item => item.rotation);
    progress(copy ? "正在封装 MP4…" : "正在转换为 MP4…");
    const report = ({ progress: fraction }: { progress: number }) => {
      if (!copy && fraction > 0 && fraction < 1) progress(`正在转换为 MP4 · ${Math.floor(fraction * 100)}%`);
    };
    ffmpeg.on("progress", report);
    const status = await ffmpeg.exec([
      "-v", "error", "-xerror", "-f", "mov", "-i", "input.mov",
      "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
      ...(copy ? ["-c:v", "copy"] : [
        "-vf", "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-pix_fmt", "yuv420p", "-threads", "1",
      ]),
      ...(audio?.codec_name === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k", "-ac", "2"]),
      "-movflags", "+faststart", "live.mp4",
      // Read the cover from the original before the MP4 is resized.
      "-ss", (duration / 2).toFixed(3), ...jpegOutput,
    ], 120_000);
    if (status !== 0) throw new Error("视频转换失败，请重新导出 MOV 或 MP4 后重试。");
    ffmpeg.off("progress", report);
    await ffmpeg.deleteFile("input.mov");
    const data = await ffmpeg.readFile("live.mp4");
    if (!(data instanceof Uint8Array) || !data.byteLength) throw new Error(invalidVideo);
    const name = source.name.replace(/\.[^.]+$/, "") + ".mp4";
    const tags = info.format?.tags;
    const captured = tags?.["com.apple.quicktime.creationdate"] ?? tags?.creation_time;
    const date = captured?.match(/^\d{4}-\d{2}-\d{2}(?=T| )/)?.[0];
    const clip = new File([data as Uint8Array<ArrayBuffer>], name, { type: "video/mp4" });
    progress("正在提取封面…");
    const cover = await readFrame(ffmpeg, clip, duration / 2, duration);
    return { video: clip, date, cover, hasAudio: Boolean(audio) };
  });
}
