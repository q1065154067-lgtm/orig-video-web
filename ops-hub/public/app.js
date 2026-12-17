const state = {
  data: null,
  shop: "ALL",
  periodType: "month",
  period: "",
  multiMonths: [],
  metric: "amount",
  selectedCodes: new Set(),
  showArchived: false,
  lastSummary: null,
  activeDetailTab: "", // product code OR "__PK__"
  pkCodeA: "",
  pkCodeB: "",
  showTailColors: false,
};

const $ = (id) => document.getElementById(id);
const PALETTE = ["#2563eb", "#d97706", "#10b981", "#8b5cf6", "#ec4899", "#0ea5e9", "#ef4444", "#14b8a6"];

function getColorSwatch(name) {
  const s = String(name || "");
  if (s.includes("黑")) return "#1e293b";
  if (s.includes("红糖") || s.includes("棕") || s.includes("咖") || s.includes("栗")) return "#8b5a2b";
  if (s.includes("灰") || s.includes("银")) return "#64748b";
  if (s.includes("紫") || s.includes("葡")) return "#7c3aed";
  if (s.includes("白") || s.includes("米") || s.includes("杏") || s.includes("奶")) return "#e7e2d5";
  if (s.includes("蓝") || s.includes("青")) return "#3b82f6";
  if (s.includes("绿") || s.includes("松")) return "#16a34a";
  if (s.includes("粉") || s.includes("桃") || s.includes("樱")) return "#ec4899";
  if (s.includes("红") || s.includes("酒")) return "#dc2626";
  if (s.includes("黄") || s.includes("金")) return "#eab308";
  return "#3b82f6";
}

function fmtWan(val) {
  return `${((Number(val) || 0) / 10000).toFixed(1)}万`;
}
function fmtPieces(val) {
  const n = Math.round(Number(val) || 0);
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : n.toLocaleString("zh-CN");
}
function fmtPct(ratio) {
  return `${((Number(ratio) || 0) * 100).toFixed(1)}%`;
}
function fmtPrice(val) {
  return (Number(val) || 0).toFixed(0);
}

function showFeedback(msg, isError = false) {
  const el = $("importFeedback");
  el.textContent = msg;
  el.className = `feedback ${isError ? "err" : ""}`;
  el.classList.remove("hidden");
}

async function copyTableElement(tableEl, label) {
  if (!tableEl) return;
  const rows = [...tableEl.querySelectorAll("tr")];
  const tsv = rows
    .map((tr) => [...tr.querySelectorAll("th,td")].map((td) => td.innerText.replace(/\s+/g, " ").trim()).join("\t"))
    .join("\n");
  try {
    if (window.ClipboardItem) {
      const htmlBlob = new Blob([tableEl.outerHTML], { type: "text/html" });
      const textBlob = new Blob([tsv], { type: "text/plain" });
      await navigator.clipboard.write([new ClipboardItem({ "text/html": htmlBlob, "text/plain": textBlob })]);
    } else {
      await navigator.clipboard.writeText(tsv);
    }
    showFeedback(`已复制「${label}」到剪贴板，去 Excel / 钉钉表格直接粘贴即可对齐！`);
  } catch {
    await navigator.clipboard.writeText(tsv).catch(() => {});
    showFeedback(`已复制「${label}」（制表符格式）到剪贴板！`);
  }
}

