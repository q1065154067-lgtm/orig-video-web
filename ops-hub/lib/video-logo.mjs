import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = fs.existsSync("/opt/homebrew/bin/ffmpeg") ? "/opt/homebrew/bin/ffmpeg" : "ffmpeg";
const VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".m4v", ".avi"]);

function getOverlayCoords(position, margin) {
  const m = Math.max(0, Math.round(Number(margin) || 24));
  switch (position) {
    case "top-left":
      return `${m}:${m}`;
    case "top-right":
      return `W-w-${m}:${m}`;
    case "bottom-left":
      return `${m}:H-h-${m}`;
    case "bottom-right":
      return `W-w-${m}:H-h-${m}`;
    case "center":
      return `(W-w)/2:(H-h)/2`;
    default:
      return `${m}:${m}`;
  }
}

export async function checkFfmpeg() {
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ["-version"], { timeout: 5000 });
    return { available: true, bin: FFMPEG_BIN, version: (stdout.split("\n")[0] || "").trim() };
  } catch (err) {
    return { available: false, bin: FFMPEG_BIN, error: err.message };
  }
}

export async function batchAddVideoLogo({
  videoDir,
  logoPath,
  position = "top-left",
  scalePct = 18,
  marginPx = 24,
  durationSec = 1.0,
}) {
  const dir = String(videoDir || "").trim();
  const logo = String(logoPath || "").trim();
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`视频文件夹不存在：${dir || "未填写"}`);
  }
  if (!logo || !fs.existsSync(logo) || !fs.statSync(logo).isFile()) {
    throw new Error(`Logo 图片不存在：${logo || "未填写"}`);
  }

  const files = fs
    .readdirSync(dir)
    .filter((f) => !f.startsWith(".") && VIDEO_EXTS.has(path.extname(f).toLowerCase()))
    .sort();
  if (!files.length) {
    throw new Error("该文件夹下未找到可处理的视频文件（支持 .mp4 / .mov / .mkv / .m4v）。");
  }

  const outDir = path.join(dir, "已加Logo视频");
  fs.mkdirSync(outDir, { recursive: true });

  const dur = Math.max(0.2, Math.min(30, Number(durationSec) || 1.0));
  const scaleRatio = Math.max(0.05, Math.min(0.6, (Number(scalePct) || 18) / 100));
  const coords = getOverlayCoords(position, marginPx);
  const filterComplex = `[1:v][0:v]scale2ref=w=main_w*${scaleRatio.toFixed(3)}:h=-1[logo][base];[base][logo]overlay=${coords}:enable='between(t,0,${dur.toFixed(2)})'[outv]`;

  const results = [];
  let successCount = 0;
  let errorCount = 0;

  for (const f of files) {
    const inputPath = path.join(dir, f);
    const outPath = path.join(outDir, f);
    try {
      await execFileAsync(
        FFMPEG_BIN,
        [
          "-y",
          "-i",
          inputPath,
          "-i",
          logo,
          "-filter_complex",
          filterComplex,
          "-map",
          "[outv]",
          "-map",
          "0:a?",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "20",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          outPath,
        ],
        { timeout: 300000 }
      );
      successCount++;
      results.push({ filename: f, status: "ok", output: outPath });
    } catch (err) {
      errorCount++;
      results.push({ filename: f, status: "error", message: (err.stderr || err.message || "").slice(-200) });
    }
  }

  return { outDir, total: files.length, successCount, errorCount, results };
}
