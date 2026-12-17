import XLSX from "xlsx";
import ExcelJS from "exceljs";
import { textValue, parseNumber, cleanNumber } from "./sales-color.mjs";

function parseDateIso(value) {
  if (!value) return "";
  if (typeof value === "number" && value > 20000 && value < 80000) {
    // Excel serial date
    const d = new Date(Math.round((value - 25569) * 86400 * 1000));
    return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  }
  const s = textValue(value).replace(/[./]/g, "-");
  const m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return "";
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function detectCreatorTag(title) {
  const s = textValue(title).replace(/\.(mp4|mov|mkv)$/i, "");
  if (!s || /^\d{10,}$/.test(s)) return "未命名/纯ID";
  if (s.startsWith("AI_") || s.includes("AIGC")) return "AI/AIGC素材";
  if (s.startsWith("切片_")) return "直播切片";
  const parts = s.split(/[_\-—|｜]+/).map((x) => x.trim()).filter(Boolean);
  // 找看起来像人名/编导名的短词（2-6个汉字或不含纯数字日期）
  for (const p of parts) {
    if (/^[\u4e00-\u9fa5]{2,5}$/.test(p) && !["成片", "二剪", "原创", "细节", "切片", "口播", "混剪", "测款"].includes(p)) {
      return p;
    }
  }
  return parts[0]?.slice(0, 8) || "其他";
}

function findCol(headers, candidates) {
  for (const cand of candidates) {
    const exact = headers.findIndex((h) => h === cand);
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const fuzzy = headers.findIndex((h) => h.includes(cand));
    if (fuzzy >= 0) return fuzzy;
  }
  return -1;
}

export function parseMaterialWorkbooks(files = []) {
  const byKey = new Map();

  for (const file of files) {
    const wb = XLSX.read(file.buffer, { type: "buffer", cellDates: false });
    for (const sheetName of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
      let headerIdx = -1;
      let headers = [];
      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const vals = (rows[i] || []).map(textValue);
        const hasName = vals.some((v) => ["视频", "素材名称", "视频名称", "创意名称", "素材", "素材ID", "视频ID"].some((k) => v.includes(k)));
        const hasCost = vals.some((v) => v.includes("消耗") || v.includes("花费"));
        if (hasName && hasCost) {
          headerIdx = i;
          headers = vals;
          break;
        }
      }
      if (headerIdx < 0) continue;

      const cTitle = findCol(headers, ["视频名称", "素材名称", "视频", "创意名称", "素材标题", "素材"]);
      const cId = findCol(headers, ["视频ID", "素材ID", "创意ID", "ID"]);
      const cCreate = findCol(headers, ["创建时间", "上传时间", "素材创建时间", "创建日期"]);
      const cCost = findCol(headers, ["整体消耗", "消耗", "总消耗", "花费"]);
      const cGmv = findCol(headers, ["用户实际支付金额", "整体成交金额", "直接成交金额", "成交金额", "支付金额", "GMV"]);
      const cNetGmv = findCol(headers, ["用户实际支付净成交金额", "净成交金额"]);
      const cRoi = findCol(headers, ["整体支付ROI", "综合营销ROI", "整体ROI", "直接支付ROI", "ROI"]);
      const cNetRoi = findCol(headers, ["净成交ROI", "直接净成交ROI"]);
      const cShow = findCol(headers, ["展示次数", "展示数", "曝光数"]);
      const cClick = findCol(headers, ["点击次数", "点击数"]);
      const cCtr = findCol(headers, ["点击率", "CTR"]);
      const cOrders = findCol(headers, ["整体成交订单数", "成交订单数", "直接成交订单数", "订单数"]);

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i] || [];
        const rawTitle = cTitle >= 0 ? textValue(r[cTitle]) : "";
        const rawId = cId >= 0 ? textValue(r[cId]) : "";
        if (!rawTitle && !rawId) continue;
        if (["总计", "合计", "汇总"].some((w) => rawTitle === w || rawTitle.startsWith(w + "（"))) continue;

        // 巨量引擎有时把 "视频名\nID:12345" 合并在同一个单元格
        let title = rawTitle;
        let id = rawId;
        const idMatch = rawTitle.match(/ID\s*[:：]\s*(\d+)/i);
        if (idMatch) {
          if (!id) id = idMatch[1];
          title = rawTitle.replace(/\s*ID\s*[:：]\s*\d+/i, "").trim();
        }
        const key = id || title;
        const cost = parseNumber(cCost >= 0 ? r[cCost] : 0);
        const gmv = parseNumber(cGmv >= 0 ? r[cGmv] : 0);
        const netGmv = parseNumber(cNetGmv >= 0 ? r[cNetGmv] : 0);
        const show = parseNumber(cShow >= 0 ? r[cShow] : 0);
        const click = parseNumber(cClick >= 0 ? r[cClick] : 0);
        const orders = parseNumber(cOrders >= 0 ? r[cOrders] : 0);
        const rawRoi = parseNumber(cRoi >= 0 ? r[cRoi] : 0);
        const rawNetRoi = parseNumber(cNetRoi >= 0 ? r[cNetRoi] : 0);
        let ctr = parseNumber(cCtr >= 0 ? r[cCtr] : 0);
        if (ctr > 1.5) ctr = ctr / 100;
        const createdAt = cCreate >= 0 ? parseDateIso(r[cCreate]) : "";

        const cur = byKey.get(key) || {
          id: id || "",
          title: title || id,
          createdAt,
          creator: detectCreatorTag(title),
          cost: 0,
          gmv: 0,
          netGmv: 0,
          show: 0,
          click: 0,
          orders: 0,
          rawRoi: 0,
          rawNetRoi: 0,
          rawCtr: 0,
        };
        if (!cur.createdAt && createdAt) cur.createdAt = createdAt;
        cur.cost += cost;
        cur.gmv += gmv;
        cur.netGmv += netGmv;
        cur.show += show;
        cur.click += click;
        cur.orders += orders;
        if (rawRoi > 0) cur.rawRoi = rawRoi;
        if (rawNetRoi > 0) cur.rawNetRoi = rawNetRoi;
        if (ctr > 0) cur.rawCtr = ctr;
        byKey.set(key, cur);
      }
    }
  }

  const items = [...byKey.values()].map((x) => {
    const cost = cleanNumber(x.cost);
    const gmv = cleanNumber(x.gmv > 0 ? x.gmv : x.rawRoi > 0 ? cost * x.rawRoi : 0);
    const netGmv = cleanNumber(x.netGmv > 0 ? x.netGmv : x.rawNetRoi > 0 ? cost * x.rawNetRoi : 0);
    const roi = cost > 0 ? cleanNumber(gmv / cost) : cleanNumber(x.rawRoi);
    const netRoi = cost > 0 && netGmv > 0 ? cleanNumber(netGmv / cost) : cleanNumber(x.rawNetRoi);
    const ctr = x.show > 0 ? Number((x.click / x.show).toFixed(4)) : Number((x.rawCtr || 0).toFixed(4));
    return {
      id: x.id,
      title: x.title,
      createdAt: x.createdAt,
      creator: x.creator,
      cost,
      gmv,
      netGmv,
      roi,
      netRoi,
      show: Math.round(x.show),
      click: Math.round(x.click),
      ctr,
      orders: Math.round(x.orders),
    };
  });

  if (!items.length) {
    throw new Error("未在表格中识别到素材数据（需包含：视频/素材名称 与 消耗 列）。");
  }
  return items;
}