// 零外部依赖：将指定卡片/表格渲染为高清 PNG 并直接复制到剪贴板（同时支持兜底下载）
window.copyElementAsImage = copyElementAsImage;
async function copyElementAsImage(el, filenameBase = "运营数据看板") {
  if (!el) return;
  showFeedback(`正在生成「${filenameBase}」高清图片...`);
  try {
    const rect = el.getBoundingClientRect();
    const width = Math.ceil(rect.width);
    const height = Math.ceil(rect.height);
    const clone = el.cloneNode(true);
    // 隐藏截图里不需要的按钮
    clone.querySelectorAll("button").forEach((b) => b.remove());
    // 内联计算样式（轻量关键样式 + 整份 style.css 嵌入 SVG）
    const cssText = [...document.styleSheets]
      .map((s) => {
        try {
          return [...s.cssRules].map((r) => r.cssText).join("\n");
        } catch {
          return "";
        }
      })
      .join("\n");
    const svgXml = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <foreignObject width="100%" height="100%">
          <div xmlns="http://www.w3.org/1999/xhtml" style="background:#ffffff;padding:16px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;">
            <style>${cssText}</style>
            ${clone.outerHTML}
          </div>
        </foreignObject>
      </svg>`;
    const svgBlob = new Blob([svgXml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = url;
    });
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);

    const pngBlob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      showFeedback(`已将「${filenameBase}」复制为高清 PNG 图片，去钉钉 / 微信 / PPT 直接 Cmd+V 粘贴！`);
    } else {
      const dlUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement("a");
      a.href = dlUrl;
      a.download = `${filenameBase}.png`;
      a.click();
      URL.revokeObjectURL(dlUrl);
      showFeedback(`已下载高清图片「${filenameBase}.png」！`);
    }
  } catch (err) {
    showFeedback(`生成图片失败：${err.message}`, true);
  }
}

// Sidebar tab switching
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    $(`tab-${btn.dataset.tab}`)?.classList.add("active");
  });
});

async function fetchState(preserveSelection = true) {
  const res = await fetch("api/sales-color/state").then((r) => r.json());
  if (!res.ok) throw new Error(res.error || "加载状态失败");
  state.data = res.data;

  if (!preserveSelection || !state.period) {
    if (state.data.months.length) {
      state.periodType = "month";
      state.period = state.data.months[0];
      state.multiMonths = state.data.months.slice(0, 3);
    } else {
      state.periodType = "all";
      state.period = "ALL";
    }
  }

  if (!preserveSelection || state.selectedCodes.size === 0) {
    syncVisibleCodeSelection();
  } else {
    const valid = new Set(getVisibleProducts().map((p) => p.code));
    state.selectedCodes = new Set([...state.selectedCodes].filter((c) => valid.has(c)));
    if (state.selectedCodes.size === 0) syncVisibleCodeSelection();
  }

  renderControls();
  await refreshSummary();
}

function getAllProducts() {
  return state.data?.products || [];
}
function getVisibleProducts() {
  const all = getAllProducts();
  return state.showArchived ? all : all.filter((p) => !p.archived);
}
function syncVisibleCodeSelection() {
  state.selectedCodes = new Set(getVisibleProducts().map((p) => p.code));
}

function renderControls() {
  const shops = ["ALL", ...(state.data.shops || [])];
  $("filterShop").innerHTML = shops
    .map((s) => `<option value="${s}">${s === "ALL" ? "全部店铺" : s}</option>`)
    .join("");
  $("filterShop").value = shops.includes(state.shop) ? state.shop : "ALL";
  state.shop = $("filterShop").value;

  const archivedCount = getAllProducts().filter((p) => p.archived).length;
  $("toggleShowArchivedBtn").textContent = state.showArchived
    ? `收起已隐藏 (${archivedCount})`
    : `显示已隐藏 (${archivedCount})`;

  renderPeriodControls();
  renderCodeChips();
  renderManageList();
}

function renderPeriodControls() {
  document.querySelectorAll("#periodTypeGroup button").forEach((b) => {
    b.classList.toggle("active", b.dataset.type === state.periodType);
  });

  const singleWrap = $("singlePeriodWrap");
  const multiWrap = $("multiMonthsWrap");
  const sel = $("filterPeriod");

  if (state.periodType === "all") {
    singleWrap.classList.add("hidden");
    multiWrap.classList.add("hidden");
    state.period = "ALL";
    return;
  }

  if (state.periodType === "months") {
    singleWrap.classList.add("hidden");
    multiWrap.classList.remove("hidden");
    const ms = state.data.months || [];
    if (!state.multiMonths.length) state.multiMonths = ms.slice(0, 3);
    $("multiMonthsList").innerHTML = ms
      .map(
        (m) =>
          `<button class="chip ${state.multiMonths.includes(m) ? "active" : ""}" data-m="${m}">${m}</button>`
      )
      .join("");
    $("multiMonthsList")
      .querySelectorAll("button")
      .forEach((b) => {
        b.addEventListener("click", () => {
          const m = b.dataset.m;
          if (state.multiMonths.includes(m)) state.multiMonths = state.multiMonths.filter((x) => x !== m);
          else state.multiMonths.push(m);
          renderPeriodControls();
          refreshSummary();
        });
      });
    return;
  }

  multiWrap.classList.add("hidden");
  singleWrap.classList.remove("hidden");
  let opts = [];
  if (state.periodType === "day") {
    opts = state.data.days.length
      ? state.data.days.map((d) => ({ v: d, label: `${d}（单日）` }))
      : [{ v: "", label: "暂无单日明细数据" }];
  } else if (state.periodType === "week") {
    opts = [{ v: "__latest7__", label: "最新数据近7天" }, ...state.data.weeks.map((w) => ({ v: w, label: w }))];
  } else if (state.periodType === "month") {
    opts = state.data.months.map((m) => ({ v: m, label: `${m} 月度` }));
  } else if (state.periodType === "quarter") {
    opts = state.data.quarters.map((q) => ({ v: q, label: `${q} 季度` }));
  } else if (state.periodType === "year") {
    opts = state.data.years.map((y) => ({ v: y, label: `${y} 年度` }));
  }
  sel.innerHTML = opts.map((o) => `<option value="${o.v}">${o.label}</option>`).join("");
  if (opts.some((o) => o.v === state.period)) sel.value = state.period;
  else if (opts.length) {
    state.period = opts[0].v;
    sel.value = state.period;
  }
}

function renderCodeChips() {
  const prods = getVisibleProducts();
  $("codeChips").innerHTML = prods
    .map(
      (p) =>
        `<span class="chip-wrap ${state.selectedCodes.has(p.code) ? "active" : ""} ${p.archived ? "archived" : ""}" title="${p.name || p.code}">
          <button class="chip-main" data-code="${p.code}">${p.code}${p.archived ? "·隐" : ""}</button>
          <button class="chip-hide" data-quick-archive="${p.code}|${p.archived ? "0" : "1"}" title="${p.archived ? "取消隐藏（恢复到在推货号）" : "暂时隐藏该货号（不删数据）"}">${p.archived ? "↺" : "×"}</button>
        </span>`
    )
    .join("");
  $("codeChips")
    .querySelectorAll("[data-code]")
    .forEach((b) => {
      b.addEventListener("click", () => {
        const c = b.dataset.code;
        if (state.selectedCodes.has(c)) state.selectedCodes.delete(c);
        else state.selectedCodes.add(c);
        renderCodeChips();
        refreshSummary();
      });
    });
  $("codeChips")
    .querySelectorAll("[data-quick-archive]")
    .forEach((b) => {
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        const [code, flag] = b.dataset.quickArchive.split("|");
        const archived = flag === "1";
        await fetch("api/sales-color/archive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, archived }),
        });
        if (archived) state.selectedCodes.delete(code);
        else state.selectedCodes.add(code);
        showFeedback(archived ? `已暂时隐藏货号 ${code}（数据已保留，点右侧「显示已隐藏」随时恢复）。` : `已恢复货号 ${code} 显示！`);
        await fetchState(true);
      });
    });
}

function renderManageList() {
  const prods = getAllProducts();
  $("manageList").innerHTML = prods
    .map(
      (p) => `
      <div class="manage-item" style="${p.archived ? "opacity:0.72;background:#f8fafc" : ""}">
        <div class="manage-item-head">
          <div><strong>${p.code}</strong> <span style="color:#64748b;font-size:12px">${p.name || ""}</span></div>
          <div style="display:flex;gap:6px;align-items:center">
            <button class="chip-action" data-archive-prod="${p.code}|${p.archived ? "0" : "1"}">${p.archived ? "恢复显示" : "暂时隐藏"}</button>
            <button class="btn-danger-link" data-del-prod="${p.code}">删货号</button>
          </div>
        </div>
        <div style="font-size:12px;color:#64748b">共 ${p.batchCount} 份表格 · ${p.recordCount} 条 SKU 明细 · 月份：${(p.months || []).join(", ") || "-"}</div>
        <ul class="batch-list">
          ${p.batches
            .map(
              (b) => `
            <li>
              <span class="batch-name" title="${b.filename}">${b.filename}</span>
              <span>
                <span style="color:#64748b">${b.rowCount}行</span>
                <button class="btn-danger-link" data-del-batch="${p.code}|${b.id}">删</button>
              </span>
            </li>`
            )
            .join("")}
        </ul>
      </div>`
    )
    .join("");

  $("manageList")
    .querySelectorAll("[data-archive-prod]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const [code, flag] = btn.dataset.archiveProd.split("|");
        const archived = flag === "1";
        await fetch("api/sales-color/archive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, archived }),
        });
        if (archived) state.selectedCodes.delete(code);
        else state.selectedCodes.add(code);
        await fetchState(true);
      });
    });

  $("manageList")
    .querySelectorAll("[data-del-prod]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = btn.dataset.delProd;
        if (!confirm(`确认永久删除货号 ${code} 及其全部导入数据？如果只是暂时不用，建议点「暂时隐藏」。`)) return;
        await fetch(`api/sales-color/product?code=${encodeURIComponent(code)}`, { method: "DELETE" });
        await fetchState(false);
      });
    });

  $("manageList")
    .querySelectorAll("[data-del-batch]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const [code, batchId] = btn.dataset.delBatch.split("|");
        if (!confirm(`确认删除该数据表？`)) return;
        await fetch(
          `api/sales-color/batch?code=${encodeURIComponent(code)}&batchId=${encodeURIComponent(batchId)}`,
          { method: "DELETE" }
        );
        await fetchState(true);
      });
    });
}

function getQueryPayload() {
  return {
    group: "ALL",
    codes: [...state.selectedCodes],
    periodType: state.periodType,
    period: state.period,
    months: state.multiMonths,
    shop: state.shop,
    metric: state.metric,
  };
}

async function refreshSummary() {
  const res = await fetch("api/sales-color/summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(getQueryPayload()),
  }).then((r) => r.json());
  if (!res.ok) return;
  state.lastSummary = res.data;
  renderSummary(res.data);
}

function shareCellHtml(ratio) {
  const w = Math.min(100, Math.max(0, (Number(ratio) || 0) * 100));
  return `<span class="share-bar-cell"><span class="share-bar-bg"><span class="share-bar-fill" style="width:${w.toFixed(1)}%"></span></span><span>${fmtPct(ratio)}</span></span>`;
}

// 高清 SVG：跨月多货号走势折线图（复用于顶部大屏 & 双品 PK 对比）
function renderMultiLineSvg(months, seriesList, isPieces, colors = PALETTE) {
  if (!months.length || !seriesList.length) {
    return `<div style="padding:36px 0;text-align:center;color:#94a3b8;font-size:13px">暂无跨月数据</div>`;
  }
  const W = 560, H = 220, padL = 52, padR = 24, padT = 22, padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  let maxVal = 1;
  for (const s of seriesList) {
    for (const pt of s.series) {
      const v = isPieces ? pt.pieces : pt.amount;
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal *= 1.18;

  const xPos = (i) => (months.length === 1 ? padL + plotW / 2 : padL + (i / (months.length - 1)) * plotW);
  const yPos = (v) => padT + plotH - (v / maxVal) * plotH;

  let grid = "";
  for (let g = 0; g <= 4; g++) {
    const val = (maxVal * g) / 4;
    const y = yPos(val);
    grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3,3"/>`;
    grid += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#64748b">${isPieces ? fmtPieces(val) : fmtWan(val)}</text>`;
  }

  let xLabels = "";
  months.forEach((m, i) => {
    xLabels += `<text x="${xPos(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="#475569">${m.slice(2)}</text>`;
  });

  let paths = "";
  seriesList.forEach((s, idx) => {
    const color = colors[idx % colors.length];
    const map = new Map(s.series.map((pt) => [pt.month, isPieces ? pt.pieces : pt.amount]));
    const pts = months.map((m, i) => ({ m, x: xPos(i), y: yPos(map.get(m) || 0), v: map.get(m) || 0 }));
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    paths += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p) => {
      if (p.v > 0) {
        paths += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" fill="#fff" stroke="${color}" stroke-width="2.2"><title>${s.code} ${p.m}: ${isPieces ? fmtPieces(p.v) : fmtWan(p.v)}</title></circle>`;
        if (seriesList.length <= 2) {
          paths += `<text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${color}">${isPieces ? fmtPieces(p.v) : fmtWan(p.v)}</text>`;
        }
      }
    });
  });

  const legend = seriesList
    .map(
      (s, i) =>
        `<span class="legend-item"><span class="legend-dot" style="background:${colors[i % colors.length]}"></span>${s.code} ${s.name !== s.code ? s.name.replace(s.code, "") : ""}</span>`
    )
    .join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${grid}${xLabels}${paths}</svg>
    <div class="chart-legend">${legend}</div>
  `;
}

// 高清 SVG：双品尺码结构对比双柱图
function renderPkSizeBarSvg(prodA, prodB, isPieces) {
  const sizeOrder = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "F", "未标注尺码"];
  const allSizes = [...new Set([...prodA.sizes.map((s) => s.size), ...prodB.sizes.map((s) => s.size)])].sort(
    (a, b) => (sizeOrder.indexOf(a) === -1 ? 99 : sizeOrder.indexOf(a)) - (sizeOrder.indexOf(b) === -1 ? 99 : sizeOrder.indexOf(b))
  );
  if (!allSizes.length) return "";
  const mapA = new Map(prodA.sizes.map((s) => [s.size, isPieces ? s.piecesShare : s.amountShare]));
  const mapB = new Map(prodB.sizes.map((s) => [s.size, isPieces ? s.piecesShare : s.amountShare]));

  const W = 460, H = 200, padL = 36, padR = 16, padT = 24, padB = 30;
  const maxShare = Math.max(0.1, ...allSizes.flatMap((s) => [mapA.get(s) || 0, mapB.get(s) || 0])) * 1.2;
  const groupW = (W - padL - padR) / allSizes.length;
  const barW = Math.min(22, groupW * 0.34);

  let bars = "";
  allSizes.forEach((sz, i) => {
    const sA = mapA.get(sz) || 0;
    const sB = mapB.get(sz) || 0;
    const hA = ((H - padT - padB) * sA) / maxShare;
    const hB = ((H - padT - padB) * sB) / maxShare;
    const cx = padL + i * groupW + groupW / 2;
    const xA = cx - barW - 2;
    const xB = cx + 2;
    const yA = H - padB - hA;
    const yB = H - padB - hB;
    bars += `
      <rect x="${xA.toFixed(1)}" y="${yA.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, hA).toFixed(1)}" rx="4" fill="#2563eb"/>
      ${sA > 0 ? `<text x="${(xA + barW / 2).toFixed(1)}" y="${(yA - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#2563eb">${(sA * 100).toFixed(0)}%</text>` : ""}
      <rect x="${xB.toFixed(1)}" y="${yB.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, hB).toFixed(1)}" rx="4" fill="#d97706"/>
      ${sB > 0 ? `<text x="${(xB + barW / 2).toFixed(1)}" y="${(yB - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#d97706">${(sB * 100).toFixed(0)}%</text>` : ""}
      <text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${sz}</text>
    `;
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${bars}</svg>
    <div class="chart-legend">
      <span class="legend-item"><span class="legend-dot" style="background:#2563eb"></span>${prodA.code}</span>
      <span class="legend-item"><span class="legend-dot" style="background:#d97706"></span>${prodB.code}</span>
    </div>
  `;
}

