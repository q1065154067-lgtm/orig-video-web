import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";

const DEFAULT_GROUP = "未分类";
const LEGACY_HISTORY_PATH =
  "./data/sales_history.json";

const KNOWN_PRODUCTS = {
  LC003: { name: "全支撑速充护颈枕LC003", group: "南浔2026秋冬" },
  PM002: { name: "中暖半拉链打底衫PM002", group: "南浔2026秋冬" },
  PM023: { name: "双拉链连帽外套PM023", group: "南浔2026秋冬" },
  PM007: { name: "双拉链圆领外套PM007", group: "南浔2026秋冬" },
  PM006: { name: "高暖半拉链打底衫PM006", group: "南浔2026秋冬" },
  SF027: { name: "亨利领打底衫SF027", group: "南浔2026秋冬" },
  PF004: { name: "白绒服PF004", group: "南浔2026秋冬" },
  UL712: { name: "灯罩帽", group: "防晒/配件" },
  AS722: { name: "喷雾", group: "防晒/配件" },
};

const REQUIRED_HEADERS = ["商品SKU标题", "日期", "用户支付金额", "商品成交件数"];

export function cleanGroup(value) {
  const text = String(value || "").trim();
  return text === "" || text === "未分组" ? DEFAULT_GROUP : text;
}

export function textValue(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim().replace(/^'+/, "");
}

export function parseNumber(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  let text = textValue(value).replace(/[,，￥¥\s]/g, "");
  let mult = 1;
  if (text.endsWith("万")) {
    mult = 10000;
    text = text.slice(0, -1);
  } else if (text.endsWith("亿")) {
    mult = 100000000;
    text = text.slice(0, -1);
  }
  if (text.endsWith("%")) {
    mult /= 100;
    text = text.slice(0, -1);
  }
  const n = Number(text);
  if (Number.isFinite(n)) return n * mult;
  const m = text.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) * mult : 0;
}

export function cleanNumber(value) {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return Number.isInteger(n) ? n : n;
}

export function sizeSortKey(name) {
  const text = String(name || "").trim();
  const norm = text.toUpperCase().replace(/[\s_-]/g, "");
  const order = {
    XXS: 0,
    XS: 1,
    S: 2,
    M: 3,
    L: 4,
    XL: 5,
    XXL: 6,
    "2XL": 6,
    XXXL: 7,
    "3XL": 7,
    "4XL": 8,
    "5XL": 9,
    "6XL": 10,
    F: 50,
    "F码": 50,
    "均码": 50,
    ONESIZE: 50,
    "未标注尺码": 99,
  };
  if (norm in order) return [order[norm], text];
  const m1 = norm.match(/^(\d+)XL$/);
  if (m1) return [4 + Number(m1[1]), text];
  const m2 = norm.match(/^(X+)L$/);
  if (m2) return [4 + m2[1].length, text];
  return [80, text];
}

export function compareSizes(a, b) {
  const ka = sizeSortKey(a);
  const kb = sizeSortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  return ka[1].localeCompare(kb[1], "zh-CN");
}

export function parseDateRange(value) {
  const text = textValue(value).replace(/[.-]/g, "/");
  const matches = [...text.matchAll(/(\d{4})\/(\d{1,2})\/(\d{1,2})/g)];
  if (!matches.length) return ["", ""];
  const parsed = matches.map(
    (m) => `${String(m[1]).padStart(4, "0")}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`
  );
  return [parsed[0], parsed[parsed.length - 1]];
}