function summarizePeriod(items, { label = "本期", newSince = "", th1 = 500, th2 = 1000 } = {}) {
  const active = items.filter((x) => x.cost > 0);
  const dates = items.map((x) => x.createdAt).filter(Boolean).sort();
  let cutoff = newSince;
  if (!cutoff && dates.length) {
    const latest = new Date(dates[dates.length - 1]);
    latest.setDate(latest.getDate() - 6);
    cutoff = latest.toISOString().slice(0, 10);
  }

  const totalCost = cleanNumber(active.reduce((s, x) => s + x.cost, 0));
  const totalGmv = cleanNumber(active.reduce((s, x) => s + x.gmv, 0));
  const totalNetGmv = cleanNumber(active.reduce((s, x) => s + x.netGmv, 0));
  const totalShow = active.reduce((s, x) => s + x.show, 0);
  const totalClick = active.reduce((s, x) => s + x.click, 0);
  const totalOrders = active.reduce((s, x) => s + x.orders, 0);
  const roi = totalCost > 0 ? cleanNumber(totalGmv / totalCost) : 0;
  const netRoi = totalCost > 0 && totalNetGmv > 0 ? cleanNumber(totalNetGmv / totalCost) : 0;
  const ctr = totalShow > 0 ? Number((totalClick / totalShow).toFixed(4)) : 0;

  const newItems = cutoff ? active.filter((x) => x.createdAt && x.createdAt >= cutoff) : [];
  const oldItems = cutoff ? active.filter((x) => !x.createdAt || x.createdAt < cutoff) : active;

  newItems.sort((a, b) => b.cost - a.cost);
  oldItems.sort((a, b) => b.cost - a.cost);
  const allSorted = [...active].sort((a, b) => b.cost - a.cost);

  const newCost = cleanNumber(newItems.reduce((s, x) => s + x.cost, 0));
  const newGmv = cleanNumber(newItems.reduce((s, x) => s + x.gmv, 0));
  const newRoi = newCost > 0 ? cleanNumber(newGmv / newCost) : 0;
  const newShare = totalCost > 0 ? newCost / totalCost : 0;
  const newOverTh1 = newItems.filter((x) => x.cost >= th1).length;
  const newOverTh2 = newItems.filter((x) => x.cost >= th2).length;
  const takeoffRate = newItems.length > 0 ? newOverTh1 / newItems.length : 0;

  const oldCost = cleanNumber(oldItems.reduce((s, x) => s + x.cost, 0));
  const oldGmv = cleanNumber(oldItems.reduce((s, x) => s + x.gmv, 0));
  const oldRoi = oldCost > 0 ? cleanNumber(oldGmv / oldCost) : 0;
  const oldShare = totalCost > 0 ? oldCost / totalCost : 0;

  const top3OldCost = oldItems.slice(0, 3).reduce((s, x) => s + x.cost, 0);
  const top3OldShare = totalCost > 0 ? top3OldCost / totalCost : 0;

  // 消耗分级漏斗
  const buckets = [
    { label: `<${th1}元`, count: active.filter((x) => x.cost < th1).length, cost: cleanNumber(active.filter((x) => x.cost < th1).reduce((s, x) => s + x.cost, 0)) },
    { label: `${th1}-${th2}元`, count: active.filter((x) => x.cost >= th1 && x.cost < th2).length, cost: cleanNumber(active.filter((x) => x.cost >= th1 && x.cost < th2).reduce((s, x) => s + x.cost, 0)) },
    { label: `${th2}-5000元`, count: active.filter((x) => x.cost >= th2 && x.cost < 5000).length, cost: cleanNumber(active.filter((x) => x.cost >= th2 && x.cost < 5000).reduce((s, x) => s + x.cost, 0)) },
    { label: `≥5000元`, count: active.filter((x) => x.cost >= 5000).length, cost: cleanNumber(active.filter((x) => x.cost >= 5000).reduce((s, x) => s + x.cost, 0)) },
  ];

  // 创作者/编导维度汇总
  const creatorMap = new Map();
  for (const x of active) {
    const c = creatorMap.get(x.creator) || { creator: x.creator, count: 0, overTh1: 0, cost: 0, gmv: 0 };
    c.count++;
    if (x.cost >= th1) c.overTh1++;
    c.cost += x.cost;
    c.gmv += x.gmv;
    creatorMap.set(x.creator, c);
  }
  const creators = [...creatorMap.values()]
    .map((c) => ({
      ...c,
      cost: cleanNumber(c.cost),
      gmv: cleanNumber(c.gmv),
      costShare: totalCost > 0 ? c.cost / totalCost : 0,
      roi: c.cost > 0 ? cleanNumber(c.gmv / c.cost) : 0,
      takeoffRate: c.count > 0 ? c.overTh1 / c.count : 0,
    }))
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 12);

  return {
    label,
    cutoff,
    th1,
    th2,
    totals: {
      materialCount: active.length,
      totalRecords: items.length,
      cost: totalCost,
      gmv: totalGmv,
      netGmv: totalNetGmv,
      roi,
      netRoi,
      show: totalShow,
      click: totalClick,
      ctr,
      orders: totalOrders,
      avgCost: active.length > 0 ? cleanNumber(totalCost / active.length) : 0,
    },
    newStats: {
      count: newItems.length,
      cost: newCost,
      gmv: newGmv,
      roi: newRoi,
      costShare: newShare,
      overTh1: newOverTh1,
      overTh2: newOverTh2,
      takeoffRate,
      topList: newItems.slice(0, 8),
    },
    oldStats: {
      count: oldItems.length,
      cost: oldCost,
      gmv: oldGmv,
      roi: oldRoi,
      costShare: oldShare,
      top3Share: top3OldShare,
      topList: oldItems.slice(0, 8),
    },
    buckets,
    creators,
    topAll: allSorted.slice(0, 15),
  };
}

