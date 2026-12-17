import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";
import ExcelJS from "exceljs";
import { parseSalesWorkbook, compareSizes, textValue, parseNumber, cleanNumber } from "./sales-color.mjs";

const SELF_INV_FIELDS = ["自播-自营仓库存", "自播-共享仓库存", "部门共享仓库存"];
const ALL_INV_FIELDS = [
  "自播-自营仓库存",
  "自播-DP仓库存",
  "自播-共享仓库存",
  "自播总库存",
  "达播共享仓库存",
  "短视频仓库存",
  "超卖仓库存",
  "达播-超头仓库存",
  "部门共享仓库存",
  "抖音整体库存",
];
const SALES_FIELDS = [
  "自播近7天出库",
  "DP近7天出库",
  "达播近7天出库",
  "达人短视频近7天出库",
  "部门近7天出库",
  "自播周转",
  "DP周转",
  "达播周转",
  "达人短视频周转",
  "抖音周转",
];

function findHeaderRow(rows, required) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const vals = (rows[i] || []).map((v) => textValue(v));
    if (required.every((r) => vals.includes(r))) {
      return { rowIdx: i, headers: vals };
    }
  }
  return null;
}

function normColor(c) {
  return textValue(c)
    .replace(/^【[^】]+】\s*/, "")
    .replace(/^(?:颜色分类|颜色)\s*[:：]\s*/, "")
    .trim() || "未标注颜色";
}