export function splitSkuTitle(value) {
  const text = textValue(value);
  if (!text) return ["未标注颜色", "未标注尺码"];
  const labelled = text.split(/\s*[,，;；]?\s*(?:尺码大小|尺码|尺寸)\s*[:：]\s*/);
  const parts = labelled.length > 1 ? [labelled[0], labelled.slice(1).join(" ")] : text.split(/\s*[/／]\s*/);
  const color = parts[0].replace(/^(?:颜色分类|颜色)\s*[:：]\s*/, "").replace(/^[\s/／,，;；]+|[\s/／,，;；]+$/g, "") || "未标注颜色";
  const sizeRaw = parts.length > 1 ? parts.slice(1).join("/").trim() : "未标注尺码";
  const size = sizeRaw.split(/[（(]/)[0].trim() || sizeRaw || "未标注尺码";
  return [color, size];
}

export function displayColorName(value) {
  let text = textValue(value);
  if (!text) return "未标注颜色";
  const multiMarkers = ["+", "＋", "第二件颜色", "第二件", "拍单件", "多件", "两件", "2件", "三件", "3件", "套装", "组合"];
  if (multiMarkers.some((m) => text.includes(m))) return "多件装";
  text = text.replace(/^(?:颜色分类|颜色)\s*[:：]\s*/, "").trim();
  return text || "未标注颜色";
}

export function normalizeRecord(row, code) {
  let [color, embeddedSize] = splitSkuTitle(row.color || "");
  let size = textValue(row.size) || "未标注尺码";
  if (size === "未标注尺码" && embeddedSize !== "未标注尺码") {
    size = embeddedSize;
  }
  if (code === "PM023") {
    color = color.replace(/^【连帽款】\s*/, "");
  }
  if (code === "PM007") {
    color = color.replace(/^【圆领款】\s*/, "");
  }
  return {
    ...row,
    color: displayColorName(color),
    size: size === "F码" ? "F" : size,
  };
}

export function detectShopFromFilename(filename) {
  const name = String(filename || "");
  if (name.includes("女装")) return "品牌女装旗舰店";
  if (name.includes("男装")) return "品牌男装旗舰店";
  if (name.includes("官方旗舰店") || name.includes("官号") || name.includes("官店")) return "品牌官方旗舰店";
  return "未标注店铺";
}

export function detectCodeFromFilename(filename, existingCodes = [], productsMap = {}) {
  const raw = String(filename || "");
  const name = raw.toUpperCase();
  const sortedCodes = [...existingCodes].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const c of sortedCodes) {
    if (name.includes(c.toUpperCase())) return c;
  }
  const m = name.match(/\b([A-Z]{2}\d{3})\b/) || name.match(/([A-Z]{2}\d{3})/);
  if (m) return m[1];

  // 中文品名/简称自动映射（按具体程度优先匹配）
  const aliasRules = [
    [["高暖半拉链"], "PM006"],
    [["圆领"], "PM007"],
    [["半拉链"], "PM002"],
    [["连帽双拉链", "双开拉链", "双拉链", "连帽"], "PM023"],
    [["护颈枕", "充气枕", "颈枕", "枕头"], "LC003"],
    [["亨利领"], "SF027"],
    [["白绒服"], "PF004"],
    [["灯罩帽", "灯罩"], "UL712"],
    [["喷雾"], "AS722"],
  ];
  for (const [keywords, code] of aliasRules) {
    if (keywords.some((kw) => raw.includes(kw))) return code;
  }

  // 兜底：匹配历史库里已有商品的中文名称
  for (const [code, prod] of Object.entries(productsMap || {})) {
    const prodName = String(prod?.name || "").trim();
    if (prodName.length >= 2 && raw.includes(prodName)) return code;
  }
  return "";
}

