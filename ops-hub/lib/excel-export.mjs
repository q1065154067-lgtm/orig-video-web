import ExcelJS from "exceljs";

// Leadership mandatory formatting constants:
// 1. All fonts: Microsoft YaHei, size 11
// 2. All cells: horizontal & vertical center aligned
// 3. Percentages: 1 decimal place (0.0%)
// 4. All numbers stored as real numeric values or Excel formulas (no text numbers)
// 5. Amounts & large counts formatted with Excel special "万" custom number format
// 6. Pivot tables with 合项 (totals/overview) and 分项 (per-item/color/size/cross-matrix/monthly/shop)

const FONT_BASE = { name: "Microsoft YaHei", size: 11, color: { argb: "FF1E293B" } };
const FONT_BOLD = { name: "Microsoft YaHei", size: 11, bold: true, color: { argb: "FF0F172A" } };
const FONT_WHITE_BOLD = { name: "Microsoft YaHei", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
const FONT_SECTION = { name: "Microsoft YaHei", size: 11, bold: true, color: { argb: "FF1E3A5F" } };
const FONT_MUTED = { name: "Microsoft YaHei", size: 11, color: { argb: "FF475569" } };

const ALIGN_CENTER = { horizontal: "center", vertical: "middle", wrapText: true };

const FILL_TITLE = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F294A" } };
const FILL_SUBTITLE = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF5" } };
const FILL_SECTION = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBE7F5" } };
const FILL_HEADER = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A5F" } };
const FILL_ZEBRA = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
const FILL_WHITE = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
const FILL_TOTAL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F2" } };
const FILL_KPI = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };

const BORDER_THIN = {
  top: { style: "thin", color: { argb: "FFCBD5E1" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

const BORDER_TOTAL = {
  top: { style: "medium", color: { argb: "FF1E3A5F" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "medium", color: { argb: "FF1E3A5F" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

// Excel special "万" format: keeps real numeric value underneath while displaying "12.3万"
const FMT_WAN = '0!.0,"万";-0!.0,"万";0';
const FMT_PIECES = '[>=10000]0!.0,"万";#,##0';
const FMT_PCT = "0.0%";
const FMT_PRICE = "#,##0";

function colLetter(n) {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function styleCell(cell, { font = FONT_BASE, fill = null, border = BORDER_THIN, numFmt = null } = {}) {
  cell.font = font;
  cell.alignment = ALIGN_CENTER;
  if (fill) cell.fill = fill;
  if (border) cell.border = border;
  if (numFmt) cell.numFmt = numFmt;
}

function addBanner(ws, rowIdx, colCount, title, subtitle) {
  ws.mergeCells(rowIdx, 1, rowIdx, colCount);
  const titleCell = ws.getCell(rowIdx, 1);
  titleCell.value = title;
  styleCell(titleCell, { font: FONT_WHITE_BOLD, fill: FILL_TITLE, border: null });
  ws.getRow(rowIdx).height = 30;

  ws.mergeCells(rowIdx + 1, 1, rowIdx + 1, colCount);
  const subCell = ws.getCell(rowIdx + 1, 1);
  subCell.value = subtitle;
  styleCell(subCell, { font: FONT_MUTED, fill: FILL_SUBTITLE, border: BORDER_THIN });
  ws.getRow(rowIdx + 1).height = 24;
  return rowIdx + 3;
}

function addSectionHeader(ws, rowIdx, colCount, title) {
  ws.mergeCells(rowIdx, 1, rowIdx, colCount);
  const c = ws.getCell(rowIdx, 1);
  c.value = title;
  styleCell(c, { font: FONT_SECTION, fill: FILL_SECTION, border: BORDER_THIN });
  ws.getRow(rowIdx).height = 26;
  return rowIdx + 1;
}

function addTableHeader(ws, rowIdx, headers) {
  const row = ws.getRow(rowIdx);
  row.height = 26;
  headers.forEach((h, idx) => {
    const cell = row.getCell(idx + 1);
    cell.value = h;
    styleCell(cell, { font: FONT_WHITE_BOLD, fill: FILL_HEADER, border: BORDER_THIN });
  });
  return rowIdx + 1;
}

function autoFitColumns(ws, minWidth = 12, maxWidth = 28) {
  ws.columns.forEach((column) => {
    let best = minWidth;
    column.eachCell({ includeEmpty: false }, (cell) => {
      // Skip merged banner cells
      if (cell.isMerged && cell.master !== cell) return;
      if (cell.isMerged && cell.row <= 2) return;
      let len = 0;
      const v = cell.value;
      if (v === null || v === undefined) return;
      if (typeof v === "object" && v.formula) {
        len = 12;
      } else {
        const str = String(v);
        for (const ch of str) {
          len += ch.charCodeAt(0) > 127 ? 2.1 : 1.1;
        }
      }
      if (len + 4 > best) best = len + 4;
    });
    column.width = Math.min(Math.max(Math.ceil(best), minWidth), maxWidth);
  });
}

function sanitizeSheetName(name, used) {
  let clean = String(name || "Sheet").replace(/[\\/*?:[\]]/g, "_").slice(0, 28);
  let candidate = clean;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${clean.slice(0, 25)}_${i++}`;
  }
  used.add(candidate);
  return candidate;
}

export async function generateLeadershipExcel(summary) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "电商运营工作台";
  wb.created = new Date();

  const usedNames = new Set();
  const { meta, grandTotals, products } = summary;
  const metricIsPieces = meta.metric === "pieces";

  // =========================================================================
  // Sheet 1: 总览汇总（合项）
  // =========================================================================
  const wsOverview = wb.addWorksheet(sanitizeSheetName("总览汇总（合项）", usedNames), {
    views: [{ state: "frozen", ySplit: 5 }],
  });

  const ovCols = 13;
  let r = addBanner(
    wsOverview,
    1,
    ovCols,
    `销售色码占比汇总看板（合项）｜${meta.periodLabel}`,
    `项目组：${meta.group === "ALL" ? "全部项目组" : meta.group} ｜ 店铺：${meta.shop} ｜ 导出日期：${meta.generatedAt} ｜ 口径：金额（万）/ 件数 / 占比（保留1位小数）`
  );

  r = addSectionHeader(wsOverview, r, ovCols, "一、全品销售合项透视总表（按销售额排序）");
  r = addTableHeader(wsOverview, r, [
    "货号",
    "产品名称",
    "项目组",
    "支付金额(万)",
    "金额占比",
    "成交件数",
    "件数占比",
    "均价",
    "颜色数",
    "尺码数",
    "主力色 TOP1",
    "主力色占比",
    "主力尺码 TOP1",
  ]);

  const ovDataStart = r;
  const ovDataEnd = ovDataStart + products.length - 1;
  const ovTotalRow = ovDataEnd + 1;

  products.forEach((p, idx) => {
    const row = wsOverview.getRow(r);
    row.height = 24;
    const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
    const vals = [
      { v: p.code, fmt: null, bold: true },
      { v: p.name || p.code, fmt: null },
      { v: p.group, fmt: null },
      { v: Number(p.totals.amount), fmt: FMT_WAN },
      { v: { formula: `IF($D$${ovTotalRow}=0,0,D${r}/$D$${ovTotalRow})`, result: grandTotals.amount > 0 ? p.totals.amount / grandTotals.amount : 0 }, fmt: FMT_PCT },
      { v: Number(p.totals.pieces), fmt: FMT_PIECES },
      { v: { formula: `IF($F$${ovTotalRow}=0,0,F${r}/$F$${ovTotalRow})`, result: grandTotals.pieces > 0 ? p.totals.pieces / grandTotals.pieces : 0 }, fmt: FMT_PCT },
      { v: { formula: `IF(F${r}=0,0,D${r}/F${r})`, result: p.totals.avgPrice }, fmt: FMT_PRICE },
      { v: Number(p.totals.colorCount), fmt: FMT_PRICE },
      { v: Number(p.totals.sizeCount), fmt: FMT_PRICE },
      { v: p.topColor.color, fmt: null },
      { v: Number(metricIsPieces ? p.topColor.piecesShare : p.topColor.amountShare), fmt: FMT_PCT },
      { v: p.topSize.size, fmt: null },
    ];
    vals.forEach((item, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = item.v;
      styleCell(cell, { font: item.bold ? FONT_BOLD : FONT_BASE, fill, numFmt: item.fmt });
    });
    r++;
  });

  // Total row for Overview
  const totRow = wsOverview.getRow(r);
  totRow.height = 26;
  const ovTotVals = [
    { v: "总计（合项）", fmt: null },
    { v: `共 ${products.length} 个货号`, fmt: null },
    { v: "-", fmt: null },
    { v: products.length ? { formula: `SUM(D${ovDataStart}:D${ovDataEnd})`, result: grandTotals.amount } : 0, fmt: FMT_WAN },
    { v: products.length ? { formula: `SUM(E${ovDataStart}:E${ovDataEnd})`, result: 1 } : 0, fmt: FMT_PCT },
    { v: products.length ? { formula: `SUM(F${ovDataStart}:F${ovDataEnd})`, result: grandTotals.pieces } : 0, fmt: FMT_PIECES },
    { v: products.length ? { formula: `SUM(G${ovDataStart}:G${ovDataEnd})`, result: 1 } : 0, fmt: FMT_PCT },
    { v: { formula: `IF(F${r}=0,0,D${r}/F${r})`, result: grandTotals.avgPrice }, fmt: FMT_PRICE },
    { v: "-", fmt: null },
    { v: "-", fmt: null },
    { v: "-", fmt: null },
    { v: "-", fmt: null },
    { v: "-", fmt: null },
  ];
  ovTotVals.forEach((item, cIdx) => {
    const cell = totRow.getCell(cIdx + 1);
    cell.value = item.v;
    styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: item.fmt });
  });
  r += 2;

  // Section 2 on Overview: Monthly Pivot across products (if >= 2 months)
  if (meta.allMonths.length >= 2 && products.length > 0) {
    const months = meta.allMonths;
    const mColCount = Math.max(months.length + 4, 6);
    r = addSectionHeader(wsOverview, r, mColCount, "二、分月销售金额透视表（合项 · 单位：万）");
    r = addTableHeader(wsOverview, r, ["货号", "产品名称", ...months, "合计(万)", "占比"]);
    const mStart = r;
    const mEnd = mStart + products.length - 1;
    const mTotRow = mEnd + 1;
    const sumColL = colLetter(months.length + 3);
    const firstMonthL = colLetter(3);
    const lastMonthL = colLetter(months.length + 2);

    products.forEach((p, idx) => {
      const row = wsOverview.getRow(r);
      row.height = 24;
      const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
      const byM = Object.fromEntries(p.monthlyTrend.totals.map((x) => [x.month, x.amount]));
      const c1 = row.getCell(1);
      c1.value = p.code;
      styleCell(c1, { font: FONT_BOLD, fill });
      const c2 = row.getCell(2);
      c2.value = p.name || p.code;
      styleCell(c2, { font: FONT_BASE, fill });
      months.forEach((m, mIdx) => {
        const cell = row.getCell(3 + mIdx);
        cell.value = Number(byM[m] || 0);
        styleCell(cell, { font: FONT_BASE, fill, numFmt: FMT_WAN });
      });
      const sumCell = row.getCell(months.length + 3);
      sumCell.value = { formula: `SUM(${firstMonthL}${r}:${lastMonthL}${r})`, result: p.totals.amount };
      styleCell(sumCell, { font: FONT_BOLD, fill, numFmt: FMT_WAN });
      const pctCell = row.getCell(months.length + 4);
      pctCell.value = {
        formula: `IF($${sumColL}$${mTotRow}=0,0,${sumColL}${r}/$${sumColL}$${mTotRow})`,
        result: grandTotals.amount > 0 ? p.totals.amount / grandTotals.amount : 0,
      };
      styleCell(pctCell, { font: FONT_BASE, fill, numFmt: FMT_PCT });
      r++;
    });

    const mtRow = wsOverview.getRow(r);
    mtRow.height = 26;
    const c1 = mtRow.getCell(1);
    c1.value = "月度总计";
    styleCell(c1, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL });
    const c2 = mtRow.getCell(2);
    c2.value = "-";
    styleCell(c2, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL });
    months.forEach((m, mIdx) => {
      const colL = colLetter(3 + mIdx);
      const colTotal = products.reduce(
        (acc, p) => acc + Number((p.monthlyTrend.totals.find((x) => x.month === m) || {}).amount || 0),
        0
      );
      const cell = mtRow.getCell(3 + mIdx);
      cell.value = { formula: `SUM(${colL}${mStart}:${colL}${mEnd})`, result: colTotal };
      styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: FMT_WAN });
    });
    const mtSum = mtRow.getCell(months.length + 3);
    mtSum.value = { formula: `SUM(${sumColL}${mStart}:${sumColL}${mEnd})`, result: grandTotals.amount };
    styleCell(mtSum, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: FMT_WAN });
    const mtPct = mtRow.getCell(months.length + 4);
    mtPct.value = { formula: `SUM(${colLetter(months.length + 4)}${mStart}:${colLetter(months.length + 4)}${mEnd})`, result: 1 };
    styleCell(mtPct, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: FMT_PCT });
  }

  autoFitColumns(wsOverview, 13, 28);

  // =========================================================================
  // Per-Product Detail Pivot Sheets（分项）
  // =========================================================================
  for (const p of products) {
    const ws = wb.addWorksheet(sanitizeSheetName(p.code, usedNames), {
      views: [{ state: "frozen", ySplit: 2 }],
    });

    const matrixCols = p.matrix.sizes.length + 3;
    const trendCols = p.monthlyTrend.months.length + 3;
    const maxCols = Math.max(6, matrixCols, trendCols);

    let rowIdx = addBanner(
      ws,
      1,
      maxCols,
      `${p.code} ${p.name || ""}｜销售色码占比透视表（分项）`,
      `项目组：${p.group} ｜ 统计周期：${meta.periodLabel} ｜ 店铺：${meta.shop} ｜ 均价：${p.totals.avgPrice}元`
    );

    // KPI Summary Strip
    const kpiHeaders = ["支付金额(万)", "成交件数", "平均单价", "颜色数", "尺码数", "主力色 TOP1"];
    const kpiValues = [
      { v: Number(p.totals.amount), fmt: FMT_WAN },
      { v: Number(p.totals.pieces), fmt: FMT_PIECES },
      { v: Number(p.totals.avgPrice), fmt: FMT_PRICE },
      { v: Number(p.totals.colorCount), fmt: FMT_PRICE },
      { v: Number(p.totals.sizeCount), fmt: FMT_PRICE },
      { v: `${p.topColor.color} (${( (metricIsPieces ? p.topColor.piecesShare : p.topColor.amountShare) * 100 ).toFixed(1)}%)`, fmt: null },
    ];
    rowIdx = addTableHeader(ws, rowIdx, kpiHeaders);
    const kRow = ws.getRow(rowIdx);
    kRow.height = 26;
    kpiValues.forEach((item, i) => {
      const cell = kRow.getCell(i + 1);
      cell.value = item.v;
      styleCell(cell, { font: FONT_BOLD, fill: FILL_KPI, numFmt: item.fmt });
    });
    rowIdx += 2;

    // 1. Color Pivot Table
    rowIdx = addSectionHeader(ws, rowIdx, 6, "一、颜色占比透视表（合项与分项）");
    rowIdx = addTableHeader(ws, rowIdx, ["颜色", "支付金额(万)", "金额占比", "成交件数", "件数占比", "均价"]);
    const cStart = rowIdx;
    const cEnd = cStart + p.colors.length - 1;
    const cTotRow = cEnd + 1;

    p.colors.forEach((c, idx) => {
      const row = ws.getRow(rowIdx);
      row.height = 24;
      const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
      const items = [
        { v: c.color, fmt: null, bold: idx < 3 },
        { v: Number(c.amount), fmt: FMT_WAN },
        { v: { formula: `IF($B$${cTotRow}=0,0,B${rowIdx}/$B$${cTotRow})`, result: c.amountShare }, fmt: FMT_PCT },
        { v: Number(c.pieces), fmt: FMT_PIECES },
        { v: { formula: `IF($D$${cTotRow}=0,0,D${rowIdx}/$D$${cTotRow})`, result: c.piecesShare }, fmt: FMT_PCT },
        { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: c.avgPrice }, fmt: FMT_PRICE },
      ];
      items.forEach((it, i) => {
        const cell = row.getCell(i + 1);
        cell.value = it.v;
        styleCell(cell, { font: it.bold ? FONT_BOLD : FONT_BASE, fill, numFmt: it.fmt });
      });
      rowIdx++;
    });

    const ctRow = ws.getRow(rowIdx);
    ctRow.height = 26;
    [
      { v: "总计", fmt: null },
      { v: { formula: `SUM(B${cStart}:B${cEnd})`, result: p.totals.amount }, fmt: FMT_WAN },
      { v: { formula: `SUM(C${cStart}:C${cEnd})`, result: 1 }, fmt: FMT_PCT },
      { v: { formula: `SUM(D${cStart}:D${cEnd})`, result: p.totals.pieces }, fmt: FMT_PIECES },
      { v: { formula: `SUM(E${cStart}:E${cEnd})`, result: 1 }, fmt: FMT_PCT },
      { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: p.totals.avgPrice }, fmt: FMT_PRICE },
    ].forEach((it, i) => {
      const cell = ctRow.getCell(i + 1);
      cell.value = it.v;
      styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: it.fmt });
    });
    rowIdx += 2;

    // 2. Size Pivot Table
    rowIdx = addSectionHeader(ws, rowIdx, 6, "二、尺码占比透视表");
    rowIdx = addTableHeader(ws, rowIdx, ["尺码", "支付金额(万)", "金额占比", "成交件数", "件数占比", "均价"]);
    const sStart = rowIdx;
    const sEnd = sStart + p.sizes.length - 1;
    const sTotRow = sEnd + 1;

    p.sizes.forEach((s, idx) => {
      const row = ws.getRow(rowIdx);
      row.height = 24;
      const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
      [
        { v: s.size, fmt: null, bold: true },
        { v: Number(s.amount), fmt: FMT_WAN },
        { v: { formula: `IF($B$${sTotRow}=0,0,B${rowIdx}/$B$${sTotRow})`, result: s.amountShare }, fmt: FMT_PCT },
        { v: Number(s.pieces), fmt: FMT_PIECES },
        { v: { formula: `IF($D$${sTotRow}=0,0,D${rowIdx}/$D$${sTotRow})`, result: s.piecesShare }, fmt: FMT_PCT },
        { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: s.avgPrice }, fmt: FMT_PRICE },
      ].forEach((it, i) => {
        const cell = row.getCell(i + 1);
        cell.value = it.v;
        styleCell(cell, { font: it.bold ? FONT_BOLD : FONT_BASE, fill, numFmt: it.fmt });
      });
      rowIdx++;
    });

    const stRow = ws.getRow(rowIdx);
    stRow.height = 26;
    [
      { v: "总计", fmt: null },
      { v: { formula: `SUM(B${sStart}:B${sEnd})`, result: p.totals.amount }, fmt: FMT_WAN },
      { v: { formula: `SUM(C${sStart}:C${sEnd})`, result: 1 }, fmt: FMT_PCT },
      { v: { formula: `SUM(D${sStart}:D${sEnd})`, result: p.totals.pieces }, fmt: FMT_PIECES },
      { v: { formula: `SUM(E${sStart}:E${sEnd})`, result: 1 }, fmt: FMT_PCT },
      { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: p.totals.avgPrice }, fmt: FMT_PRICE },
    ].forEach((it, i) => {
      const cell = stRow.getCell(i + 1);
      cell.value = it.v;
      styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: it.fmt });
    });
    rowIdx += 2;

    // 3. Color x Size Cross Pivot Matrix
    if (p.matrix.sizes.length > 0 && p.matrix.rows.length > 0) {
      const unitLabel = metricIsPieces ? "成交件数" : "支付金额(万)";
      const cellFmt = metricIsPieces ? FMT_PIECES : FMT_WAN;
      const mCols = p.matrix.sizes.length + 3;
      rowIdx = addSectionHeader(ws, rowIdx, mCols, `三、颜色 × 尺码交叉透视表（${unitLabel}）`);
      rowIdx = addTableHeader(ws, rowIdx, ["颜色 \\ 尺码", ...p.matrix.sizes, "颜色合计", "颜色占比"]);
      const mxStart = rowIdx;
      const mxEnd = mxStart + p.matrix.rows.length - 1;
      const mxTotRow = mxEnd + 1;
      const sumColIdx = p.matrix.sizes.length + 2;
      const sumColL = colLetter(sumColIdx);
      const lastSizeL = colLetter(p.matrix.sizes.length + 1);

      p.matrix.rows.forEach((mr, idx) => {
        const row = ws.getRow(rowIdx);
        row.height = 24;
        const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
        const c0 = row.getCell(1);
        c0.value = mr.color;
        styleCell(c0, { font: FONT_BOLD, fill });
        mr.cells.forEach((cellData, sIdx) => {
          const cell = row.getCell(2 + sIdx);
          cell.value = Number(metricIsPieces ? cellData.pieces : cellData.amount);
          styleCell(cell, { font: FONT_BASE, fill, numFmt: cellFmt });
        });
        const rSum = row.getCell(sumColIdx);
        rSum.value = { formula: `SUM(B${rowIdx}:${lastSizeL}${rowIdx})`, result: metricIsPieces ? mr.pieces : mr.amount };
        styleCell(rSum, { font: FONT_BOLD, fill, numFmt: cellFmt });
        const rPct = row.getCell(sumColIdx + 1);
        rPct.value = {
          formula: `IF($${sumColL}$${mxTotRow}=0,0,${sumColL}${rowIdx}/$${sumColL}$${mxTotRow})`,
          result: metricIsPieces ? mr.piecesShare : mr.amountShare,
        };
        styleCell(rPct, { font: FONT_BASE, fill, numFmt: FMT_PCT });
        rowIdx++;
      });

      const mxtRow = ws.getRow(rowIdx);
      mxtRow.height = 26;
      const tc0 = mxtRow.getCell(1);
      tc0.value = "尺码合计";
      styleCell(tc0, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL });
      p.matrix.sizes.forEach((sz, sIdx) => {
        const cL = colLetter(2 + sIdx);
        const szObj = p.sizes.find((x) => x.size === sz) || { amount: 0, pieces: 0 };
        const cell = mxtRow.getCell(2 + sIdx);
        cell.value = { formula: `SUM(${cL}${mxStart}:${cL}${mxEnd})`, result: metricIsPieces ? szObj.pieces : szObj.amount };
        styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: cellFmt });
      });
      const grandCell = mxtRow.getCell(sumColIdx);
      grandCell.value = {
        formula: `SUM(${sumColL}${mxStart}:${sumColL}${mxEnd})`,
        result: metricIsPieces ? p.totals.pieces : p.totals.amount,
      };
      styleCell(grandCell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: cellFmt });
      const grandPct = mxtRow.getCell(sumColIdx + 1);
      grandPct.value = { formula: `SUM(${colLetter(sumColIdx + 1)}${mxStart}:${colLetter(sumColIdx + 1)}${mxEnd})`, result: 1 };
      styleCell(grandPct, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: FMT_PCT });
      rowIdx += 2;
    }

    // 4. Monthly Color Trend Pivot (if >= 2 months)
    if (p.monthlyTrend.months.length >= 2) {
      const mList = p.monthlyTrend.months;
      const tCols = mList.length + 3;
      const unitLabel = metricIsPieces ? "成交件数" : "支付金额(万)";
      const cellFmt = metricIsPieces ? FMT_PIECES : FMT_WAN;
      rowIdx = addSectionHeader(ws, rowIdx, tCols, `四、分月颜色趋势透视表（${unitLabel}）`);
      rowIdx = addTableHeader(ws, rowIdx, ["颜色", ...mList, "全期合计", "全期占比"]);
      const trStart = rowIdx;
      const trEnd = trStart + p.monthlyTrend.rows.length - 1;
      const trTotRow = trEnd + 1;
      const sumColIdx = mList.length + 2;
      const sumColL = colLetter(sumColIdx);
      const lastML = colLetter(mList.length + 1);

      p.monthlyTrend.rows.forEach((tr, idx) => {
        const row = ws.getRow(rowIdx);
        row.height = 24;
        const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
        const c0 = row.getCell(1);
        c0.value = tr.color;
        styleCell(c0, { font: FONT_BOLD, fill });
        tr.byMonth.forEach((bm, mIdx) => {
          const cell = row.getCell(2 + mIdx);
          cell.value = Number(metricIsPieces ? bm.pieces : bm.amount);
          styleCell(cell, { font: FONT_BASE, fill, numFmt: cellFmt });
        });
        const rSum = row.getCell(sumColIdx);
        rSum.value = { formula: `SUM(B${rowIdx}:${lastML}${rowIdx})`, result: metricIsPieces ? tr.totalPieces : tr.totalAmount };
        styleCell(rSum, { font: FONT_BOLD, fill, numFmt: cellFmt });
        const rPct = row.getCell(sumColIdx + 1);
        rPct.value = {
          formula: `IF($${sumColL}$${trTotRow}=0,0,${sumColL}${rowIdx}/$${sumColL}$${trTotRow})`,
          result: metricIsPieces ? tr.totalPiecesShare : tr.totalAmountShare,
        };
        styleCell(rPct, { font: FONT_BASE, fill, numFmt: FMT_PCT });
        rowIdx++;
      });

      const trtRow = ws.getRow(rowIdx);
      trtRow.height = 26;
      const tc0 = trtRow.getCell(1);
      tc0.value = "月度合计";
      styleCell(tc0, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL });
      p.monthlyTrend.totals.forEach((mt, mIdx) => {
        const cL = colLetter(2 + mIdx);
        const cell = trtRow.getCell(2 + mIdx);
        cell.value = { formula: `SUM(${cL}${trStart}:${cL}${trEnd})`, result: metricIsPieces ? mt.pieces : mt.amount };
        styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: cellFmt });
      });
      const tGrand = trtRow.getCell(sumColIdx);
      tGrand.value = {
        formula: `SUM(${sumColL}${trStart}:${sumColL}${trEnd})`,
        result: metricIsPieces ? p.totals.pieces : p.totals.amount,
      };
      styleCell(tGrand, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: cellFmt });
      const tPct = trtRow.getCell(sumColIdx + 1);
      tPct.value = { formula: `SUM(${colLetter(sumColIdx + 1)}${trStart}:${colLetter(sumColIdx + 1)}${trEnd})`, result: 1 };
      styleCell(tPct, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: FMT_PCT });
      rowIdx += 2;
    }

    // 5. Shop Breakdown Pivot (if >= 2 shops)
    if (p.shopBreakdown.length >= 2) {
      rowIdx = addSectionHeader(ws, rowIdx, 6, "五、分店铺销售透视表");
      rowIdx = addTableHeader(ws, rowIdx, ["店铺", "支付金额(万)", "金额占比", "成交件数", "件数占比", "均价"]);
      const shStart = rowIdx;
      const shEnd = shStart + p.shopBreakdown.length - 1;
      const shTotRow = shEnd + 1;

      p.shopBreakdown.forEach((sh, idx) => {
        const row = ws.getRow(rowIdx);
        row.height = 24;
        const fill = idx % 2 === 1 ? FILL_ZEBRA : FILL_WHITE;
        [
          { v: sh.shop, fmt: null, bold: true },
          { v: Number(sh.amount), fmt: FMT_WAN },
          { v: { formula: `IF($B$${shTotRow}=0,0,B${rowIdx}/$B$${shTotRow})`, result: sh.amountShare }, fmt: FMT_PCT },
          { v: Number(sh.pieces), fmt: FMT_PIECES },
          { v: { formula: `IF($D$${shTotRow}=0,0,D${rowIdx}/$D$${shTotRow})`, result: sh.piecesShare }, fmt: FMT_PCT },
          { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: sh.avgPrice }, fmt: FMT_PRICE },
        ].forEach((it, i) => {
          const cell = row.getCell(i + 1);
          cell.value = it.v;
          styleCell(cell, { font: it.bold ? FONT_BOLD : FONT_BASE, fill, numFmt: it.fmt });
        });
        rowIdx++;
      });

      const shtRow = ws.getRow(rowIdx);
      shtRow.height = 26;
      [
        { v: "总计", fmt: null },
        { v: { formula: `SUM(B${shStart}:B${shEnd})`, result: p.totals.amount }, fmt: FMT_WAN },
        { v: { formula: `SUM(C${shStart}:C${shEnd})`, result: 1 }, fmt: FMT_PCT },
        { v: { formula: `SUM(D${shStart}:D${shEnd})`, result: p.totals.pieces }, fmt: FMT_PIECES },
        { v: { formula: `SUM(E${shStart}:E${shEnd})`, result: 1 }, fmt: FMT_PCT },
        { v: { formula: `IF(D${rowIdx}=0,0,B${rowIdx}/D${rowIdx})`, result: p.totals.avgPrice }, fmt: FMT_PRICE },
      ].forEach((it, i) => {
        const cell = shtRow.getCell(i + 1);
        cell.value = it.v;
        styleCell(cell, { font: FONT_BOLD, fill: FILL_TOTAL, border: BORDER_TOTAL, numFmt: it.fmt });
      });
    }

    autoFitColumns(ws, 13, 28);
  }

  return await wb.xlsx.writeBuffer();
}
