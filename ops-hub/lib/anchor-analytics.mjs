import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";
import ExcelJS from "exceljs";
import { textValue, parseNumber, cleanNumber } from "./sales-color.mjs";

function parseDurationSec(rawText, fallbackSec) {
  const sec = parseNumber(fallbackSec);
  if (sec > 0) return Math.round(sec);
  const s = textValue(rawText);
  if (!s) return 0;
  let total = 0;
  const h = s.match(/(\d+(?:\.\d+)?)\s*(?:小时|h|H)/);
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分|m|M)/);
  const sc = s.match(/(\d+(?:\.\d+)?)\s*(?:秒|s|S)/);
  if (h) total += Number(h[1]) * 3600;
  if (m) total += Number(m[1]) * 60;
  if (sc) total += Number(sc[1]);
  return total > 0 ? Math.round(total) : Math.round(parseNumber(s));
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h && m) return `${h}小时${m}分`;
  if (h) return `${h}小时`;
  return `${m}分`;
}

function detectPeriodFromFilename(filename) {
  const s = String(filename || "");
  const m = s.match(/(\d{4}[-.]?\d{2}[-.]?\d{2})[_~至-]+(\d{4}[-.]?\d{2}[-.]?\d{2})/);
  if (m) return `${m[1].replace(/\./g, "-")}~${m[2].replace(/\./g, "-")}`;
  const m2 = s.match(/(\d{2}\.\d{2})[-~](\d{2}\.\d{2})/);
  if (m2) return `${m2[1]}~${m2[2]}`;
  return new Date().toISOString().slice(0, 10);
}

export function parseAnchorWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const records = [];
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
    let headerIdx = -1;
    let headers = [];
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const vals = (rows[i] || []).map(textValue);
      if ((vals.includes("姓名") || vals.includes("主播") || vals.includes("主播名称")) && (vals.includes("销售额") || vals.includes("成交金额") || vals.includes("时均销售额"))) {
        headerIdx = i;
        headers = vals;
        break;
      }
    }
    if (headerIdx < 0) continue;
    const findCol = (...names) => {
      for (const n of names) {
        const idx = headers.indexOf(n);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const cName = findCol("姓名", "主播", "主播名称");
    const cDur = findCol("累计时长", "直播时长", "在播时长");
    const cDurSec = findCol("累计时长（秒）", "累计时长(秒)");
    const cGmv = findCol("销售额", "成交金额", "直播间销售额");
    const cHourly = findCol("时均销售额", "时均GMV", "小时销售额");
    const cRefund = findCol("退款金额占比", "退款率");
    const cStay = findCol("平均停留时长（秒）", "平均停留时长(秒)", "人均停留时长");
    const cGpm = findCol("GPM", "千次观看成交金额");
    const cRoi = findCol("整体ROI", "综合ROI", "ROI");
    const cSpend = findCol("千川消耗", "投放消耗", "消耗");

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const name = textValue(r[cName]);
      if (!name || name === "汇总" || name === "总计") continue;
      const durationSec = parseDurationSec(cDur >= 0 ? r[cDur] : "", cDurSec >= 0 ? r[cDurSec] : "");
      const gmv = cleanNumber(parseNumber(cGmv >= 0 ? r[cGmv] : 0));
      const spend = cleanNumber(parseNumber(cSpend >= 0 ? r[cSpend] : 0));
      let hourlyGmv = cleanNumber(parseNumber(cHourly >= 0 ? r[cHourly] : 0));
      if (!hourlyGmv && durationSec > 0) hourlyGmv = cleanNumber(gmv / (durationSec / 3600));
      let roi = cleanNumber(parseNumber(cRoi >= 0 ? r[cRoi] : 0));
      if (!roi && spend > 0) roi = cleanNumber(gmv / spend);
      let refundRate = parseNumber(cRefund >= 0 ? r[cRefund] : 0);
      if (refundRate > 1.5) refundRate = refundRate / 100;
      const staySec = cleanNumber(parseNumber(cStay >= 0 ? r[cStay] : 0));
      const gpm = cleanNumber(parseNumber(cGpm >= 0 ? r[cGpm] : 0));

      records.push({
        name,
        durationSec,
        gmv,
        hourlyGmv,
        refundRate: Number(refundRate.toFixed(4)),
        staySec,
        gpm,
        roi,
        spend,
      });
    }
  }
  if (!records.length) {
    throw new Error("未在表格中识别到有效主播数据（需包含：姓名/主播、销售额/时均销售额 等列）。");
  }
  return records;
}