function normSize(s) {
  const t = textValue(s).split(/[（(]/)[0].trim();
  if (!t) return "未标注尺码";
  if (t === "F码" || t === "均码" || t.toUpperCase() === "ONESIZE") return "F";
  return t.toUpperCase();
}

function addDaysStr(days) {
  if (!Number.isFinite(days) || days <= 0 || days > 3650) return "-";
  const d = new Date();
  d.setDate(d.getDate() + Math.round(days));
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export class InventoryHubStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.groupsFile = path.join(dataDir, "inventory_groups.json");
    this.cacheFile = path.join(dataDir, "inventory_latest.json");
    fs.mkdirSync(dataDir, { recursive: true });
    this.groups = this.loadGroups();
    this.inventoryData = this.loadCache();
  }

  loadGroups() {
    if (!fs.existsSync(this.groupsFile)) return [];
    try {
      const data = JSON.parse(fs.readFileSync(this.groupsFile, "utf8"));
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  saveGroups(groups) {
    const cleaned = (Array.isArray(groups) ? groups : [])
      .map((g) => ({
        name: textValue(g?.name),
        ids: (Array.isArray(g?.ids) ? g.ids : []).map(textValue).filter(Boolean),
      }))
      .filter((g) => g.name && g.ids.length);
    this.groups = cleaned.slice(0, 100);
    fs.writeFileSync(this.groupsFile, JSON.stringify(this.groups, null, 2), "utf8");
    return this.groups;
  }

  loadCache() {
    if (!fs.existsSync(this.cacheFile)) {
      return { filename: "", updatedAt: "", projects: {} };
    }
    try {
      return JSON.parse(fs.readFileSync(this.cacheFile, "utf8"));
    } catch {
      return { filename: "", updatedAt: "", projects: {} };
    }
  }

  saveCache() {
    fs.writeFileSync(this.cacheFile, JSON.stringify(this.inventoryData), "utf8");
  }

  getMeta() {
    const projectList = Object.values(this.inventoryData.projects || {}).map((p) => ({
      projectId: p.projectId,
      projectName: p.projectName,
      styleName: p.styleName,
      selfTotal: Math.round(p.selfTotal || 0),
      overallTotal: Math.round(p.overallTotal || 0),
    }));
    projectList.sort((a, b) => b.selfTotal - a.selfTotal);
    return {
      filename: this.inventoryData.filename || "",
      updatedAt: this.inventoryData.updatedAt || "",
      projectCount: projectList.length,
      topProjects: projectList.slice(0, 80),
      groups: this.groups,
    };
  }

  parseInventoryWorkbook(buffer, filename) {
    const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
    const projects = {};

    const ensureProject = (pid, pname = "", sname = "") => {
      if (!projects[pid]) {
        projects[pid] = {
          projectId: pid,
          projectName: pname,
          styleName: sname,
          items: {},
          selfTotal: 0,
          overallTotal: 0,
        };
      }
      if (pname && !projects[pid].projectName) projects[pid].projectName = pname;
      if (sname && !projects[pid].styleName) projects[pid].styleName = sname;
      return projects[pid];
    };

    const ensureItem = (proj, color, size) => {
      const key = `${color}\u0000${size}`;
      if (!proj.items[key]) {
        proj.items[key] = {
          color,
          size,
          inventory: {},
          sales: {},
          deliveryMonths: {},
          deliveryWeeks: {},
          selfDeliveryWeeks: {},
        };
      }
      return proj.items[key];
    };

    // 1. 销售明细
    const salesWs = wb.Sheets["销售明细"] || wb.Sheets[wb.SheetNames[0]];
    if (!salesWs) throw new Error("未找到有效工作表");
    const salesRows = XLSX.utils.sheet_to_json(salesWs, { header: 1, defval: "" });
    const salesHdr = findHeaderRow(salesRows, ["项目编号（合并）", "颜色", "尺码"]);
    if (!salesHdr) {
      throw new Error("未在「销售明细」中找到表头（需包含：项目编号（合并）、颜色、尺码）");
    }
    const col = Object.fromEntries(salesHdr.headers.map((h, i) => [h, i]));

    for (let i = salesHdr.rowIdx + 1; i < salesRows.length; i++) {
      const r = salesRows[i] || [];
      const pid = textValue(r[col["项目编号（合并）"]]);
      if (!pid) continue;
      const color = normColor(r[col["颜色"]]);
      const size = normSize(r[col["尺码"]]);
      const proj = ensureProject(
        pid,
        col["项目名称"] !== undefined ? textValue(r[col["项目名称"]]) : "",
        col["款名"] !== undefined ? textValue(r[col["款名"]]) : ""
      );
      const item = ensureItem(proj, color, size);
      for (const f of ALL_INV_FIELDS) {
        if (col[f] !== undefined) {
          item.inventory[f] = (item.inventory[f] || 0) + parseNumber(r[col[f]]);
        }
      }
      if (col["抖音整体库存"] === undefined) {
        item.inventory["抖音整体库存"] =
          (item.inventory["自播总库存"] || 0) +
          (item.inventory["达播共享仓库存"] || 0) +
          (item.inventory["短视频仓库存"] || 0) +
          (item.inventory["超卖仓库存"] || 0) +
          (item.inventory["达播-超头仓库存"] || 0) +
          (item.inventory["部门共享仓库存"] || 0);
      }
      for (const f of SALES_FIELDS) {
        if (col[f] !== undefined) {
          item.sales[f] = (item.sales[f] || 0) + parseNumber(r[col[f]]);
        }
      }
    }

    // 2. 交付计划参考
    if (wb.Sheets["交付计划参考"]) {
      const delRows = XLSX.utils.sheet_to_json(wb.Sheets["交付计划参考"], { header: 1, defval: "" });
      const delHdr = findHeaderRow(delRows, ["项目编号（合并）", "颜色", "尺码描述"]);
      if (delHdr) {
        const dHeaders = delHdr.headers;
        const dcol = {};
        for (let idx = 0; idx < Math.min(41, dHeaders.length); idx++) {
          if (dHeaders[idx] && dcol[dHeaders[idx]] === undefined) dcol[dHeaders[idx]] = idx;
        }
        const monthCols = [];
        const weekCols = [];
        for (let idx = 0; idx < Math.min(41, dHeaders.length); idx++) {
          const h = dHeaders[idx];
          if (/^\d{1,2}月待交付$/.test(h)) monthCols.push([idx, h]);
          if (h.includes("计划交付")) weekCols.push([idx, h]);
        }
        // 查找自播-自营交付计划列段
        const channelRow = (delRows[1] || []).map(textValue);
        const selfDelCols = [];
        for (let start = 41; start < dHeaders.length; start += 18) {
          const label = channelRow[start] || "";
          if (label.includes("自播-自营")) {
            for (let j = start; j < Math.min(start + 18, dHeaders.length); j++) {
              if (dHeaders[j] && dHeaders[j].includes("计划交付")) {
                selfDelCols.push([j, dHeaders[j]]);
              }
            }
          }
        }
        const activeWeekCols = selfDelCols.length ? selfDelCols : weekCols;

        for (let i = delHdr.rowIdx + 1; i < delRows.length; i++) {
          const r = delRows[i] || [];
          const pid = textValue(r[dcol["项目编号（合并）"]]);
          if (!pid) continue;
          const color = normColor(r[dcol["颜色"]]);
          const size = normSize(r[dcol["尺码描述"]]);
          const proj = ensureProject(
            pid,
            dcol["项目名称"] !== undefined ? textValue(r[dcol["项目名称"]]) : "",
            dcol["款名"] !== undefined ? textValue(r[dcol["款名"]]) : ""
          );
          const item = ensureItem(proj, color, size);
          for (const [idx, h] of monthCols) {
            item.deliveryMonths[h] = (item.deliveryMonths[h] || 0) + parseNumber(r[idx]);
          }
          for (const [idx, h] of activeWeekCols) {
            item.selfDeliveryWeeks[h] = (item.selfDeliveryWeeks[h] || 0) + parseNumber(r[idx]);
          }
          for (const [idx, h] of weekCols) {
            item.deliveryWeeks[h] = (item.deliveryWeeks[h] || 0) + parseNumber(r[idx]);
          }
        }
      }
    }

    // 汇总每个项目的自播总库存 & 抖音整体库存
    for (const p of Object.values(projects)) {
      let selfSum = 0;
      let overallSum = 0;
      for (const it of Object.values(p.items)) {
        const selfInv = SELF_INV_FIELDS.reduce((acc, f) => acc + (it.inventory[f] || 0), 0);
        it.selfInv = Math.round(selfInv);
        it.overallInv = Math.round(it.inventory["抖音整体库存"] || 0);
        selfSum += it.selfInv;
        overallSum += it.overallInv;
      }
      p.selfTotal = selfSum;
      p.overallTotal = overallSum;
    }

    this.inventoryData = {
      filename,
      updatedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
      projects,
    };
    this.saveCache();
    return this.getMeta();
  }

  findProject(query) {
    const q = textValue(query).toUpperCase();
    if (!q) return null;
    const all = Object.values(this.inventoryData.projects || {});
    // 1. 精确匹配项目编号
    let hit = all.find((p) => p.projectId.toUpperCase() === q);
    if (hit) return hit;
    // 2. 包含匹配款名/项目名/编号（如 LC003, PM002）
    hit = all.find(
      (p) =>
        p.projectId.toUpperCase().includes(q) ||
        (p.styleName || "").toUpperCase().includes(q) ||
        (p.projectName || "").toUpperCase().includes(q)
    );
    return hit || null;
  }

  lookupProjects(queries = []) {
    const results = [];
    const notFound = [];
    for (const rawQ of queries) {
      const q = textValue(rawQ);
      if (!q) continue;
      const proj = this.findProject(q);
      if (!proj) {
        notFound.push(q);
        continue;
      }
      // 按颜色聚合
      const colorMap = new Map();
      const monthKeys = new Set();
      for (const it of Object.values(proj.items)) {
        for (const k of Object.keys(it.deliveryMonths || {})) monthKeys.add(k);
        const cur = colorMap.get(it.color) || {
          color: it.color,
          selfInv: 0,
          overallInv: 0,
          self7d: 0,
          dp7d: 0,
          live7d: 0,
          dept7d: 0,
          warehouses: {},
          deliveryMonths: {},
          sizes: [],
        };
        cur.selfInv += it.selfInv || 0;
        cur.overallInv += it.overallInv || 0;
        cur.self7d += Math.round(it.sales["自播近7天出库"] || 0);
        cur.dp7d += Math.round(it.sales["DP近7天出库"] || 0);
        cur.live7d += Math.round(it.sales["达播近7天出库"] || 0);
        cur.dept7d += Math.round(it.sales["部门近7天出库"] || 0);
        for (const [wk, wv] of Object.entries(it.inventory || {})) {
          cur.warehouses[wk] = (cur.warehouses[wk] || 0) + Math.round(wv || 0);
        }
        for (const [mk, mv] of Object.entries(it.deliveryMonths || {})) {
          cur.deliveryMonths[mk] = (cur.deliveryMonths[mk] || 0) + Math.round(mv || 0);
        }
        cur.sizes.push({
          size: it.size,
          selfInv: it.selfInv || 0,
          overallInv: it.overallInv || 0,
          self7d: Math.round(it.sales["自播近7天出库"] || 0),
        });
        colorMap.set(it.color, cur);
      }

      const colors = [...colorMap.values()]
        .map((c) => {
          c.sizes.sort((a, b) => compareSizes(a.size, b.size));
          return c;
        })
        .sort((a, b) => b.selfInv - a.selfInv);

      const totals = {
        selfInv: colors.reduce((s, c) => s + c.selfInv, 0),
        overallInv: colors.reduce((s, c) => s + c.overallInv, 0),
        self7d: colors.reduce((s, c) => s + c.self7d, 0),
        dp7d: colors.reduce((s, c) => s + c.dp7d, 0),
        live7d: colors.reduce((s, c) => s + c.live7d, 0),
        dept7d: colors.reduce((s, c) => s + c.dept7d, 0),
      };
      totals.selfTurnover = totals.self7d > 0 ? Math.round((totals.selfInv / totals.self7d) * 7) : 0;
      totals.overallTurnover = totals.dept7d > 0 ? Math.round((totals.overallInv / totals.dept7d) * 7) : 0;

      const sortedMonths = [...monthKeys].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).slice(0, 4);

      results.push({
        query: q,
        projectId: proj.projectId,
        projectName: proj.projectName,
        styleName: proj.styleName,
        totals,
        deliveryMonths: sortedMonths,
        colors,
      });
    }
    return { filename: this.inventoryData.filename, updatedAt: this.inventoryData.updatedAt, results, notFound };
  }

  buildWeeklyReport({ projectQuery, groupMode = "auto", unitPrice = 0, salesDays = 7, salesFiles = [] }) {
    const proj = this.findProject(projectQuery);
    if (!proj) {
      throw new Error(`库存表中未找到「${projectQuery}」，请先上传最新抖音可发库存表或核对货号/项目编号。`);
    }

    // 1. 解析多份罗盘 SKU 销售表
    const salesMap = new Map();
    const colorOnlySalesMap = new Map();
    let totalSalesFiles = 0;
    for (const f of salesFiles) {
      const records = parseSalesWorkbook(f.buffer);
      totalSalesFiles++;
      for (const r of records) {
        const c = normColor(r.color);
        const s = normSize(r.size);
        const pieces = Number(r.pieces || 0);
        const k = `${c}|${s}`;
        salesMap.set(k, (salesMap.get(k) || 0) + pieces);
        colorOnlySalesMap.set(c, (colorOnlySalesMap.get(c) || 0) + pieces);
      }
    }

    // 2. 确定聚合维度（颜色 vs 颜色|尺码）
    const invItems = Object.values(proj.items);
    const uniqueSizes = new Set(invItems.map((it) => it.size));
    const isOneSize = [...uniqueSizes].every((s) => ["F", "未标注尺码", "均码"].includes(s));
    const useColorOnly = groupMode === "color" || (groupMode === "auto" && isOneSize);

    // 3. 提取未来 4 周交付列
    const allWeekKeys = new Set();
    for (const it of invItems) {
      for (const [k, v] of Object.entries(it.selfDeliveryWeeks || {})) {
        if (v > 0) allWeekKeys.add(k);
      }
    }
    const sortedWeekKeys = [...allWeekKeys].sort().slice(0, 4);
    const weekLabels = sortedWeekKeys.map((k, idx) => {
      const m = k.match(/(\d{2})(\d{2})-(\d{2})(\d{2})/);
      if (m) {
        const month = parseInt(m[1], 10);
        const day = parseInt(m[2], 10);
        const w = day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : 4;
        return `${month}月W${w}交付`;
      }
      return `W${idx + 1}交付`;
    });
    while (weekLabels.length < 4) weekLabels.push(`后续W${weekLabels.length + 1}交付`);

    // 4. 合并库存 + 交付 + 销售
    const rowMap = new Map();
    const ensureRow = (color, size) => {
      const label = useColorOnly ? color : `${color}｜${size}`;
      if (!rowMap.has(label)) {
        rowMap.set(label, {
          label,
          color,
          size: useColorOnly ? "F" : size,
          existing: 0,
          deliveries: [0, 0, 0, 0],
          totalInv: 0,
          salesPieces: 0,
        });
      }
      return rowMap.get(label);
    };

    for (const it of invItems) {
      const row = ensureRow(it.color, it.size);
      row.existing += it.selfInv || 0;
      sortedWeekKeys.forEach((wk, idx) => {
        row.deliveries[idx] += Math.round((it.selfDeliveryWeeks || {})[wk] || 0);
      });
    }

    // 匹配销售件数
    for (const row of rowMap.values()) {
      if (useColorOnly) {
        row.salesPieces = Math.round(colorOnlySalesMap.get(row.color) || 0);
      } else {
        row.salesPieces = Math.round(salesMap.get(`${row.color}|${row.size}`) || 0);
      }
      row.totalInv = row.existing + row.deliveries.reduce((a, b) => a + b, 0);
    }

    const rows = [...rowMap.values()]
      .filter((r) => r.totalInv > 0 || r.salesPieces > 0)
      .sort((a, b) => {
        if (a.color !== b.color) return a.color.localeCompare(b.color, "zh-CN");
        return compareSizes(a.size, b.size);
      });

    const totExisting = rows.reduce((s, r) => s + r.existing, 0);
    const totDel = [0, 1, 2, 3].map((i) => rows.reduce((s, r) => s + r.deliveries[i], 0));
    const totInv = rows.reduce((s, r) => s + r.totalInv, 0);
    const totSales = rows.reduce((s, r) => s + r.salesPieces, 0);
    const days = Math.max(1, Number(salesDays) || 7);
    const price = Math.max(0, Number(unitPrice) || 0);

    for (const r of rows) {
      r.invShare = totInv > 0 ? r.totalInv / totInv : 0;
      r.salesShare = totSales > 0 ? r.salesPieces / totSales : 0;
      r.dailyAvg = cleanNumber(r.salesPieces / days);
      r.remainDays = r.dailyAvg > 0 ? cleanNumber(r.totalInv / r.dailyAvg) : 0;
      r.stockoutDate = r.dailyAvg > 0 ? addDaysStr(r.remainDays) : "-";
    }

    const totDaily = cleanNumber(totSales / days);
    const totRemainExisting = totDaily > 0 ? cleanNumber(totExisting / totDaily) : 0;
    const totRemainAll = totDaily > 0 ? cleanNumber(totInv / totDaily) : 0;
    const totalValue = Math.round(totInv * price);

    // 颜色与尺码汇总（用于自动生成 PART 2 周报文字）
    const colorAgg = new Map();
    const sizeAgg = new Map();
    for (const r of rows) {
      const ca = colorAgg.get(r.color) || { color: r.color, inv: 0, sales: 0 };
      ca.inv += r.existing;
      ca.sales += r.salesPieces;
      colorAgg.set(r.color, ca);

      if (!useColorOnly) {
        const sa = sizeAgg.get(r.size) || { size: r.size, inv: 0, sales: 0 };
        sa.inv += r.existing;
        sa.sales += r.salesPieces;
        sizeAgg.set(r.size, sa);
      }
    }

    const colorSummary = [...colorAgg.values()]
      .map((c) => ({
        ...c,
        invShare: totExisting > 0 ? c.inv / totExisting : 0,
        salesShare: totSales > 0 ? c.sales / totSales : 0,
      }))
      .sort((a, b) => b.sales - a.sales || b.inv - a.inv);

    const sizeSummary = [...sizeAgg.values()]
      .map((s) => ({
        ...s,
        invShare: totExisting > 0 ? s.inv / totExisting : 0,
        salesShare: totSales > 0 ? s.sales / totSales : 0,
      }))
      .sort((a, b) => compareSizes(a.size, b.size));

    const pct1 = (v) => `${((v || 0) * 100).toFixed(1)}%`;
    const delSum = totDel.reduce((a, b) => a + b, 0);
    const lines = [
      "二、直播间推品策略",
      "",
      "【整体库存】",
      `本周销售${totSales}件，日均销售${Math.round(totDaily)}件。现有库存${totExisting}件${totDaily > 0 ? `，按本周销量约可销售${totRemainExisting.toFixed(1)}天` : ""}。`,
    ];
    if (delSum > 0) {
      const delParts = weekLabels.map((l, i) => (totDel[i] > 0 ? `${l}${totDel[i]}件` : "")).filter(Boolean);
      lines.push(`预计交付：${delParts.join("，")}，合计${delSum}件。加上预计交付共${totInv}件${totDaily > 0 ? `，约可销售${totRemainAll.toFixed(1)}天` : ""}。`);
    }
    if (price > 0) {
      lines.push(`按客单价 ¥${price} 计算，总货值约 ${(totalValue / 10000).toFixed(1)} 万（¥${totalValue.toLocaleString("zh-CN")}）。`);
    }
    lines.push("", "【颜色占比】");
    for (const c of colorSummary) {
      lines.push(`${c.color}：销售${c.sales}件，占比${pct1(c.salesShare)}；库存${c.inv}件，占比${pct1(c.invShare)}。`);
    }
    if (!useColorOnly && sizeSummary.length) {
      lines.push("", "【尺码占比】");
      for (const s of sizeSummary) {
        lines.push(`${s.size}码：销售${s.sales}件，占比${pct1(s.salesShare)}；库存${s.inv}件，占比${pct1(s.invShare)}。`);
      }
    }

    return {
      meta: {
        projectId: proj.projectId,
        projectName: proj.projectName,
        styleName: proj.styleName,
        title: `${proj.styleName || proj.projectName}(${proj.projectId})`,
        useColorOnly,
        weekLabels,
        salesDays: days,
        salesFileCount: totalSalesFiles,
        generatedAt: new Date().toISOString().slice(0, 10),
      },
      rows,
      totals: {
        existing: totExisting,
        deliveries: totDel,
        totalInv: totInv,
        unitPrice: price,
        totalValue,
        salesPieces: totSales,
        dailyAvg: totDaily,
        remainDays: totRemainAll,
        stockoutDate: totDaily > 0 ? addDaysStr(totRemainAll) : "-",
      },
      colorSummary,
      sizeSummary,
      part2Text: lines.join("\n"),
    };
  }
}

export async function generateInventoryWeeklyExcel(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "电商运营工作台 · Ops Hub";
  wb.created = new Date();
  const ws = wb.addWorksheet("库存交付周报汇总", { views: [{ state: "frozen", ySplit: 3 }] });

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
  const FMT_INT = "[>=10000]0!.0,\"万\";#,##0";
  const FMT_WAN = "0!.0,\"万\";-0!.0,\"万\";0";
  const FMT_PCT = "0.0%";

  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = `${report.meta.title} 库存情况`;
  ws.mergeCells("J1:O1");
  ws.getCell("J1").value = `${report.meta.title} 周度销售情况`;
  for (const addr of ["A1", "J1"]) {
    ws.getCell(addr).font = FONT_WHITE;
    ws.getCell(addr).fill = FILL_NAVY;
    ws.getCell(addr).alignment = ALIGN_CENTER;
  }
  ws.getRow(1).height = 28;

  const headers = [
    report.meta.useColorOnly ? "产品颜色" : "产品颜色/尺码",
    "现有库存",
    ...report.meta.weekLabels,
    "汇总",
    "库存占比",
    "",
    "SKU",
    "件数",
    "销售占比",
    "日均销售件数",
    "剩余销售天数",
    "预计断色日期",
  ];
  const hdrRow = ws.addRow(headers);
  hdrRow.height = 26;
  hdrRow.eachCell((cell, colNumber) => {
    if (colNumber === 9) return;
    cell.font = FONT_BOLD;
    cell.fill = FILL_SUB;
    cell.alignment = ALIGN_CENTER;
    cell.border = BORDER;
  });

  const startRow = 3;
  const endRow = startRow + report.rows.length - 1;
  const totalRowIdx = endRow + 1;

  report.rows.forEach((r, idx) => {
    const rowIdx = startRow + idx;
    const row = ws.addRow([
      r.label,
      r.existing,
      r.deliveries[0],
      r.deliveries[1],
      r.deliveries[2],
      r.deliveries[3],
      { formula: `SUM(B${rowIdx}:F${rowIdx})`, result: r.totalInv },
      { formula: `IF($G$${totalRowIdx}=0,0,G${rowIdx}/$G$${totalRowIdx})`, result: r.invShare },
      "",
      r.label,
      r.salesPieces,
      { formula: `IF($K$${totalRowIdx}=0,0,K${rowIdx}/$K$${totalRowIdx})`, result: r.salesShare },
      { formula: `ROUND(K${rowIdx}/${report.meta.salesDays},1)`, result: r.dailyAvg },
      r.dailyAvg > 0 ? { formula: `IF(M${rowIdx}=0,0,ROUND(G${rowIdx}/M${rowIdx},1))`, result: r.remainDays } : 0,
      r.stockoutDate,
    ]);
    row.height = 24;
    row.eachCell((cell, colNumber) => {
      if (colNumber === 9) return;
      cell.font = FONT_BASE;
      cell.alignment = ALIGN_CENTER;
      cell.border = BORDER;
      if (idx % 2 === 1) cell.fill = FILL_ZEBRA;
      if ([2, 3, 4, 5, 6, 7, 11].includes(colNumber)) cell.numFmt = FMT_INT;
      if ([8, 12].includes(colNumber)) cell.numFmt = FMT_PCT;
      if ([13, 14].includes(colNumber)) cell.numFmt = "0.0";
    });
  });

  // 总计行
  const totRow = ws.addRow([
    "总计",
    { formula: `SUM(B${startRow}:B${endRow})`, result: report.totals.existing },
    { formula: `SUM(C${startRow}:C${endRow})`, result: report.totals.deliveries[0] },
    { formula: `SUM(D${startRow}:D${endRow})`, result: report.totals.deliveries[1] },
    { formula: `SUM(E${startRow}:E${endRow})`, result: report.totals.deliveries[2] },
    { formula: `SUM(F${startRow}:F${endRow})`, result: report.totals.deliveries[3] },
    { formula: `SUM(G${startRow}:G${endRow})`, result: report.totals.totalInv },
    1,
    "",
    "总计",
    { formula: `SUM(K${startRow}:K${endRow})`, result: report.totals.salesPieces },
    1,
    { formula: `ROUND(K${totalRowIdx}/${report.meta.salesDays},1)`, result: report.totals.dailyAvg },
    report.totals.dailyAvg > 0
      ? { formula: `IF(M${totalRowIdx}=0,0,ROUND(G${totalRowIdx}/M${totalRowIdx},1))`, result: report.totals.remainDays }
      : 0,
    report.totals.stockoutDate,
  ]);
  totRow.height = 26;
  totRow.eachCell((cell, colNumber) => {
    if (colNumber === 9) return;
    cell.font = FONT_BOLD;
    cell.fill = FILL_TOTAL;
    cell.alignment = ALIGN_CENTER;
    cell.border = BORDER;
    if ([2, 3, 4, 5, 6, 7, 11].includes(colNumber)) cell.numFmt = FMT_INT;
    if ([8, 12].includes(colNumber)) cell.numFmt = FMT_PCT;
    if ([13, 14].includes(colNumber)) cell.numFmt = "0.0";
  });

  // 客单价 & 总货值行（真实公式，彻底解决原工具留空问题）
  const valRowIdx = totalRowIdx + 1;
  const valRow = ws.addRow([
    "",
    "",
    "",
    "",
    "客单价",
    report.totals.unitPrice,
    "总货值",
    { formula: `G${totalRowIdx}*F${valRowIdx}`, result: report.totals.totalValue },
  ]);
  valRow.height = 26;
  for (const colNum of [5, 6, 7, 8]) {
    const c = valRow.getCell(colNum);
    c.font = FONT_BOLD;
    c.alignment = ALIGN_CENTER;
    c.border = BORDER;
    if (colNum === 5 || colNum === 7) c.fill = FILL_SUB;
    if (colNum === 6) c.numFmt = "#,##0.0";
    if (colNum === 8) c.numFmt = FMT_WAN;
  }

  const widths = [20, 12, 13, 13, 13, 13, 12, 13, 3, 20, 12, 12, 14, 14, 14];
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