// 高清 SVG：货号占比环形图
function renderDonutSvg(products, grandTotals, isPieces) {
  const total = isPieces ? grandTotals.pieces : grandTotals.amount;
  if (!total || !products.length) return "";
  const r = 56, cx = 74, cy = 74, C = 2 * Math.PI * r;
  let offset = 0;
  const arcs = products.slice(0, 7).map((p, i) => {
    const val = isPieces ? p.totals.pieces : p.totals.amount;
    const share = val / total;
    const len = share * C;
    const color = PALETTE[i % PALETTE.length];
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="22" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${p.code}: ${fmtPct(share)}</title></circle>`;
    offset += len;
    return { seg, p, share, color };
  });

  const legend = arcs
    .map(
      (a) =>
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12.5px;margin-bottom:5px">
          <span class="legend-item"><span class="legend-dot" style="background:${a.color}"></span><strong>${a.p.code}</strong></span>
          <span style="color:#475569;font-variant-numeric:tabular-nums">${fmtPct(a.share)} (${isPieces ? fmtPieces(a.p.totals.pieces) : fmtWan(a.p.totals.amount)})</span>
        </div>`
    )
    .join("");

  return `
    <div class="donut-wrap">
      <svg viewBox="0 0 148 148" style="width:144px;height:144px;flex-shrink:0">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="22"/>
        ${arcs.map((a) => a.seg).join("")}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="11" fill="#64748b">合项总计</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="14" font-weight="700" fill="#1e3a5f">${isPieces ? fmtPieces(total) : fmtWan(total)}</text>
      </svg>
      <div style="flex:1;min-width:160px">${legend}</div>
    </div>
  `;
}

// 单品跨月迷你柱状走势图
function renderMiniBarSvg(series, isPieces) {
  if (!series || !series.length) return `<div style="color:#94a3b8;font-size:12px">暂无月度走势</div>`;
  const W = 360, H = 138, padL = 14, padR = 14, padT = 24, padB = 26;
  const maxV = Math.max(1, ...series.map((s) => (isPieces ? s.pieces : s.amount))) * 1.18;
  const step = (W - padL - padR) / series.length;
  const barW = Math.min(34, step * 0.56);

  const bars = series
    .map((s, i) => {
      const v = isPieces ? s.pieces : s.amount;
      const h = ((H - padT - padB) * v) / maxV;
      const x = padL + i * step + (step - barW) / 2;
      const y = H - padB - h;
      const lbl = isPieces ? fmtPieces(v) : fmtWan(v);
      return `
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, h).toFixed(1)}" rx="5" fill="#2563eb"/>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#1e3a5f">${lbl}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="#64748b">${s.month.slice(2)}</text>
      `;
    })
    .join("");

  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${bars}</svg>`;
}

// 渲染单个货号深度分析卡片（含升级版 SKU 热度视觉矩阵 + 长尾折叠 + 复制为图片）
function renderSingleProductDetail(p, meta, isPieces) {
  const totalMetric = isPieces ? p.totals.pieces : p.totals.amount;
  const allCellVals = p.matrix.rows
    .flatMap((r) => r.cells.map((c) => (isPieces ? c.pieces : c.amount)))
    .filter((v) => v > 0)
    .sort((a, b) => b - a);
  const top3Threshold = allCellVals[Math.min(2, Math.max(0, allCellVals.length - 1))] || Infinity;
  const maxCell = allCellVals[0] || 1;

  const mainRows = p.matrix.rows.filter((r) => (isPieces ? r.piecesShare : r.amountShare) >= 0.005);
  const tailRows = p.matrix.rows.filter((r) => (isPieces ? r.piecesShare : r.amountShare) < 0.005);
  const visibleMatrixRows = state.showTailColors || !mainRows.length ? p.matrix.rows : mainRows;

  const colorVisualBars = p.colors
    .slice(0, 7)
    .map((c) => {
      const share = isPieces ? c.piecesShare : c.amountShare;
      const swatch = getColorSwatch(c.color);
      return `
        <div class="hbar-row">
          <div class="hbar-name" title="${c.color}"><span class="swatch-dot" style="background:${swatch}"></span>${c.color}</div>
          <div class="hbar-track"><span class="hbar-fill" style="width:${(share * 100).toFixed(1)}%;background:${swatch === "#e7e2d5" ? "#94a3b8" : swatch}"></span></div>
          <div class="hbar-val"><strong>${fmtPct(share)}</strong> · ${isPieces ? fmtPieces(c.pieces) : fmtWan(c.amount)}</div>
        </div>`;
    })
    .join("");

  const matrixHtml = p.matrix.sizes.length
    ? `
    <div class="sub-block-head">
      <span>SKU 热度视觉矩阵（主数 + 占全品比 · ★ 标记 TOP3 爆款 SKU）</span>
      <div style="display:flex;gap:6px;align-items:center">
        ${tailRows.length ? `<button id="toggleTailColorsBtn" class="btn btn-secondary btn-sm">${state.showTailColors ? "收起长尾色" : `展开其余 ${tailRows.length} 个长尾色 (<0.5%)`}</button>` : ""}
        <button class="btn btn-secondary btn-sm" id="copyMatrixImgBtn">复制为图片</button>
        <button class="btn btn-secondary btn-sm" data-copy-tbl="tbl-matrix-active" data-copy-lbl="${p.code} SKU热度矩阵">复制表格</button>
      </div>
    </div>
    <div class="table-wrap" id="matrixWrapActive">
      <table id="tbl-matrix-active" class="data-table">
        <thead>
          <tr>
            <th>颜色 \\ 尺码</th>
            ${p.matrix.sizes.map((s) => `<th>${s}</th>`).join("")}
            <th>颜色合计</th><th>颜色占比</th>
          </tr>
        </thead>
        <tbody>
          ${visibleMatrixRows
            .map(
              (mr) => `
            <tr>
              <td><span class="swatch-dot" style="background:${getColorSwatch(mr.color)}"></span><strong>${mr.color}</strong></td>
              ${mr.cells
                .map((c) => {
                  const val = isPieces ? c.pieces : c.amount;
                  if (val <= 0) return `<td class="mx-cell" style="color:#cbd5e1">-</td>`;
                  const share = totalMetric > 0 ? val / totalMetric : 0;
                  const alpha = Math.min(0.42, 0.08 + (val / maxCell) * 0.34);
                  const isTop = val >= top3Threshold && allCellVals.length >= 3;
                  return `<td class="mx-cell ${isTop ? "mx-top" : ""}" style="background:rgba(37,99,235,${alpha.toFixed(2)})">
                    <div class="mx-main">${isTop ? '<span class="mx-star">★</span>' : ""}${isPieces ? fmtPieces(val) : fmtWan(val)}</div>
                    <div class="mx-sub">${fmtPct(share)}</div>
                  </td>`;
                })
                .join("")}
              <td><strong>${isPieces ? fmtPieces(mr.pieces) : fmtWan(mr.amount)}</strong></td>
              <td><strong>${fmtPct(isPieces ? mr.piecesShare : mr.amountShare)}</strong></td>
            </tr>`
            )
            .join("")}
          <tr class="total-row">
            <td>尺码合计</td>
            ${p.sizes
              .map((s) => {
                const v = isPieces ? s.pieces : s.amount;
                const sh = isPieces ? s.piecesShare : s.amountShare;
                return `<td class="mx-cell"><div class="mx-main">${isPieces ? fmtPieces(v) : fmtWan(v)}</div><div class="mx-sub">${fmtPct(sh)}</div></td>`;
              })
              .join("")}
            <td>${isPieces ? fmtPieces(p.totals.pieces) : fmtWan(p.totals.amount)}</td>
            <td>100.0%</td>
          </tr>
        </tbody>
      </table>
    </div>`
    : "";

  return `
  <section class="card" id="activeProductCard">
    <div class="section-head">
      <div>
        <h2>${p.code} · ${p.name || p.code}</h2>
        <div style="font-size:12.5px;color:#64748b;margin-top:2px">
          支付金额 <strong>${fmtWan(p.totals.amount)}</strong> · 成交 <strong>${fmtPieces(p.totals.pieces)}</strong> 件 · 均价 <strong>¥${fmtPrice(p.totals.avgPrice)}</strong> · 主力色 <strong>${p.topColor.color}</strong>（${fmtPct(isPieces ? p.topColor.piecesShare : p.topColor.amountShare)}）
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="copySingleImgBtn">整卡复制为图片</button>
        <button class="btn btn-secondary btn-sm" id="copySingleSummaryBtn">复制汇报结论</button>
      </div>
    </div>

    <div class="prod-visual-row">
      <div class="mini-visual-box">
        <div class="mini-visual-title"><span>颜色占比可视化</span><span style="font-weight:400;color:#64748b">按${isPieces ? "件数" : "金额"}排序</span></div>
        <div class="hbar-list">${colorVisualBars}</div>
      </div>
      <div class="mini-visual-box">
        <div class="mini-visual-title"><span>${p.code} 跨月销售走势</span><span style="font-weight:400;color:#64748b">共 ${(p.fullMonthlySeries || []).length} 个月</span></div>
        ${renderMiniBarSvg(p.fullMonthlySeries, isPieces)}
      </div>
    </div>

    ${matrixHtml}

    <div class="product-card-grid" style="margin-top:16px">
      <div>
        <div class="sub-block-head" style="margin-top:0">
          <span>颜色占比透视表</span>
          <button class="btn btn-secondary btn-sm" data-copy-tbl="tbl-color-active" data-copy-lbl="${p.code} 颜色占比表">复制表格</button>
        </div>
        <div class="table-wrap">
          <table id="tbl-color-active" class="data-table">
            <thead><tr><th>颜色</th><th>支付金额(万)</th><th>金额占比</th><th>成交件数</th><th>件数占比</th><th>均价</th></tr></thead>
            <tbody>
              ${p.colors
                .map(
                  (c) => `
                <tr>
                  <td><span class="swatch-dot" style="background:${getColorSwatch(c.color)}"></span><strong>${c.color}</strong></td>
                  <td>${fmtWan(c.amount)}</td>
                  <td>${shareCellHtml(c.amountShare)}</td>
                  <td>${fmtPieces(c.pieces)}</td>
                  <td>${fmtPct(c.piecesShare)}</td>
                  <td>¥${fmtPrice(c.avgPrice)}</td>
                </tr>`
                )
                .join("")}
              <tr class="total-row">
                <td>合计</td><td>${fmtWan(p.totals.amount)}</td><td>100.0%</td>
                <td>${fmtPieces(p.totals.pieces)}</td><td>100.0%</td><td>¥${fmtPrice(p.totals.avgPrice)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div class="sub-block-head" style="margin-top:0">
          <span>尺码占比透视表</span>
          <button class="btn btn-secondary btn-sm" data-copy-tbl="tbl-size-active" data-copy-lbl="${p.code} 尺码占比表">复制表格</button>
        </div>
        <div class="table-wrap">
          <table id="tbl-size-active" class="data-table">
            <thead><tr><th>尺码</th><th>支付金额(万)</th><th>金额占比</th><th>成交件数</th><th>件数占比</th></tr></thead>
            <tbody>
              ${p.sizes
                .map(
                  (s) => `
                <tr>
                  <td><strong>${s.size}</strong></td>
                  <td>${fmtWan(s.amount)}</td>
                  <td>${shareCellHtml(s.amountShare)}</td>
                  <td>${fmtPieces(s.pieces)}</td>
                  <td>${fmtPct(s.piecesShare)}</td>
                </tr>`
                )
                .join("")}
              <tr class="total-row">
                <td>合计</td><td>${fmtWan(p.totals.amount)}</td><td>100.0%</td>
                <td>${fmtPieces(p.totals.pieces)}</td><td>100.0%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </section>`;
}

// 渲染双品 PK 对比视图（例如 PM002 vs PM023）
function renderPkCompareView(products, meta, isPieces) {
  if (products.length < 2) {
    return `<section class="card"><div style="padding:24px;text-align:center;color:#64748b">当前周期至少需要 2 个货号才能进行双品 PK 对比。</div></section>`;
  }
  if (!products.some((p) => p.code === state.pkCodeA)) state.pkCodeA = products[0].code;
  if (!products.some((p) => p.code === state.pkCodeB) || state.pkCodeB === state.pkCodeA) {
    state.pkCodeB = (products.find((p) => p.code !== state.pkCodeA) || products[1]).code;
  }
  const pA = products.find((p) => p.code === state.pkCodeA);
  const pB = products.find((p) => p.code === state.pkCodeB);

  const pkMonths = [...new Set([...(pA.fullMonthlySeries || []).map((x) => x.month), ...(pB.fullMonthlySeries || []).map((x) => x.month)])].sort();
  const amtRatio = pB.totals.amount > 0 ? (pA.totals.amount / pB.totals.amount).toFixed(1) : "-";
  const priceDiff = Math.round(pA.totals.avgPrice - pB.totals.avgPrice);

  return `
  <section class="card" id="pkCompareCard">
    <div class="section-head">
      <h2>⚔️ 双品深度 PK 对比（${pA.code} vs ${pB.code} · ${meta.periodLabel}）</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="copyPkImgBtn">复制对比为图片</button>
        <button class="btn btn-secondary btn-sm" id="copyPkTextBtn">复制对比结论</button>
      </div>
    </div>

    <div class="pk-bar">
      <label style="font-size:12.5px;font-weight:700;color:#2563eb">货号 A：</label>
      <select id="pkSelectA">${products.map((p) => `<option value="${p.code}" ${p.code === pA.code ? "selected" : ""}>${p.code} · ${p.name || p.code}</option>`).join("")}</select>
      <span class="pk-vs">VS</span>
      <label style="font-size:12.5px;font-weight:700;color:#d97706">货号 B：</label>
      <select id="pkSelectB">${products.map((p) => `<option value="${p.code}" ${p.code === pB.code ? "selected" : ""}>${p.code} · ${p.name || p.code}</option>`).join("")}</select>
    </div>

    <div class="pk-kpi-grid">
      <div class="pk-kpi-card">
        <div class="pk-kpi-title">支付金额（万）</div>
        <div class="pk-kpi-vals"><span class="pk-val-a">${fmtWan(pA.totals.amount)}</span><span class="pk-val-b">${fmtWan(pB.totals.amount)}</span></div>
        <div class="pk-diff">${pA.code} 是 ${pB.code} 的 <strong>${amtRatio} 倍</strong></div>
      </div>
      <div class="pk-kpi-card">
        <div class="pk-kpi-title">成交件数</div>
        <div class="pk-kpi-vals"><span class="pk-val-a">${fmtPieces(pA.totals.pieces)}</span><span class="pk-val-b">${fmtPieces(pB.totals.pieces)}</span></div>
        <div class="pk-diff">相差 ${fmtPieces(Math.abs(pA.totals.pieces - pB.totals.pieces))} 件</div>
      </div>
      <div class="pk-kpi-card">
        <div class="pk-kpi-title">平均单价</div>
        <div class="pk-kpi-vals"><span class="pk-val-a">¥${fmtPrice(pA.totals.avgPrice)}</span><span class="pk-val-b">¥${fmtPrice(pB.totals.avgPrice)}</span></div>
        <div class="pk-diff">${pA.code} 比 ${pB.code} ${priceDiff >= 0 ? `高 ¥${priceDiff}` : `低 ¥${Math.abs(priceDiff)}`}</div>
      </div>
      <div class="pk-kpi-card">
        <div class="pk-kpi-title">主力色 & 主力码</div>
        <div style="font-size:12.5px;line-height:1.6">
          <div><strong style="color:#2563eb">${pA.code}</strong>：${pA.topColor.color} (${fmtPct(pA.topColor.amountShare)}) / ${pA.topSize.size}码</div>
          <div><strong style="color:#d97706">${pB.code}</strong>：${pB.topColor.color} (${fmtPct(pB.topColor.amountShare)}) / ${pB.topSize.size}码</div>
        </div>
      </div>
    </div>

    <div class="prod-visual-row">
      <div class="mini-visual-box">
        <div class="mini-visual-title"><span>跨月走势双曲线 PK（${isPieces ? "成交件数" : "支付金额·万"}）</span><span style="font-weight:400;color:#64748b">同框看爬坡与衰减</span></div>
        ${renderMultiLineSvg(
          pkMonths,
          [
            { code: pA.code, name: pA.name || pA.code, series: pA.fullMonthlySeries || [] },
            { code: pB.code, name: pB.name || pB.code, series: pB.fullMonthlySeries || [] },
          ],
          isPieces,
          ["#2563eb", "#d97706"]
        )}
      </div>
      <div class="mini-visual-box">
        <div class="mini-visual-title"><span>尺码结构双柱对比</span><span style="font-weight:400;color:#64748b">一眼看清版型/尺码偏好差异</span></div>
        ${renderPkSizeBarSvg(pA, pB, isPieces)}
      </div>
    </div>

    <div class="product-card-grid">
      <div>
        <div class="sub-block-head" style="margin-top:0"><span>${pA.code} TOP5 颜色占比</span></div>
        <div class="hbar-list">
          ${pA.colors.slice(0, 5).map((c) => {
            const sh = isPieces ? c.piecesShare : c.amountShare;
            return `<div class="hbar-row"><div class="hbar-name"><span class="swatch-dot" style="background:${getColorSwatch(c.color)}"></span>${c.color}</div><div class="hbar-track"><span class="hbar-fill" style="width:${(sh * 100).toFixed(1)}%;background:#2563eb"></span></div><div class="hbar-val"><strong>${fmtPct(sh)}</strong> · ${fmtWan(c.amount)}</div></div>`;
          }).join("")}
        </div>
      </div>
      <div>
        <div class="sub-block-head" style="margin-top:0"><span>${pB.code} TOP5 颜色占比</span></div>
        <div class="hbar-list">
          ${pB.colors.slice(0, 5).map((c) => {
            const sh = isPieces ? c.piecesShare : c.amountShare;
            return `<div class="hbar-row"><div class="hbar-name"><span class="swatch-dot" style="background:${getColorSwatch(c.color)}"></span>${c.color}</div><div class="hbar-track"><span class="hbar-fill" style="width:${(sh * 100).toFixed(1)}%;background:#d97706"></span></div><div class="hbar-val"><strong>${fmtPct(sh)}</strong> · ${fmtWan(c.amount)}</div></div>`;
          }).join("")}
        </div>
      </div>
    </div>
  </section>`;
}

function renderSummary(summary) {
  const { meta, grandTotals, products, historyTrend } = summary;
  const isPieces = meta.metric === "pieces";
  $("exportExcelBtn").disabled = !products.length;

  $("kpiStrip").innerHTML = `
    <div class="kpi-box">
      <div class="kpi-label">支付金额（合项）</div>
      <div class="kpi-val">${fmtWan(grandTotals.amount)}</div>
      <div class="kpi-sub">${meta.periodLabel} · ${meta.shop}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">成交件数（合项）</div>
      <div class="kpi-val">${fmtPieces(grandTotals.pieces)}</div>
      <div class="kpi-sub">真实数值导出，满万自动显示万</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">综合平均单价</div>
      <div class="kpi-val">¥${fmtPrice(grandTotals.avgPrice)}</div>
      <div class="kpi-sub">总支付金额 / 总成交件数</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">覆盖在推货号</div>
      <div class="kpi-val">${grandTotals.productCount} 个</div>
      <div class="kpi-sub">下方支持单品切换 & 双品 PK 对比</div>
    </div>
  `;

  if (!products.length) {
    $("chartsDeck").classList.add("hidden");
    $("overviewCard").classList.add("hidden");
    $("productCards").innerHTML = `<div class="placeholder-card"><h3>当前筛选条件下暂无销售数据</h3><p>可切换统计周期/货号，或直接拖入 Excel 文件导入。</p></div>`;
    return;
  }

  // 顶部可视化大屏
  const top1 = products[0];
  const top2Share =
    grandTotals.amount > 0
      ? (products[0].totals.amount + (products[1]?.totals.amount || 0)) / grandTotals.amount
      : 0;
  const insights = [
    `核心集中度：TOP${Math.min(2, products.length)} 货号贡献 <strong>${fmtPct(top2Share)}</strong> 销售额，头部品为 <strong>${top1.code}</strong>（${fmtWan(top1.totals.amount)}，主力色「${top1.topColor.color}」占 ${fmtPct(top1.topColor.amountShare)}）。`,
    `跨月走势：左侧折线图实时展示选中货号在 <strong>${historyTrend.months[0] || "-"} ~ ${historyTrend.months[historyTrend.months.length - 1] || "-"}</strong> 的全周期走势，给领导投屏一目了然。`,
  ];
  $("chartsDeck").classList.remove("hidden");
  $("chartsDeck").innerHTML = `
    <div class="chart-card" id="trendChartCard">
      <div class="section-head" style="margin-bottom:6px">
        <h3>各货号全周期月度走势（${isPieces ? "成交件数" : "支付金额·万"}）</h3>
        <button class="btn btn-secondary btn-sm" id="copyTrendImgBtn">复制为图片</button>
      </div>
      ${renderMultiLineSvg(historyTrend.months, historyTrend.series.slice(0, 6), isPieces)}
    </div>
    <div class="chart-card" id="donutChartCard">
      <div class="section-head" style="margin-bottom:8px">
        <h3>本期货号占比结构（${meta.periodLabel}）</h3>
        <button class="btn btn-secondary btn-sm" id="copyDonutImgBtn">复制为图片</button>
      </div>
      ${renderDonutSvg(products, grandTotals, isPieces)}
      <div class="insight-list">
        ${insights.map((t) => `<div class="insight-item"><span>💡</span><span>${t}</span></div>`).join("")}
      </div>
    </div>
  `;
  $("copyTrendImgBtn").addEventListener("click", () => copyElementAsImage($("trendChartCard"), "各货号跨月走势图"));
  $("copyDonutImgBtn").addEventListener("click", () => copyElementAsImage($("donutChartCard"), "货号占比结构图"));

  // 全品合项总表
  $("overviewCard").classList.remove("hidden");
  $("overviewTitle").textContent = `全品销售合项透视总表（${meta.periodLabel}）`;
  $("overviewMeta").textContent = `${meta.shop} · 共 ${products.length} 个货号`;

  $("overviewTable").innerHTML = `
    <thead>
      <tr>
        <th>货号</th><th>产品名称</th><th>支付金额(万)</th><th>金额占比</th>
        <th>成交件数</th><th>件数占比</th><th>均价</th><th>主力色 TOP1</th><th>主力色占比</th><th>主力尺码</th>
      </tr>
    </thead>
    <tbody>
      ${products
        .map(
          (p) => `
        <tr style="cursor:pointer" data-jump-code="${p.code}" title="点击直接查看 ${p.code} 单品详情">
          <td><strong>${p.code}</strong></td>
          <td>${p.name || p.code}</td>
          <td>${fmtWan(p.totals.amount)}</td>
          <td>${shareCellHtml(grandTotals.amount > 0 ? p.totals.amount / grandTotals.amount : 0)}</td>
          <td>${fmtPieces(p.totals.pieces)}</td>
          <td>${fmtPct(grandTotals.pieces > 0 ? p.totals.pieces / grandTotals.pieces : 0)}</td>
          <td>¥${fmtPrice(p.totals.avgPrice)}</td>
          <td><span class="swatch-dot" style="background:${getColorSwatch(p.topColor.color)}"></span><strong>${p.topColor.color}</strong></td>
          <td>${fmtPct(isPieces ? p.topColor.piecesShare : p.topColor.amountShare)}</td>
          <td>${p.topSize.size}</td>
        </tr>`
        )
        .join("")}
      <tr class="total-row">
        <td>总计（合项）</td><td>共 ${products.length} 个货号</td>
        <td>${fmtWan(grandTotals.amount)}</td><td>100.0%</td>
        <td>${fmtPieces(grandTotals.pieces)}</td><td>100.0%</td>
        <td>¥${fmtPrice(grandTotals.avgPrice)}</td><td>-</td><td>-</td><td>-</td>
      </tr>
    </tbody>
  `;
  $("overviewTable")
    .querySelectorAll("[data-jump-code]")
    .forEach((tr) => {
      tr.addEventListener("click", () => {
        state.activeDetailTab = tr.dataset.jumpCode;
        state.showTailColors = false;
        renderDetailArea(summary);
      });
    });

  // 渲染底部单品 Tab 切换 + 双品 PK 对比区
  if (
    state.activeDetailTab !== "__PK__" &&
    !products.some((p) => p.code === state.activeDetailTab)
  ) {
    state.activeDetailTab = products[0].code;
  }
  renderDetailArea(summary);
}

function renderDetailArea(summary) {
  const { meta, products } = summary;
  const isPieces = meta.metric === "pieces";

  const navHtml = `
    <div class="detail-nav-bar">
      <div class="detail-tabs">
        <span style="font-size:12.5px;color:#64748b;font-weight:600;margin-right:4px">单品聚焦：</span>
        ${products
          .map(
            (p) =>
              `<button class="detail-tab ${state.activeDetailTab === p.code ? "active" : ""}" data-detail-tab="${p.code}">${p.code} <span style="opacity:0.75;font-weight:400">${fmtWan(p.totals.amount)}</span></button>`
          )
          .join("")}
      </div>
      ${
        products.length >= 2
          ? `<button class="detail-tab pk-tab ${state.activeDetailTab === "__PK__" ? "active" : ""}" data-detail-tab="__PK__">⚔️ 双品 PK 对比</button>`
          : ""
      }
    </div>
  `;

  const bodyHtml =
    state.activeDetailTab === "__PK__"
      ? renderPkCompareView(products, meta, isPieces)
      : renderSingleProductDetail(
          products.find((p) => p.code === state.activeDetailTab) || products[0],
          meta,
          isPieces
        );

  $("productCards").innerHTML = navHtml + bodyHtml;

  // Tab 切换绑定
  $("productCards")
    .querySelectorAll("[data-detail-tab]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeDetailTab = btn.dataset.detailTab;
        state.showTailColors = false;
        renderDetailArea(summary);
      });
    });

  // 单品内按钮绑定
  const activeProd = products.find((p) => p.code === state.activeDetailTab) || products[0];
  $("toggleTailColorsBtn")?.addEventListener("click", () => {
    state.showTailColors = !state.showTailColors;
    renderDetailArea(summary);
  });
  $("copyMatrixImgBtn")?.addEventListener("click", () =>
    copyElementAsImage($("matrixWrapActive"), `${activeProd.code}_SKU热度矩阵`)
  );
  $("copySingleImgBtn")?.addEventListener("click", () =>
    copyElementAsImage($("activeProductCard"), `${activeProd.code}_单品色码分析`)
  );
  $("copySingleSummaryBtn")?.addEventListener("click", async () => {
    const p = activeProd;
    const top3Colors = p.colors
      .slice(0, 3)
      .map((c) => `${c.color} ${fmtPct(isPieces ? c.piecesShare : c.amountShare)}`)
      .join("、");
    const topSizes = p.sizes
      .filter((s) => s.size !== "未标注尺码")
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 3)
      .map((s) => `${s.size}码 ${fmtPct(isPieces ? s.piecesShare : s.amountShare)}`)
      .join("、");
    const txt = `【${p.code} ${p.name || ""}｜${meta.periodLabel}】\n总支付金额 ${fmtWan(p.totals.amount)}，成交 ${fmtPieces(p.totals.pieces)} 件，均价 ¥${fmtPrice(p.totals.avgPrice)}。\n主力色占比：${top3Colors}。${topSizes ? `\n主力尺码占比：${topSizes}。` : ""}`;
    await navigator.clipboard.writeText(txt).catch(() => {});
    showFeedback(`已复制 ${p.code} 汇报结论！`);
  });

  $("productCards")
    .querySelectorAll("[data-copy-tbl]")
    .forEach((btn) => {
      btn.addEventListener("click", () => copyTableElement($(btn.dataset.copyTbl), btn.dataset.copyLbl));
    });

  // PK 对比内按钮绑定
  $("pkSelectA")?.addEventListener("change", (e) => {
    state.pkCodeA = e.target.value;
    renderDetailArea(summary);
  });
  $("pkSelectB")?.addEventListener("change", (e) => {
    state.pkCodeB = e.target.value;
    renderDetailArea(summary);
  });
  $("copyPkImgBtn")?.addEventListener("click", () =>
    copyElementAsImage($("pkCompareCard"), `${state.pkCodeA}_vs_${state.pkCodeB}_双品PK对比`)
  );
  $("copyPkTextBtn")?.addEventListener("click", async () => {
    const pA = products.find((p) => p.code === state.pkCodeA);
    const pB = products.find((p) => p.code === state.pkCodeB);
    if (!pA || !pB) return;
    const txt = `【双品对比｜${pA.code} vs ${pB.code}｜${meta.periodLabel}】\n1. 体量：${pA.code} 支付 ${fmtWan(pA.totals.amount)}（${fmtPieces(pA.totals.pieces)}件，均价¥${fmtPrice(pA.totals.avgPrice)}） vs ${pB.code} 支付 ${fmtWan(pB.totals.amount)}（${fmtPieces(pB.totals.pieces)}件，均价¥${fmtPrice(pB.totals.avgPrice)}）。\n2. 颜色：${pA.code} 主力色「${pA.topColor.color}」(${fmtPct(pA.topColor.amountShare)})；${pB.code} 主力色「${pB.topColor.color}」(${fmtPct(pB.topColor.amountShare)})。\n3. 尺码：${pA.code} 主力尺码 ${pA.topSize.size}码；${pB.code} 主力尺码 ${pB.topSize.size}码。`;
    await navigator.clipboard.writeText(txt).catch(() => {});
    showFeedback(`已复制 ${pA.code} vs ${pB.code} 双品对比结论！`);
  });
}

// File upload & drag-drop
async function uploadFileList(fileList) {
  const valid = [...fileList].filter((f) => /\.(xlsx|xls|csv)$/i.test(f.name) && !f.name.startsWith("~$"));
  if (!valid.length) return showFeedback("未检测到有效的 .xlsx / .xls / .csv 文件", true);
  showFeedback(`正在解析并导入 ${valid.length} 个文件，请稍候...`);

  const payloadFiles = await Promise.all(
    valid.map(
      (f) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve({ filename: f.name, contentBase64: String(reader.result).split(",")[1] || "" });
          reader.onerror = () => reject(new Error(`读取 ${f.name} 失败`));
          reader.readAsDataURL(f);
        })
    )
  );

  const res = await fetch("api/sales-color/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files: payloadFiles, code: $("importCodeOverride").value.trim() }),
  }).then((r) => r.json());

  if (!res.ok) return showFeedback(res.error || "导入失败", true);
  const { importedCount, skippedDupCount, errorCount, results } = res.data;
  const errMsgs = results.filter((r) => r.status === "error").map((r) => `${r.filename}: ${r.message}`);
  showFeedback(
    `导入完成：成功 ${importedCount} 份，重复跳过 ${skippedDupCount} 份，失败 ${errorCount} 份。${errMsgs.length ? " 错误：" + errMsgs.join("；") : ""}`,
    errorCount > 0 && importedCount === 0
  );
  await fetchState(false);
}

const dropzone = $("dropzone");
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  const files = [];
  const items = e.dataTransfer.items ? [...e.dataTransfer.items] : [];
  async function walkEntry(entry) {
    if (entry.isFile) {
      await new Promise((res) => entry.file((f) => { files.push(f); res(); }));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const entries = await new Promise((res) => reader.readEntries(res));
      for (const sub of entries) await walkEntry(sub);
    }
  }
  if (items.length && items[0].webkitGetAsEntry) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) await walkEntry(entry);
    }
  } else {
    files.push(...e.dataTransfer.files);
  }
  await uploadFileList(files);
});

$("fileInput").addEventListener("change", async (e) => {
  if (e.target.files.length) await uploadFileList(e.target.files);
  e.target.value = "";
});

// Event listeners
$("filterShop").addEventListener("change", (e) => {
  state.shop = e.target.value;
  refreshSummary();
});

document.querySelectorAll("#periodTypeGroup button").forEach((b) => {
  b.addEventListener("click", () => {
    state.periodType = b.dataset.type;
    renderPeriodControls();
    refreshSummary();
  });
});

$("filterPeriod").addEventListener("change", (e) => {
  state.period = e.target.value;
  refreshSummary();
});

document.querySelectorAll("#metricGroup button").forEach((b) => {
  b.addEventListener("click", () => {
    state.metric = b.dataset.metric;
    document.querySelectorAll("#metricGroup button").forEach((x) => x.classList.toggle("active", x === b));
    refreshSummary();
  });
});

$("selectAllCodesBtn").addEventListener("click", () => {
  syncVisibleCodeSelection();
  renderCodeChips();
  refreshSummary();
});

$("clearCodesBtn").addEventListener("click", () => {
  state.selectedCodes.clear();
  renderCodeChips();
  refreshSummary();
});

$("toggleShowArchivedBtn").addEventListener("click", () => {
  state.showArchived = !state.showArchived;
  syncVisibleCodeSelection();
  renderControls();
  refreshSummary();
});

$("toggleManageBtn").addEventListener("click", () => {
  $("manageSection").classList.toggle("hidden");
});

$("copyOverviewTableBtn").addEventListener("click", () => {
  copyTableElement($("overviewTable"), "全品销售合项透视总表");
});

$("addProdBtn").addEventListener("click", async () => {
  const code = $("newProdCode").value.trim();
  const name = $("newProdName").value.trim();
  if (!code) return;
  await fetch("api/sales-color/product", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  });
  $("newProdCode").value = "";
  $("newProdName").value = "";
  await fetchState(true);
});

$("clearAllBtn").addEventListener("click", async () => {
  if (!confirm("确认清空工作台里的全部已导入数据吗？此操作不可恢复（本地原始 Excel 文件不受影响）。")) return;
  await fetch("api/sales-color/all", { method: "DELETE" });
  showFeedback("已清空全部历史数据，现在可以重新拖入 Excel 导入。");
  await fetchState(false);
});

$("exportExcelBtn").addEventListener("click", async () => {
  const btn = $("exportExcelBtn");
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = "正在生成领导版 Excel...";
  try {
    const res = await fetch("api/sales-color/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(getQueryPayload()),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "导出失败");
    }
    const blob = await res.blob();
    const cd = res.headers.get("Content-Disposition") || "";
    const match = cd.match(/filename\*=UTF-8''(.+)/);
    const filename = match ? decodeURIComponent(match[1]) : "销售色码占比_领导版.xlsx";
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    showFeedback(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

fetchState(false).catch((err) => showFeedback(err.message, true));