export function parseSalesWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const records = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    let headerIdx = -1;
    let headers = [];
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const vals = (rows[i] || []).map(textValue);
      if (REQUIRED_HEADERS.every((h) => vals.includes(h))) {
        headerIdx = i;
        headers = vals;
        break;
      }
    }
    if (headerIdx < 0) continue;
    const col = Object.fromEntries(headers.map((h, i) => [h, i]));
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const title = r[col["商品SKU标题"]];
      if (!textValue(title)) continue;
      const [color, size] = splitSkuTitle(title);
      const [start, end] = parseDateRange(r[col["日期"]]);
      if (!start) continue;
      records.push({
        color,
        size,
        sku_id: col["商品SKU编号"] !== undefined ? textValue(r[col["商品SKU编号"]]) : "",
        start,
        end,
        amount: cleanNumber(parseNumber(r[col["用户支付金额"]])),
        orders: col["商品成交订单数"] !== undefined ? cleanNumber(parseNumber(r[col["商品成交订单数"]])) : 0,
        buyers: col["商品成交人数"] !== undefined ? cleanNumber(parseNumber(r[col["商品成交人数"]])) : 0,
        pieces: cleanNumber(parseNumber(r[col["商品成交件数"]])),
      });
    }
  }
  if (!records.length) {
    throw new Error("未在表格中识别到有效 SKU 销售数据（需包含：商品SKU标题、日期、用户支付金额、商品成交件数）。");
  }
  return records;
}