export class AnchorAnalyticsStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dataFile = path.join(dataDir, "anchor_history.json");
    fs.mkdirSync(dataDir, { recursive: true });
    this.store = this.load();
  }

  load() {
    if (!fs.existsSync(this.dataFile)) return { accounts: {} };
    try {
      const data = JSON.parse(fs.readFileSync(this.dataFile, "utf8"));
      return data && typeof data === "object" ? { accounts: data.accounts || {} } : { accounts: {} };
    } catch {
      return { accounts: {} };
    }
  }

  save() {
    fs.writeFileSync(this.dataFile, JSON.stringify(this.store, null, 2), "utf8");
  }

  getState() {
    const accounts = Object.entries(this.store.accounts).map(([name, acc]) => ({
      name,
      batches: (acc.batches || []).map((b) => ({
        id: b.id,
        filename: b.filename,
        period: b.period,
        importedAt: b.importedAt,
        count: (b.records || []).length,
      })),
      periods: [...new Set((acc.batches || []).map((b) => b.period))].sort().reverse(),
    }));
    return { accounts };
  }

  importFiles(files, { account = "默认账号", period = "" } = {}) {
    const accName = textValue(account) || "默认账号";
    if (!this.store.accounts[accName]) this.store.accounts[accName] = { batches: [] };
    const acc = this.store.accounts[accName];
    let importedCount = 0;
    let skippedDupCount = 0;
    let errorCount = 0;
    const results = [];

    for (const f of files) {
      try {
        const hash = crypto.createHash("sha256").update(f.buffer).digest("hex");
        if (acc.batches.some((b) => b.hash === hash)) {
          skippedDupCount++;
          results.push({ filename: f.filename, status: "duplicate", message: "已导入过相同文件，自动跳过" });
          continue;
        }
        const records = parseAnchorWorkbook(f.buffer);
        const batchPeriod = textValue(period) || detectPeriodFromFilename(f.filename);
        acc.batches.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          filename: f.filename,
          period: batchPeriod,
          hash,
          importedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
          records,
        });
        importedCount++;
        results.push({ filename: f.filename, status: "imported", count: records.length, period: batchPeriod });
      } catch (err) {
        errorCount++;
        results.push({ filename: f.filename, status: "error", message: err.message });
      }
    }
    this.save();
    return { importedCount, skippedDupCount, errorCount, results };
  }

  deleteBatch(account, batchId) {
    const acc = this.store.accounts[account];
    if (!acc) return false;
    acc.batches = acc.batches.filter((b) => b.id !== batchId);
    if (!acc.batches.length) delete this.store.accounts[account];
    this.save();
    return true;
  }

  deleteAccount(account) {
    if (!this.store.accounts[account]) return false;
    delete this.store.accounts[account];
    this.save();
    return true;
  }

  buildSummary({ account = "", period = "__latest__" } = {}) {
    const accNames = Object.keys(this.store.accounts);
    const activeAcc = account && this.store.accounts[account] ? account : accNames[0] || "";
    if (!activeAcc) {
      return { account: "", period: "", rows: [], totals: null, rankText: "" };
    }
    const acc = this.store.accounts[activeAcc];
    const periods = [...new Set(acc.batches.map((b) => b.period))].sort().reverse();
    const targetPeriod = period === "__latest__" ? periods[0] || "" : period;
    const batches =
      targetPeriod === "__all__"
        ? acc.batches
        : acc.batches.filter((b) => b.period === targetPeriod);

    const map = new Map();
    for (const b of batches) {
      for (const r of b.records || []) {
        const cur = map.get(r.name) || {
          name: r.name,
          durationSec: 0,
          gmv: 0,
          spend: 0,
          refundWeighted: 0,
          stayWeighted: 0,
          gpmWeighted: 0,
        };
        cur.durationSec += r.durationSec || 0;
        cur.gmv += r.gmv || 0;
        cur.spend += r.spend || 0;
        cur.refundWeighted += (r.refundRate || 0) * (r.gmv || 0);
        cur.stayWeighted += (r.staySec || 0) * Math.max(1, r.durationSec || 0);
        cur.gpmWeighted += (r.gpm || 0) * Math.max(1, r.durationSec || 0);
        map.set(r.name, cur);
      }
    }

    const baseRows = [...map.values()].map((x) => {
      const hours = x.durationSec / 3600;
      return {
        name: x.name,
        durationSec: x.durationSec,
        durationText: formatDuration(x.durationSec),
        gmv: cleanNumber(x.gmv),
        hourlyGmv: hours > 0 ? cleanNumber(x.gmv / hours) : 0,
        refundRate: x.gmv > 0 ? Number((x.refundWeighted / x.gmv).toFixed(4)) : 0,
        staySec: x.durationSec > 0 ? Math.round(x.stayWeighted / x.durationSec) : 0,
        gpm: x.durationSec > 0 ? cleanNumber(x.gpmWeighted / x.durationSec) : 0,
        roi: x.spend > 0 ? cleanNumber(x.gmv / x.spend) : 0,
        spend: cleanNumber(x.spend),
      };
    });

    // 综合打分：时均权重 0.6 (60分) + 整体ROI权重 0.4 (40分)，各自以最高值为满分基数折算
    const maxHourly = Math.max(0, ...baseRows.map((r) => r.hourlyGmv));
    const maxRoi = Math.max(0, ...baseRows.map((r) => r.roi));
    const rows = baseRows
      .map((r) => {
        const hourlyScore = maxHourly > 0 ? (r.hourlyGmv / maxHourly) * 60 : 0;
        const roiScore = maxRoi > 0 ? (r.roi / maxRoi) * 40 : 0;
        return { ...r, compositeScore: Number((hourlyScore + roiScore).toFixed(1)) };
      })
      .sort((a, b) => b.compositeScore - a.compositeScore || b.hourlyGmv - a.hourlyGmv);

    const totSec = rows.reduce((s, r) => s + r.durationSec, 0);
    const totGmv = cleanNumber(rows.reduce((s, r) => s + r.gmv, 0));
    const totSpend = cleanNumber(rows.reduce((s, r) => s + r.spend, 0));
    const totRefund = totGmv > 0 ? rows.reduce((s, r) => s + r.refundRate * r.gmv, 0) / totGmv : 0;
    const totStay = totSec > 0 ? Math.round(rows.reduce((s, r) => s + r.staySec * r.durationSec, 0) / totSec) : 0;
    const totGpm = totSec > 0 ? cleanNumber(rows.reduce((s, r) => s + r.gpm * r.durationSec, 0) / totSec) : 0;

    const totals = {
      durationSec: totSec,
      durationText: formatDuration(totSec),
      gmv: totGmv,
      hourlyGmv: totSec > 0 ? cleanNumber(totGmv / (totSec / 3600)) : 0,
      refundRate: Number(totRefund.toFixed(4)),
      staySec: totStay,
      gpm: totGpm,
      roi: totSpend > 0 ? cleanNumber(totGmv / totSpend) : 0,
      spend: totSpend,
    };

    const cnRanks = ["第一", "第二", "第三", "第四", "第五", "第六", "第七", "第八", "第九", "第十"];
    const rankText =
      "【主播周度排名】\n" +
      rows
        .map(
          (r, i) =>
            `${r.name}时均${Math.round(r.hourlyGmv)}元，ROI ${r.roi}，综合打分${r.compositeScore}分，排名${cnRanks[i] || `第${i + 1}`}`
        )
        .join("\n");

    return {
      account: activeAcc,
      period: targetPeriod === "__all__" ? "全部周期累计" : targetPeriod,
      rows,
      totals,
      rankText,
    };
  }
}