export function analyzeMaterials({
  currentFiles = [],
  compareFiles = [],
  currentLabel = "本期",
  compareLabel = "对比期",
  currentNewSince = "",
  compareNewSince = "",
  th1 = 500,
  th2 = 1000,
  roiNote = "本周暂未做系数调整",
}) {
  const curItems = parseMaterialWorkbooks(currentFiles);
  const current = summarizePeriod(curItems, { label: currentLabel, newSince: currentNewSince, th1, th2 });

  let compare = null;
  let delta = null;
  if (compareFiles.length) {
    const cmpItems = parseMaterialWorkbooks(compareFiles);
    compare = summarizePeriod(cmpItems, { label: compareLabel, newSince: compareNewSince, th1, th2 });
    const pctDiff = (a, b) => (b > 0 ? (a - b) / b : null);
    delta = {
      costPct: pctDiff(current.totals.cost, compare.totals.cost),
      gmvPct: pctDiff(current.totals.gmv, compare.totals.gmv),
      roiDiff: cleanNumber(current.totals.roi - compare.totals.roi),
      materialCountDiff: current.totals.materialCount - compare.totals.materialCount,
      newCountDiff: current.newStats.count - compare.newStats.count,
      newCostPct: pctDiff(current.newStats.cost, compare.newStats.cost),
      newShareDiff: current.newStats.costShare - compare.newStats.costShare,
      takeoffDiff: current.newStats.takeoffRate - compare.newStats.takeoffRate,
    };
  }

  // 自动生成严格匹配南浔周报 PART 3（2.投放 + 3.内容）的运营经理级文案
  const fmtW = (v) => `${(v / 10000).toFixed(2)}W`;
  const fmtP = (r) => `${(r * 100).toFixed(1)}%`;
  const lines = ["2.投放", "", "【系数调整】", roiNote || "本周暂未做系数调整", "", "【两期整体素材数据对比】"];
  if (compare) {
    lines.push(
      `${compare.label}素材消耗${fmtW(compare.totals.cost)}，用户实付成交${fmtW(compare.totals.gmv)}，综合ROI ${compare.totals.roi}。`
    );
  }
  lines.push(
    `${current.label}素材消耗${fmtW(current.totals.cost)}，用户实付成交${fmtW(current.totals.gmv)}，综合ROI ${current.totals.roi}${
      delta && delta.costPct !== null
        ? `（消耗环比${delta.costPct >= 0 ? "+" : ""}${fmtP(delta.costPct)}，ROI ${delta.roiDiff >= 0 ? "+" : ""}${delta.roiDiff}）`
        : ""
    }。`
  );

  lines.push("", "3.内容", "", "【本期新素材表现】");
  const topNew = current.newStats.topList[0];
  lines.push(
    `${current.label}新建（${current.cutoff}起）且有消耗素材${current.newStats.count}条，合计消耗${current.newStats.cost.toFixed(2)}元，占同期素材消耗${fmtP(current.newStats.costShare)}，成交${current.newStats.gmv.toFixed(2)}元（ROI ${current.newStats.roi}）。单条消耗超过${th1}元的有${current.newStats.overTh1}条、超过${th2}元的有${current.newStats.overTh2}条，起量率${fmtP(current.newStats.takeoffRate)}。`
  );
  if (topNew) {
    lines.push(`新素材消耗最高为“${topNew.title}”，消耗${topNew.cost.toFixed(2)}元，ROI ${topNew.roi}。`);
  }
  if (compare) {
    lines.push(
      `对比${compare.label}：有消耗新素材${compare.newStats.count}条，合计消耗${compare.newStats.cost.toFixed(2)}元（占${fmtP(compare.newStats.costShare)}），过${th1}元${compare.newStats.overTh1}条。`
    );
  }

  if (current.oldStats.topList.length) {
    lines.push("", "【老素材头部依赖】");
    const top3 = current.oldStats.topList.slice(0, 3);
    lines.push(`消耗前三老素材合计占总消耗${fmtP(current.oldStats.top3Share)}：`);
    for (const o of top3) {
      lines.push(`“${o.title}”消耗${o.cost.toFixed(2)}元，ROI ${o.netRoi || o.roi}；`);
    }
  }

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    current,
    compare,
    delta,
    weeklyText: lines.join("\n"),
  };
}