export class SalesColorStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dataFile = path.join(dataDir, "sales_history.json");
    this.store = this.load();
  }

  load() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    let data = { groups: [DEFAULT_GROUP], products: {} };
    if (fs.existsSync(this.dataFile)) {
      try {
        data = JSON.parse(fs.readFileSync(this.dataFile, "utf8"));
      } catch {
        data = { groups: [DEFAULT_GROUP], products: {} };
      }
    }
    this.store = data;
    this.normalize();
    return this.store;
  }

  normalize() {
    this.store.products ||= {};
    const groupSet = new Set([DEFAULT_GROUP, ...(this.store.groups || []).map(cleanGroup)]);
    for (const [code, prod] of Object.entries(this.store.products)) {
      prod.code = code;
      prod.name ||= KNOWN_PRODUCTS[code]?.name || "";
      prod.group = cleanGroup(prod.group);
      prod.batches ||= [];
      for (const b of prod.batches) {
        if (!b.shop) b.shop = detectShopFromFilename(b.filename);
      }
      groupSet.add(prod.group);
    }
    this.store.groups = [...groupSet].sort((a, b) => a.localeCompare(b, "zh-CN"));
  }

  save() {
    this.normalize();
    const tmp = this.dataFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.store, null, 2), "utf8");
    fs.renameSync(tmp, this.dataFile);
  }

  getState() {
    this.normalize();
    const years = new Set();
    const months = new Set();
    const quarters = new Set();
    const weeks = new Set();
    const days = new Set();
    const shops = new Set();
    const products = [];

    for (const [code, prod] of Object.entries(this.store.products)) {
      let totalRecords = 0;
      const pMonths = new Set();
      for (const b of prod.batches) {
        if (b.shop) shops.add(b.shop);
        for (const r of b.records || []) {
          totalRecords++;
          if (r.end && r.end.length >= 7) {
            const y = r.end.slice(0, 4);
            const m = r.end.slice(0, 7);
            years.add(y);
            months.add(m);
            pMonths.add(m);
            const q = `${y}-Q${Math.ceil(Number(m.slice(5, 7)) / 3)}`;
            quarters.add(q);
          }
          if (r.start && r.end) {
            if (r.start === r.end) {
              days.add(r.end);
            } else {
              weeks.add(`${r.start}~${r.end}`);
            }
          }
        }
      }
      products.push({
        code,
        name: prod.name || "",
        group: prod.group,
        archived: Boolean(prod.archived),
        batchCount: prod.batches.length,
        recordCount: totalRecords,
        months: [...pMonths].sort().reverse(),
        batches: prod.batches.map((b) => ({
          id: b.id,
          filename: b.filename,
          shop: b.shop || "未标注店铺",
          imported_at: b.imported_at || "",
          rowCount: (b.records || []).length,
        })),
      });
    }

    products.sort((a, b) => a.code.localeCompare(b.code, "zh-CN"));
    return {
      groups: this.store.groups,
      products,
      years: [...years].sort().reverse(),
      months: [...months].sort().reverse(),
      quarters: [...quarters].sort().reverse(),
      weeks: [...weeks].sort().reverse(),
      days: [...days].sort().reverse(),
      shops: [...shops].sort((a, b) => a.localeCompare(b, "zh-CN")),
    };
  }

  upsertProduct({ code, name, group }) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) throw new Error("货号不能为空");
    const g = cleanGroup(group || KNOWN_PRODUCTS[cleanCode]?.group || DEFAULT_GROUP);
    const existing = this.store.products[cleanCode];
    if (existing) {
      if (name !== undefined) existing.name = String(name).trim();
      if (group !== undefined) existing.group = g;
    } else {
      this.store.products[cleanCode] = {
        code: cleanCode,
        name: String(name || KNOWN_PRODUCTS[cleanCode]?.name || "").trim(),
        group: g,
        batches: [],
      };
    }
    this.save();
    return this.store.products[cleanCode];
  }

  deleteBatch(code, batchId) {
    const prod = this.store.products[code];
    if (!prod) return false;
    const before = prod.batches.length;
    prod.batches = prod.batches.filter((b) => b.id !== batchId);
    if (prod.batches.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  deleteProduct(code) {
    if (!this.store.products[code]) return false;
    delete this.store.products[code];
    this.save();
    return true;
  }

  setArchived(code, archived) {
    const prod = this.store.products[code];
    if (!prod) return false;
    prod.archived = Boolean(archived);
    this.save();
    return true;
  }

  clearAll() {
    this.store = { groups: [DEFAULT_GROUP], products: {} };
    this.save();
    return true;
  }

  addGroup(name) {
    const g = cleanGroup(name);
    if (!this.store.groups.includes(g)) {
      this.store.groups.push(g);
      this.save();
    }
    return this.store.groups;
  }

  importFiles(files, options = {}) {
    const existingCodes = Object.keys(this.store.products);
    const results = [];
    let importedCount = 0;
    let skippedDupCount = 0;
    let errorCount = 0;

    for (const file of files) {
      const filename = file.filename || "upload.xlsx";
      try {
        const hash = crypto.createHash("sha256").update(file.buffer).digest("hex");
        const detectedCode = (
          options.code ||
          detectCodeFromFilename(filename, existingCodes, this.store.products) ||
          ""
        ).toUpperCase();
        if (!detectedCode) {
          errorCount++;
          results.push({ filename, status: "error", message: "无法从文件名识别货号，请在导入时手动指定货号" });
          continue;
        }
        const shop = options.shop || detectShopFromFilename(filename);
        const existingProd = this.store.products[detectedCode];
        const group = cleanGroup(
          options.group || existingProd?.group || KNOWN_PRODUCTS[detectedCode]?.group || "南浔2026秋冬"
        );
        const prod = this.upsertProduct({
          code: detectedCode,
          name: existingProd?.name || KNOWN_PRODUCTS[detectedCode]?.name || "",
          group,
        });

        if (prod.batches.some((b) => b.hash === hash)) {
          skippedDupCount++;
          results.push({ filename, code: detectedCode, shop, status: "duplicate", message: "内容完全相同，已自动去重跳过" });
          continue;
        }

        const records = parseSalesWorkbook(file.buffer);
        const dates = records.map((r) => r.end).filter(Boolean).sort();
        prod.batches.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          filename,
          shop,
          hash,
          imported_at: new Date().toISOString(),
          records,
        });
        importedCount++;
        results.push({
          filename,
          code: detectedCode,
          shop,
          group: prod.group,
          status: "imported",
          rowCount: records.length,
          period: dates.length ? `${records[0].start} ~ ${dates[dates.length - 1]}` : "",
        });
      } catch (err) {
        errorCount++;
        results.push({ filename, status: "error", message: err.message });
      }
    }

    this.save();
    return { importedCount, skippedDupCount, errorCount, results };
  }

  buildSummary({ group = "ALL", codes = [], periodType = "month", period = "", months = [], shop = "ALL", metric = "amount" }) {
    this.normalize();
    const selectedCodes =
      codes && codes.length
        ? codes.filter((c) => this.store.products[c])
        : Object.keys(this.store.products)
            .filter((c) => group === "ALL" || this.store.products[c].group === group)
            .sort((a, b) => a.localeCompare(b, "zh-CN"));

    const matchRecord = (r, latest7Window) => {
      const m = (r.end || "").slice(0, 7);
      const y = (r.end || "").slice(0, 4);
      if (periodType === "all") return true;
      if (periodType === "year") return y === period;
      if (periodType === "month") return m === period;
      if (periodType === "months") return months.includes(m);
      if (periodType === "quarter") {
        if (!m || m.length < 7) return false;
        const q = `${y}-Q${Math.ceil(Number(m.slice(5, 7)) / 3)}`;
        return q === period;
      }
      if (periodType === "day") {
        return r.start === period && r.end === period;
      }
      if (periodType === "week") {
        if (period === "__latest7__" && latest7Window) {
          return r.end >= latest7Window.start && r.end <= latest7Window.end;
        }
        return `${r.start}~${r.end}` === period;
      }
      return true;
    };

    const productSummaries = [];
    const allMonthsSet = new Set();
    let grandAmount = 0;
    let grandPieces = 0;
    let grandOrders = 0;

    for (const code of selectedCodes) {
      const prod = this.store.products[code];
      const batches = prod.batches.filter((b) => shop === "ALL" || (b.shop || "未标注店铺") === shop);
      const allRecs = batches.flatMap((b) => (b.records || []).map((r) => ({ ...r, _shop: b.shop || "未标注店铺" })));

      let latest7Window = null;
      if (periodType === "week" && period === "__latest7__" && allRecs.length) {
        const maxEnd = allRecs.map((r) => r.end).filter(Boolean).sort().pop();
        if (maxEnd) {
          const d = new Date(maxEnd + "T00:00:00Z");
          d.setUTCDate(d.getUTCDate() - 6);
          latest7Window = { start: d.toISOString().slice(0, 10), end: maxEnd };
        }
      }

      const filtered = allRecs.filter((r) => matchRecord(r, latest7Window));
      if (!filtered.length) continue;

      const colorMap = new Map();
      const sizeMap = new Map();
      const matrixMap = new Map(); // color -> Map(size -> {amount, pieces})
      const monthMap = new Map(); // month -> { amount, pieces, colors: Map(color -> {amount, pieces}) }
      const shopMap = new Map(); // shop -> { amount, pieces, orders }

      let totalAmount = 0;
      let totalPieces = 0;
      let totalOrders = 0;

      for (const raw of filtered) {
        const rec = normalizeRecord(raw, code);
        const amt = Number(rec.amount) || 0;
        const pcs = Number(rec.pieces) || 0;
        const ord = Number(rec.orders) || 0;
        const m = (rec.end || "").slice(0, 7);
        const sh = raw._shop || "未标注店铺";

        totalAmount += amt;
        totalPieces += pcs;
        totalOrders += ord;

        // Color
        if (!colorMap.has(rec.color)) colorMap.set(rec.color, { color: rec.color, amount: 0, pieces: 0, orders: 0 });
        const cEntry = colorMap.get(rec.color);
        cEntry.amount += amt;
        cEntry.pieces += pcs;
        cEntry.orders += ord;

        // Size
        if (!sizeMap.has(rec.size)) sizeMap.set(rec.size, { size: rec.size, amount: 0, pieces: 0, orders: 0 });
        const sEntry = sizeMap.get(rec.size);
        sEntry.amount += amt;
        sEntry.pieces += pcs;
        sEntry.orders += ord;

        // Matrix
        if (!matrixMap.has(rec.color)) matrixMap.set(rec.color, new Map());
        const mRow = matrixMap.get(rec.color);
        if (!mRow.has(rec.size)) mRow.set(rec.size, { amount: 0, pieces: 0 });
        mRow.get(rec.size).amount += amt;
        mRow.get(rec.size).pieces += pcs;

        // Month
        if (m) {
          allMonthsSet.add(m);
          if (!monthMap.has(m)) monthMap.set(m, { month: m, amount: 0, pieces: 0, colors: new Map() });
          const mo = monthMap.get(m);
          mo.amount += amt;
          mo.pieces += pcs;
          if (!mo.colors.has(rec.color)) mo.colors.set(rec.color, { amount: 0, pieces: 0 });
          mo.colors.get(rec.color).amount += amt;
          mo.colors.get(rec.color).pieces += pcs;
        }

        // Shop
        if (!shopMap.has(sh)) shopMap.set(sh, { shop: sh, amount: 0, pieces: 0, orders: 0 });
        const shEntry = shopMap.get(sh);
        shEntry.amount += amt;
        shEntry.pieces += pcs;
        shEntry.orders += ord;
      }

      const sortByMetric = (a, b) => (metric === "pieces" ? b.pieces - a.pieces : b.amount - a.amount);

      const colors = [...colorMap.values()]
        .map((c) => ({
          color: c.color,
          amount: cleanNumber(c.amount),
          amountShare: totalAmount > 0 ? c.amount / totalAmount : 0,
          pieces: cleanNumber(c.pieces),
          piecesShare: totalPieces > 0 ? c.pieces / totalPieces : 0,
          orders: cleanNumber(c.orders),
          avgPrice: c.pieces > 0 ? cleanNumber(c.amount / c.pieces) : 0,
        }))
        .sort(sortByMetric);

      const sizes = [...sizeMap.values()]
        .map((s) => ({
          size: s.size,
          amount: cleanNumber(s.amount),
          amountShare: totalAmount > 0 ? s.amount / totalAmount : 0,
          pieces: cleanNumber(s.pieces),
          piecesShare: totalPieces > 0 ? s.pieces / totalPieces : 0,
          orders: cleanNumber(s.orders),
          avgPrice: s.pieces > 0 ? cleanNumber(s.amount / s.pieces) : 0,
        }))
        .sort((a, b) => compareSizes(a.size, b.size));

      const sortedSizeNames = sizes.map((s) => s.size);
      const matrix = {
        sizes: sortedSizeNames,
        rows: colors.map((c) => {
          const mRow = matrixMap.get(c.color) || new Map();
          const cells = sortedSizeNames.map((sz) => {
            const cell = mRow.get(sz) || { amount: 0, pieces: 0 };
            return { amount: cleanNumber(cell.amount), pieces: cleanNumber(cell.pieces) };
          });
          return { color: c.color, amount: c.amount, pieces: c.pieces, amountShare: c.amountShare, piecesShare: c.piecesShare, cells };
        }),
      };

      const sortedMonths = [...monthMap.keys()].sort();
      const monthlyTrend = {
        months: sortedMonths,
        totals: sortedMonths.map((m) => ({
          month: m,
          amount: cleanNumber(monthMap.get(m).amount),
          pieces: cleanNumber(monthMap.get(m).pieces),
        })),
        rows: colors.map((c) => ({
          color: c.color,
          totalAmount: c.amount,
          totalPieces: c.pieces,
          totalAmountShare: c.amountShare,
          totalPiecesShare: c.piecesShare,
          byMonth: sortedMonths.map((m) => {
            const mo = monthMap.get(m);
            const mc = mo.colors.get(c.color) || { amount: 0, pieces: 0 };
            return {
              month: m,
              amount: cleanNumber(mc.amount),
              amountShare: mo.amount > 0 ? mc.amount / mo.amount : 0,
              pieces: cleanNumber(mc.pieces),
              piecesShare: mo.pieces > 0 ? mc.pieces / mo.pieces : 0,
            };
          }),
        })),
      };

      const shopBreakdown = [...shopMap.values()]
        .map((s) => ({
          shop: s.shop,
          amount: cleanNumber(s.amount),
          amountShare: totalAmount > 0 ? s.amount / totalAmount : 0,
          pieces: cleanNumber(s.pieces),
          piecesShare: totalPieces > 0 ? s.pieces / totalPieces : 0,
          orders: cleanNumber(s.orders),
          avgPrice: s.pieces > 0 ? cleanNumber(s.amount / s.pieces) : 0,
        }))
        .sort(sortByMetric);

      grandAmount += totalAmount;
      grandPieces += totalPieces;
      grandOrders += totalOrders;

      const topColor = colors[0] || { color: "-", amountShare: 0, piecesShare: 0 };
      const topSize = [...sizes].sort(sortByMetric)[0] || { size: "-", amountShare: 0, piecesShare: 0 };

      productSummaries.push({
        code,
        name: prod.name || "",
        group: prod.group,
        totals: {
          amount: cleanNumber(totalAmount),
          pieces: cleanNumber(totalPieces),
          orders: cleanNumber(totalOrders),
          avgPrice: totalPieces > 0 ? cleanNumber(totalAmount / totalPieces) : 0,
          colorCount: colors.length,
          sizeCount: sizes.length,
        },
        topColor,
        topSize,
        colors,
        sizes,
        matrix,
        monthlyTrend,
        shopBreakdown,
      });
    }

    productSummaries.sort((a, b) =>
      metric === "pieces" ? b.totals.pieces - a.totals.pieces : b.totals.amount - a.totals.amount
    );

    const periodLabel =
      periodType === "all"
        ? "全部历史周期"
        : periodType === "year"
        ? `${period} 年度`
        : periodType === "quarter"
        ? `${period} 季度`
        : periodType === "month"
        ? `${period} 月度`
        : periodType === "months"
        ? `多月合计（${months.sort().join("、")}）`
        : periodType === "day"
        ? `${period} 日度`
        : period === "__latest7__"
        ? "最新数据近7天（周度）"
        : `${period} 周度`;

    // 额外计算选中货号的全历史月度走势（不受当前单月筛选限制，方便领导一眼看同一品的跨月走势）
    const histMonthsSet = new Set();
    const productHistorySeries = [];
    for (const p of productSummaries) {
      const prod = this.store.products[p.code];
      if (!prod) continue;
      const byM = new Map();
      for (const b of prod.batches || []) {
        if (shop && shop !== "ALL" && (b.shop || "未标注店铺") !== shop) continue;
        for (const r of b.records || []) {
          const m = (r.end || "").slice(0, 7);
          if (!m) continue;
          histMonthsSet.add(m);
          const cur = byM.get(m) || { amount: 0, pieces: 0 };
          cur.amount += Number(r.amount || 0);
          cur.pieces += Number(r.pieces || 0);
          byM.set(m, cur);
        }
      }
      p.fullMonthlySeries = [...byM.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([month, v]) => ({ month, amount: cleanNumber(v.amount), pieces: cleanNumber(v.pieces) }));
      productHistorySeries.push({ code: p.code, name: p.name || p.code, series: p.fullMonthlySeries });
    }
    const historyMonths = [...histMonthsSet].sort();

    return {
      meta: {
        group,
        shop: shop === "ALL" ? "全部店铺" : shop,
        periodType,
        period,
        periodLabel,
        metric,
        generatedAt: new Date().toISOString().slice(0, 10),
        allMonths: [...allMonthsSet].sort(),
        historyMonths,
      },
      grandTotals: {
        productCount: productSummaries.length,
        amount: cleanNumber(grandAmount),
        pieces: cleanNumber(grandPieces),
        orders: cleanNumber(grandOrders),
        avgPrice: grandPieces > 0 ? cleanNumber(grandAmount / grandPieces) : 0,
      },
      historyTrend: {
        months: historyMonths,
        series: productHistorySeries,
      },
      products: productSummaries,
    };
  }
}
