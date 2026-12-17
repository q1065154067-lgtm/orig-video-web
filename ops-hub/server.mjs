#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SalesColorStore } from "./lib/sales-color.mjs";
import { generateLeadershipExcel } from "./lib/excel-export.mjs";
import { InventoryHubStore, generateInventoryWeeklyExcel } from "./lib/inventory-hub.mjs";
import { AnchorAnalyticsStore, generateAnchorLeadershipExcel } from "./lib/anchor-analytics.mjs";
import { checkFfmpeg, batchAddVideoLogo } from "./lib/video-logo.mjs";
import { analyzeMaterials, generateMaterialLeadershipExcel } from "./lib/material-analytics.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.OPS_HUB_DATA_DIR || "/tmp/ops-hub-data";
fs.mkdirSync(DATA_DIR, { recursive: true });
const PORT = Number(process.env.PORT || 3820);
const HOST = "127.0.0.1";

const store = new SalesColorStore(DATA_DIR);
const invStore = new InventoryHubStore(DATA_DIR);
const anchorStore = new AnchorAnalyticsStore(DATA_DIR);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req, maxBytes = 100 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error("上传体积超过 100MB 限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, name: "ecom-ops-hub", version: "1.0.0" });
    }

    if (pathname === "/api/sales-color/state" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, data: store.getState() });
    }

    if (pathname === "/api/sales-color/summary" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const summary = store.buildSummary(body);
      return sendJson(res, 200, { ok: true, data: summary });
    }

    if (pathname === "/api/sales-color/import" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const files = (body.files || []).map((f) => ({
        filename: f.filename,
        buffer: Buffer.from(f.contentBase64, "base64"),
      }));
      if (!files.length) return sendJson(res, 400, { ok: false, error: "未收到任何文件" });
      const result = store.importFiles(files, {
        group: body.group || "",
        code: body.code || "",
        shop: body.shop || "",
      });
      return sendJson(res, 200, { ok: true, data: result, state: store.getState() });
    }

    if (pathname === "/api/sales-color/product" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      store.upsertProduct(body);
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    if (pathname === "/api/sales-color/product" && req.method === "DELETE") {
      const code = url.searchParams.get("code") || "";
      store.deleteProduct(code);
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    if (pathname === "/api/sales-color/archive" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      store.setArchived(body.code || "", Boolean(body.archived));
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    if (pathname === "/api/sales-color/batch" && req.method === "DELETE") {
      const code = url.searchParams.get("code") || "";
      const batchId = url.searchParams.get("batchId") || "";
      store.deleteBatch(code, batchId);
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    if (pathname === "/api/sales-color/all" && req.method === "DELETE") {
      store.clearAll();
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    // ===== 模块 2 & 3：库存交付周报 + 商品速查 =====
    if (pathname === "/api/inventory/meta" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, data: invStore.getMeta() });
    }

    if (pathname === "/api/inventory/upload" && req.method === "POST") {
      const raw = await readBody(req, 150 * 1024 * 1024);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      if (!body.contentBase64) return sendJson(res, 400, { ok: false, error: "未收到库存表文件" });
      const buf = Buffer.from(body.contentBase64, "base64");
      const meta = invStore.parseInventoryWorkbook(buf, body.filename || "抖音可发库存.xlsx");
      return sendJson(res, 200, { ok: true, data: meta });
    }

    if (pathname === "/api/inventory/groups" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const groups = invStore.saveGroups(body.groups || []);
      return sendJson(res, 200, { ok: true, data: groups });
    }

    if (pathname === "/api/inventory/lookup" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const data = invStore.lookupProjects(body.queries || []);
      return sendJson(res, 200, { ok: true, data });
    }

    if (pathname === "/api/inventory/weekly-report" && req.method === "POST") {
      const raw = await readBody(req, 100 * 1024 * 1024);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const salesFiles = (body.salesFiles || []).map((f) => ({
        filename: f.filename,
        buffer: Buffer.from(f.contentBase64, "base64"),
      }));
      const report = invStore.buildWeeklyReport({
        projectQuery: body.projectQuery || "",
        groupMode: body.groupMode || "auto",
        unitPrice: Number(body.unitPrice || 0),
        salesDays: Number(body.salesDays || 7),
        salesFiles,
      });
      return sendJson(res, 200, { ok: true, data: report });
    }

    if (pathname === "/api/inventory/weekly-export" && req.method === "POST") {
      const raw = await readBody(req, 100 * 1024 * 1024);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const report = body.report;
      if (!report || !Array.isArray(report.rows) || !report.rows.length) {
        return sendJson(res, 400, { ok: false, error: "请先生成库存交付周报后再导出" });
      }
      const buffer = await generateInventoryWeeklyExcel(report);
      const safeName = (report.meta?.projectId || "库存交付周报").replace(/[\\/:*?"<>|\s]+/g, "_");
      const filename = `库存交付周报_${safeName}_${report.meta?.generatedAt || "export"}.xlsx`;
      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": buffer.length,
      });
      return res.end(buffer);
    }

    // ===== 模块 4：主播数据分析 =====
    if (pathname === "/api/anchor/state" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, data: anchorStore.getState() });
    }

    if (pathname === "/api/anchor/import" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const files = (body.files || []).map((f) => ({
        filename: f.filename,
        buffer: Buffer.from(f.contentBase64, "base64"),
      }));
      const result = anchorStore.importFiles(files, {
        account: body.account || "默认账号",
        period: body.period || "",
      });
      return sendJson(res, 200, { ok: true, data: result, state: anchorStore.getState() });
    }

    if (pathname === "/api/anchor/summary" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      return sendJson(res, 200, { ok: true, data: anchorStore.buildSummary(body) });
    }

    if (pathname === "/api/anchor/batch" && req.method === "DELETE") {
      anchorStore.deleteBatch(url.searchParams.get("account") || "", url.searchParams.get("batchId") || "");
      return sendJson(res, 200, { ok: true, state: anchorStore.getState() });
    }

    if (pathname === "/api/anchor/account" && req.method === "DELETE") {
      anchorStore.deleteAccount(url.searchParams.get("account") || "");
      return sendJson(res, 200, { ok: true, state: anchorStore.getState() });
    }

    if (pathname === "/api/anchor/export" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const summary = anchorStore.buildSummary(body);
      if (!summary.rows.length) return sendJson(res, 400, { ok: false, error: "当前暂无主播数据可导出" });
      const buffer = await generateAnchorLeadershipExcel(summary);
      const filename = `主播时均汇总_${summary.account}_${summary.period}.xlsx`.replace(/[\\/:*?"<>|\s]+/g, "_");
      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": buffer.length,
      });
      return res.end(buffer);
    }

    // ===== 模块 5：视频首秒加 Logo =====
    if (pathname === "/api/video-logo/status" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, data: await checkFfmpeg() });
    }

    if (pathname === "/api/video-logo/run" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const result = await batchAddVideoLogo(body);
      return sendJson(res, 200, { ok: true, data: result });
    }

    // ===== 模块 6：乘方/千川素材双期对比分析 =====
    if (pathname === "/api/material/analyze" && req.method === "POST") {
      const raw = await readBody(req, 120 * 1024 * 1024);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const mapFiles = (arr) =>
        (arr || []).map((f) => ({ filename: f.filename, buffer: Buffer.from(f.contentBase64, "base64") }));
      const currentFiles = mapFiles(body.currentFiles);
      const compareFiles = mapFiles(body.compareFiles);
      if (!currentFiles.length) return sendJson(res, 400, { ok: false, error: "请至少上传「本期」素材数据表" });
      const data = analyzeMaterials({
        currentFiles,
        compareFiles,
        currentLabel: body.currentLabel || "本期",
        compareLabel: body.compareLabel || "对比期",
        currentNewSince: body.currentNewSince || "",
        compareNewSince: body.compareNewSince || "",
        th1: Number(body.th1 || 500),
        th2: Number(body.th2 || 1000),
        roiNote: body.roiNote || "本周暂未做系数调整",
      });
      return sendJson(res, 200, { ok: true, data });
    }

    if (pathname === "/api/material/export" && req.method === "POST") {
      const raw = await readBody(req, 100 * 1024 * 1024);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      if (!body.analysis?.current) return sendJson(res, 400, { ok: false, error: "请先完成素材分析再导出" });
      const buffer = await generateMaterialLeadershipExcel(body.analysis);
      const filename = `乘方素材双期分析_${body.analysis.current.label}_${body.analysis.generatedAt}.xlsx`.replace(
        /[\\/:*?"<>|\s]+/g,
        "_"
      );
      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": buffer.length,
      });
      return res.end(buffer);
    }

    if (pathname === "/api/sales-color/group" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      store.addGroup(body.name);
      return sendJson(res, 200, { ok: true, state: store.getState() });
    }

    if (pathname === "/api/sales-color/export" && req.method === "POST") {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString("utf8") || "{}");
      const summary = store.buildSummary(body);
      if (!summary.products.length) {
        return sendJson(res, 400, { ok: false, error: "当前筛选条件下暂无可导出的数据" });
      }
      const buffer = await generateLeadershipExcel(summary);
      const safePeriod = (summary.meta.periodLabel || "全量").replace(/[\\/:*?"<>|\s]+/g, "_");
      const filename = `销售色码占比_${safePeriod}_${summary.meta.generatedAt}.xlsx`;
      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": buffer.byteLength,
      });
      return res.end(Buffer.from(buffer));
    }

    // Static files
    const targetPath = pathname === "/" ? "/index.html" : pathname;
    const safeFull = path.normalize(path.join(PUBLIC_DIR, targetPath));
    if (!safeFull.startsWith(PUBLIC_DIR) || !fs.existsSync(safeFull) || fs.statSync(safeFull).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }
    const ext = path.extname(safeFull).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(safeFull).pipe(res);
  } catch (err) {
    console.error("[Server Error]", err);
    sendJson(res, 500, { ok: false, error: err.message || "服务器内部错误" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ops Hub running at http://${HOST}:${PORT}`);
});