export async function generateMaterialLeadershipExcel(analysis) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "电商运营工作台 · Ops Hub";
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
  const FILL_ZEBRA = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
  const FMT_WAN = "0!.0,\"万\";-0!.0,\"万\";0";
  const FMT_PCT = "0.0%";

  const { current, compare } = analysis;

  // Sheet 1: 双期对比总览（合项）
  const ws1 = wb.addWorksheet("双期对比总览（合项）", { views: [{ state: "frozen", ySplit: 2 }] });
  ws1.mergeCells("A1:E1");
  ws1.getCell("A1").value = `乘方素材双期对比分析总览（${current.label}${compare ? ` vs ${compare.label}` : ""}）`;
  ws1.getCell("A1").font = FONT_WHITE;
  ws1.getCell("A1").fill = FILL_NAVY;
  ws1.getCell("A1").alignment = ALIGN_CENTER;
  ws1.getRow(1).height = 30;

  const h1 = ws1.addRow(["核心指标", compare ? compare.label : "-", current.label, "环比变化", "运营解读"]);
  h1.height = 26;
  h1.eachCell((c) => { c.font = FONT_BOLD; c.fill = FILL_SUB; c.alignment = ALIGN_CENTER; c.border = BORDER; });

  const kpiRows = [
    ["素材总消耗(万)", compare?.totals.cost ?? 0, current.totals.cost, FMT_WAN, "核心跑量规模"],
    ["用户实付成交(万)", compare?.totals.gmv ?? 0, current.totals.gmv, FMT_WAN, "素材带货产值"],
    ["综合 ROI", compare?.totals.roi ?? 0, current.totals.roi, "0.00", "投放效率指标"],
    ["有消耗素材数", compare?.totals.materialCount ?? 0, current.totals.materialCount, "#,##0", "活跃素材池规模"],
    ["新素材条数", compare?.newStats.count ?? 0, current.newStats.count, "#,##0", `创建时间 >= ${current.cutoff}`],
    ["新素材消耗占比", compare?.newStats.costShare ?? 0, current.newStats.costShare, FMT_PCT, "越高代表上新接力越健康"],
    [`新素材过${current.th1}元条数`, compare?.newStats.overTh1 ?? 0, current.newStats.overTh1, "#,##0", "起量爆款个数"],
    ["新素材起量率", compare?.newStats.takeoffRate ?? 0, current.newStats.takeoffRate, FMT_PCT, `过${current.th1}元 / 新素材总数`],
    ["老素材TOP3消耗占比", compare?.oldStats.top3Share ?? 0, current.oldStats.top3Share, FMT_PCT, "过高说明过度依赖老素材"],
  ];

  kpiRows.forEach(([name, vA, vB, fmt, note], idx) => {
    const rIdx = idx + 3;
    const diffFormula =
      compare && fmt !== "0.00" && fmt !== FMT_PCT
        ? { formula: `IF(B${rIdx}=0,0,(C${rIdx}-B${rIdx})/B${rIdx})`, result: vA > 0 ? (vB - vA) / vA : 0 }
        : compare
        ? { formula: `C${rIdx}-B${rIdx}`, result: cleanNumber(vB - vA) }
        : "-";
    const row = ws1.addRow([name, compare ? vA : "-", vB, diffFormula, note]);
    row.height = 24;
    row.eachCell((c, colNum) => {
      c.font = colNum === 1 ? FONT_BOLD : FONT_BASE;
      c.alignment = ALIGN_CENTER;
      c.border = BORDER;
      if (idx % 2 === 1) c.fill = FILL_ZEBRA;
      if ((colNum === 2 && compare) || colNum === 3) c.numFmt = fmt;
      if (colNum === 4 && compare) c.numFmt = fmt === "0.00" ? "+0.00;-0.00;0.00" : FMT_PCT;
    });
  });
  [22, 16, 16, 14, 28].forEach((w, i) => (ws1.getColumn(i + 1).width = w));

  // Sheet 2: 本期 TOP 素材与新老拆解（分项）
  const ws2 = wb.addWorksheet("本期TOP素材明细（分项）", { views: [{ state: "frozen", ySplit: 2 }] });
  ws2.mergeCells("A1:I1");
  ws2.getCell("A1").value = `${current.label} TOP 素材明细（新老标签 + ROI + 消耗占比）`;
  ws2.getCell("A1").font = FONT_WHITE;
  ws2.getCell("A1").fill = FILL_NAVY;
  ws2.getCell("A1").alignment = ALIGN_CENTER;
  ws2.getRow(1).height = 28;

  const h2 = ws2.addRow(["排名", "类型", "编导/标签", "素材名称", "创建时间", "消耗(万)", "消耗占比", "成交额(万)", "综合ROI"]);
  h2.height = 26;
  h2.eachCell((c) => { c.font = FONT_BOLD; c.fill = FILL_SUB; c.alignment = ALIGN_CENTER; c.border = BORDER; });

  current.topAll.forEach((m, idx) => {
    const isNew = current.cutoff && m.createdAt && m.createdAt >= current.cutoff;
    const share = current.totals.cost > 0 ? m.cost / current.totals.cost : 0;
    const row = ws2.addRow([idx + 1, isNew ? "新素材" : "老素材", m.creator, m.title, m.createdAt || "-", m.cost, share, m.gmv, m.roi]);
    row.height = 24;
    row.eachCell((c, colNum) => {
      c.font = FONT_BASE;
      c.alignment = ALIGN_CENTER;
      c.border = BORDER;
      if (idx % 2 === 1) c.fill = FILL_ZEBRA;
      if (colNum === 6 || colNum === 8) c.numFmt = FMT_WAN;
      if (colNum === 7) c.numFmt = FMT_PCT;
      if (colNum === 9) c.numFmt = "0.00";
    });
  });
  [8, 10, 14, 42, 14, 14, 12, 14, 12].forEach((w, i) => (ws2.getColumn(i + 1).width = w));

  return Buffer.from(await wb.xlsx.writeBuffer());
}