export async function generateAnchorLeadershipExcel(summary) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "电商运营工作台 · Ops Hub";
  const ws = wb.addWorksheet("主播时均排名汇总", { views: [{ state: "frozen", ySplit: 3 }] });

  const FONT_BASE = { name: "Microsoft YaHei", size: 11, color: { argb: "FF1E293B" } };
  const FONT_BOLD = { name: "Microsoft YaHei", size: 11, bold: true, color: { argb: "FF0F172A" } };
  const FONT_WHITE = { name: "Microsoft YaHei", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
  const ALIGN_CENTER = { horizontal: "center", vertical: "middle", wrapText: true };
  const BORDER = {
    top: { style: "thin", color: { argb: "FFD1D5DB" } },
    bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
    left: { style: "thin", color: { argb: "FFD1D5DB" } },
    right: { style: "thin", color: { argb: "FFD1D5DB" } },
  };
  const FILL_NAVY = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A5F" } };
  const FILL_SUB = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
  const FILL_TOTAL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
  const FILL_ZEBRA = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
  const FMT_WAN = "0!.0,\"万\";-0!.0,\"万\";0";
  const FMT_PCT = "0.0%";

  ws.mergeCells("A1:K1");
  ws.getCell("A1").value = `主播带货时均排名汇总 · ${summary.account}（${summary.period}）`;
  ws.getCell("A1").font = FONT_WHITE;
  ws.getCell("A1").fill = FILL_NAVY;
  ws.getCell("A1").alignment = ALIGN_CENTER;
  ws.getRow(1).height = 30;

  const headers = [
    "排名",
    "主播姓名",
    "累计时长",
    "累计时长(秒)",
    "销售额(万)",
    "销售额占比",
    "时均销售额",
    "退款金额占比",
    "平均停留(秒)",
    "GPM",
    "整体ROI",
    "千川消耗(万)",
  ];
  ws.unMergeCells("A1:K1");
  ws.mergeCells("A1:L1");
  const hdr = ws.addRow(headers);
  hdr.height = 26;
  hdr.eachCell((c) => {
    c.font = FONT_BOLD;
    c.fill = FILL_SUB;
    c.alignment = ALIGN_CENTER;
    c.border = BORDER;
  });

  const startRow = 3;
  const endRow = startRow + summary.rows.length - 1;
  const totalRowIdx = endRow + 1;

  summary.rows.forEach((r, idx) => {
    const rowIdx = startRow + idx;
    const row = ws.addRow([
      idx + 1,
      r.name,
      r.durationText,
      r.durationSec,
      r.gmv,
      { formula: `IF($E$${totalRowIdx}=0,0,E${rowIdx}/$E$${totalRowIdx})`, result: summary.totals.gmv > 0 ? r.gmv / summary.totals.gmv : 0 },
      r.hourlyGmv,
      r.refundRate,
      r.staySec,
      r.gpm,
      r.roi,
      r.spend,
    ]);
    row.height = 24;
    row.eachCell((c, colNum) => {
      c.font = FONT_BASE;
      c.alignment = ALIGN_CENTER;
      c.border = BORDER;
      if (idx % 2 === 1) c.fill = FILL_ZEBRA;
      if (colNum === 4 || colNum === 9) c.numFmt = "#,##0";
      if (colNum === 5 || colNum === 12) c.numFmt = FMT_WAN;
      if (colNum === 6 || colNum === 8) c.numFmt = FMT_PCT;
      if (colNum === 7 || colNum === 10) c.numFmt = "#,##0.0";
      if (colNum === 11) c.numFmt = "0.00";
    });
  });

  const tot = ws.addRow([
    "合项",
    `共 ${summary.rows.length} 人`,
    summary.totals.durationText,
    { formula: `SUM(D${startRow}:D${endRow})`, result: summary.totals.durationSec },
    { formula: `SUM(E${startRow}:E${endRow})`, result: summary.totals.gmv },
    1,
    summary.totals.hourlyGmv,
    summary.totals.refundRate,
    summary.totals.staySec,
    summary.totals.gpm,
    { formula: `IF(L${totalRowIdx}=0,0,E${totalRowIdx}/L${totalRowIdx})`, result: summary.totals.roi },
    { formula: `SUM(L${startRow}:L${endRow})`, result: summary.totals.spend },
  ]);
  tot.height = 26;
  tot.eachCell((c, colNum) => {
    c.font = FONT_BOLD;
    c.fill = FILL_TOTAL;
    c.alignment = ALIGN_CENTER;
    c.border = BORDER;
    if (colNum === 4 || colNum === 9) c.numFmt = "#,##0";
    if (colNum === 5 || colNum === 12) c.numFmt = FMT_WAN;
    if (colNum === 6 || colNum === 8) c.numFmt = FMT_PCT;
    if (colNum === 7 || colNum === 10) c.numFmt = "#,##0.0";
    if (colNum === 11) c.numFmt = "0.00";
  });

  [8, 16, 14, 14, 14, 12, 14, 14, 14, 12, 12, 14].forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
