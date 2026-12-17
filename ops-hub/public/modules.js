(() => {
  const $ = (id) => document.getElementById(id);
  const fmtPct1 = (r) => `${((Number(r) || 0) * 100).toFixed(1)}%`;
  const fmtWan = (v) => `${((Number(v) || 0) / 10000).toFixed(1)}万`;
  const fmtNum = (v) => {
    const n = Math.round(Number(v) || 0);
    return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : n.toLocaleString("zh-CN");
  };

  function readAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ filename: file.name, contentBase64: String(reader.result).split(",")[1] || "" });
      reader.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
      reader.readAsDataURL(file);
    });
  }

  function showBox(id, msg, isErr = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = msg;
    el.className = `feedback ${isErr ? "err" : ""}`;
    el.classList.remove("hidden");
  }

  async function copyText(txt, feedbackId, label) {
    try {
      await navigator.clipboard.writeText(txt);
      showBox(feedbackId, `已复制「${label}」到剪贴板，可直接去钉钉 / 微信粘贴！`);
    } catch {
      showBox(feedbackId, "浏览器未授权自动复制，请手动全选文本框复制。", true);
    }
  }

  function triggerDownload(blob, fallbackName, cdHeader) {
    const m = (cdHeader || "").match(/filename\*=UTF-8''(.+)/);
    const filename = m ? decodeURIComponent(m[1]) : fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // =========================================================
  // 模块 2 & 3：库存交付周报 + 商品速查
  // =========================================================
  let invMeta = { filename: "", projectCount: 0, groups: [], topProjects: [] };
  let wkSalesFiles = [];
  let lastWeeklyReport = null;
  let lastLookupText = "";

  async function loadInvMeta() {
    const res = await fetch("api/inventory/meta").then((r) => r.json());
    if (!res.ok) return;
    invMeta = res.data;
    const statusTxt = invMeta.filename
      ? `已加载：${invMeta.filename}（${invMeta.projectCount} 个项目 · ${invMeta.updatedAt}）`
      : "尚未上传库存表";
    $("invFileStatus").textContent = statusTxt;
    if ($("lookupInvStatus")) {
      $("lookupInvStatus").textContent = invMeta.filename
        ? `${statusTxt} · 与「库存交付周报」双向同步`
        : "尚未上传库存表 · 点击右上角直接上传抖音可发库存表 (.xlsx)";
    }
    $("invProjectDatalist").innerHTML = (invMeta.topProjects || [])
      .map((p) => `<option value="${p.projectId}">${p.styleName || p.projectName}（自播 ${p.selfTotal}）</option>`)
      .join("");
    renderLookupGroups();
  }

  function renderLookupGroups() {
    const wrap = $("lookupGroupsList");
    if (!invMeta.groups?.length) {
      wrap.innerHTML = `<span style="font-size:12px;color:#94a3b8">暂无保存组合</span>`;
      return;
    }
    wrap.innerHTML = invMeta.groups
      .map(
        (g, idx) =>
          `<button class="chip" data-group-idx="${idx}" title="${g.ids.join(", ")}">${g.name} (${g.ids.length})</button>
           <button class="btn-danger-link" data-del-group="${idx}" title="删除组合">×</button>`
      )
      .join("");
    wrap.querySelectorAll("[data-group-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const g = invMeta.groups[Number(b.dataset.groupIdx)];
        if (!g) return;
        $("lookupInput").value = g.ids.join(" ");
        runLookup();
      });
    });
    wrap.querySelectorAll("[data-del-group]").forEach((b) => {
      b.addEventListener("click", async () => {
        const next = invMeta.groups.filter((_, i) => i !== Number(b.dataset.delGroup));
        await fetch("api/inventory/groups", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ groups: next }),
        });
        await loadInvMeta();
      });
    });
  }

  async function handleInventoryFileUpload(e, feedbackId) {
    const file = e.target.files?.[0];
    if (!file) return;
    showBox(feedbackId, `正在解析库存表「${file.name}」，表较大请稍等几秒...`);
    try {
      const payload = await readAsBase64(file);
      const res = await fetch("api/inventory/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || "解析失败");
      showBox(feedbackId, `库存表加载成功！共识别 ${res.data.projectCount} 个项目，现可直接使用商品速查与库存周报。`);
      await loadInvMeta();
    } catch (err) {
      showBox(feedbackId, err.message, true);
    } finally {
      e.target.value = "";
    }
  }

  $("invFileInput").addEventListener("change", (e) => handleInventoryFileUpload(e, "wkInvFeedback"));
  if ($("lookupInvFileInput")) {
    $("lookupInvFileInput").addEventListener("change", (e) => handleInventoryFileUpload(e, "lookupFeedback"));
  }

  $("wkSalesFilesInput").addEventListener("change", (e) => {
    wkSalesFiles = [...(e.target.files || [])];
    $("wkSalesFilesLabel").textContent = `已选销售 Excel（${wkSalesFiles.length} 份）`;
  });

  $("runWeeklyInvBtn").addEventListener("click", async () => {
    const projectQuery = $("wkProjectQuery").value.trim();
    if (!projectQuery) return showBox("wkInvFeedback", "请先输入货号或项目编号（如 LC003 / PM002）", true);
    showBox("wkInvFeedback", "正在汇总库存、交付与 7 天销售数据...");
    try {
      const salesPayload = await Promise.all(wkSalesFiles.map(readAsBase64));
      const res = await fetch("api/inventory/weekly-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectQuery,
          groupMode: $("wkGroupMode").value,
          unitPrice: Number($("wkUnitPrice").value || 0),
          salesDays: Number($("wkSalesDays").value || 7),
          salesFiles: salesPayload,
        }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || "生成失败");
      lastWeeklyReport = res.data;
      renderWeeklyReport(res.data);
      showBox("wkInvFeedback", `汇总完成：${res.data.meta.title}（已合并 ${res.data.meta.salesFileCount} 份销售表）`);
    } catch (err) {
      showBox("wkInvFeedback", err.message, true);
    }
  });

  function renderWeeklyReport(rep) {
    $("copyPart2Btn").disabled = false;
    $("exportWeeklyInvBtn").disabled = false;
    $("wkInvResultCard").classList.remove("hidden");
    $("wkInvResultTitle").textContent = `${rep.meta.title} · 库存交付与周度销售`;
    $("wkInvResultMeta").textContent = `${rep.meta.salesDays}天口径 · ${rep.rows.length} 行 SKU`;

    $("wkInvKpi").innerHTML = `
      <div class="kpi-box"><div class="kpi-label">现有自播库存</div><div class="kpi-val">${fmtNum(rep.totals.existing)}</div><div class="kpi-sub">自营+自播共享+部门共享</div></div>
      <div class="kpi-box"><div class="kpi-label">含交付总库存</div><div class="kpi-val">${fmtNum(rep.totals.totalInv)}</div><div class="kpi-sub">总货值：${rep.totals.unitPrice > 0 ? fmtWan(rep.totals.totalValue) : "未填客单价"}</div></div>
      <div class="kpi-box"><div class="kpi-label">本周销售件数</div><div class="kpi-val">${fmtNum(rep.totals.salesPieces)}</div><div class="kpi-sub">日均 ${rep.totals.dailyAvg} 件</div></div>
      <div class="kpi-box"><div class="kpi-label">预计剩余可售天数</div><div class="kpi-val">${rep.totals.remainDays || "-"} 天</div><div class="kpi-sub">预计断色日期：${rep.totals.stockoutDate}</div></div>
    `;

    $("wkInvTable").innerHTML = `
      <thead>
        <tr>
          <th>${rep.meta.useColorOnly ? "产品颜色" : "颜色｜尺码"}</th>
          <th>现有库存</th>
          ${rep.meta.weekLabels.map((l) => `<th>${l}</th>`).join("")}
          <th>库存汇总</th><th>库存占比</th>
          <th>本周件数</th><th>销售占比</th><th>日均件数</th><th>剩余天数</th><th>预计断色</th>
        </tr>
      </thead>
      <tbody>
        ${rep.rows
          .map(
            (r) => `
          <tr>
            <td><strong>${r.label}</strong></td>
            <td>${fmtNum(r.existing)}</td>
            ${r.deliveries.map((d) => `<td>${d || 0}</td>`).join("")}
            <td><strong>${fmtNum(r.totalInv)}</strong></td>
            <td>${fmtPct1(r.invShare)}</td>
            <td>${fmtNum(r.salesPieces)}</td>
            <td>${fmtPct1(r.salesShare)}</td>
            <td>${r.dailyAvg}</td>
            <td>${r.remainDays || "-"}</td>
            <td>${r.stockoutDate}</td>
          </tr>`
          )
          .join("")}
        <tr class="total-row">
          <td>总计（合项）</td>
          <td>${fmtNum(rep.totals.existing)}</td>
          ${rep.totals.deliveries.map((d) => `<td>${d}</td>`).join("")}
          <td>${fmtNum(rep.totals.totalInv)}</td>
          <td>100.0%</td>
          <td>${fmtNum(rep.totals.salesPieces)}</td>
          <td>100.0%</td>
          <td>${rep.totals.dailyAvg}</td>
          <td>${rep.totals.remainDays || "-"}</td>
          <td>${rep.totals.stockoutDate}</td>
        </tr>
      </tbody>
    `;
    $("wkPart2Preview").value = rep.part2Text;
  }

  $("copyPart2Btn").addEventListener("click", () => {
    copyText($("wkPart2Preview").value, "wkInvFeedback", "周报 PART 2 文案");
  });

  $("exportWeeklyInvBtn").addEventListener("click", async () => {
    if (!lastWeeklyReport) return;
    const res = await fetch("api/inventory/weekly-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ report: lastWeeklyReport }),
    });
    if (!res.ok) return showBox("wkInvFeedback", "导出失败", true);
    triggerDownload(await res.blob(), "库存交付周报_领导版.xlsx", res.headers.get("Content-Disposition"));
  });

  // 商品速查
  async function runLookup() {
    const raw = $("lookupInput").value.trim();
    const queries = raw.split(/[\s,，、;；\n]+/).filter(Boolean);
    if (!queries.length) return showBox("lookupFeedback", "请输入至少一个货号或项目编号", true);
    const res = await fetch("api/inventory/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
    }).then((r) => r.json());
    if (!res.ok) return showBox("lookupFeedback", res.error || "查询失败", true);
    const { results, notFound } = res.data;
    if (notFound.length) showBox("lookupFeedback", `以下货号未在库存表中找到：${notFound.join("、")}`, !results.length);
    else $("lookupFeedback").classList.add("hidden");

    const textLines = [];
    $("lookupResults").innerHTML = results
      .map((p) => {
        textLines.push(`【${p.styleName || p.projectName} (${p.projectId})】自播库存 ${p.totals.selfInv} | 抖音整体 ${p.totals.overallInv} | 自播7天出库 ${p.totals.self7d} (周转 ${p.totals.selfTurnover}天)`);
        p.colors.forEach((c) => {
          textLines.push(`  - ${c.color}：自播 ${c.selfInv} / 整体 ${c.overallInv} / 7天出库 ${c.self7d}（${c.sizes.map((s) => `${s.size}:${s.selfInv}`).join(" ")}）`);
        });
        return `
        <section class="card">
          <div class="section-head">
            <h2>${p.styleName || p.projectName} <span class="meta-tag">${p.projectId}</span></h2>
            <span class="meta-tag">自播总库存 ${fmtNum(p.totals.selfInv)} · 整体 ${fmtNum(p.totals.overallInv)} · 自播周转 ${p.totals.selfTurnover || "-"}天</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>颜色</th><th>自播库存</th><th>抖音整体</th><th>自播7天出库</th><th>DP7天</th><th>达播7天</th>
                  ${p.deliveryMonths.map((m) => `<th>${m}</th>`).join("")}
                  <th>尺码明细（自播库存）</th>
                </tr>
              </thead>
              <tbody>
                ${p.colors
                  .map(
                    (c) => `
                  <tr>
                    <td><strong>${c.color}</strong></td>
                    <td><strong>${fmtNum(c.selfInv)}</strong></td>
                    <td>${fmtNum(c.overallInv)}</td>
                    <td>${fmtNum(c.self7d)}</td>
                    <td>${fmtNum(c.dp7d)}</td>
                    <td>${fmtNum(c.live7d)}</td>
                    ${p.deliveryMonths.map((m) => `<td>${c.deliveryMonths[m] || 0}</td>`).join("")}
                    <td style="text-align:left;font-size:12px">${c.sizes.map((s) => `${s.size}:${s.selfInv}`).join(" ｜ ")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>`;
      })
      .join("");
    lastLookupText = textLines.join("\n");
    $("copyLookupTextBtn").disabled = !results.length;
  }

  $("runLookupBtn").addEventListener("click", runLookup);
  $("saveLookupGroupBtn").addEventListener("click", async () => {
    const name = $("saveGroupName").value.trim();
    const ids = $("lookupInput").value.trim().split(/[\s,，、;；\n]+/).filter(Boolean);
    if (!name || !ids.length) return showBox("lookupFeedback", "请先填好货号和组合名称", true);
    const next = [...invMeta.groups.filter((g) => g.name !== name), { name, ids }];
    await fetch("api/inventory/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groups: next }),
    });
    $("saveGroupName").value = "";
    await loadInvMeta();
    showBox("lookupFeedback", `已保存项目组合「${name}」`);
  });
  $("copyLookupTextBtn").addEventListener("click", () => copyText(lastLookupText, "lookupFeedback", "商品库存速查文字"));

  // =========================================================
  // 模块 4：主播数据分析
  // =========================================================
  let anchorState = { accounts: [] };
  let lastAnchorSummary = null;

  async function loadAnchorState() {
    const res = await fetch("api/anchor/state").then((r) => r.json());
    if (!res.ok) return;
    anchorState = res.data;
    const accSel = $("anchorAccountSelect");
    const prevAcc = accSel.value;
    if (!anchorState.accounts.length) {
      accSel.innerHTML = `<option value="">暂无已导入账号</option>`;
      $("anchorPeriodSelect").innerHTML = `<option value="">-</option>`;
      $("anchorResultCard").classList.add("hidden");
      $("anchorKpi").innerHTML = "";
      $("copyAnchorRankBtn").disabled = true;
      $("exportAnchorBtn").disabled = true;
      return;
    }
    accSel.innerHTML = anchorState.accounts.map((a) => `<option value="${a.name}">${a.name} (${a.batches.length}份)</option>`).join("");
    if (anchorState.accounts.some((a) => a.name === prevAcc)) accSel.value = prevAcc;
    renderAnchorPeriods();
    await refreshAnchorSummary();
  }

  function renderAnchorPeriods() {
    const acc = anchorState.accounts.find((a) => a.name === $("anchorAccountSelect").value);
    const pSel = $("anchorPeriodSelect");
    if (!acc) return;
    pSel.innerHTML = `<option value="__latest__">最新周期 (${acc.periods[0] || "-"})</option><option value="__all__">全部周期累计</option>${acc.periods
      .map((p) => `<option value="${p}">${p}</option>`)
      .join("")}`;
  }

  async function refreshAnchorSummary() {
    const account = $("anchorAccountSelect").value;
    if (!account) return;
    const res = await fetch("api/anchor/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account, period: $("anchorPeriodSelect").value }),
    }).then((r) => r.json());
    if (!res.ok || !res.data.rows.length) return;
    const s = res.data;
    lastAnchorSummary = s;
    $("copyAnchorRankBtn").disabled = false;
    $("exportAnchorBtn").disabled = false;
    $("anchorResultCard").classList.remove("hidden");
    $("anchorResultTitle").textContent = `${s.account} · 主播时均排名`;
    $("anchorResultMeta").textContent = `${s.period} · 共 ${s.rows.length} 位主播`;
    $("anchorKpi").innerHTML = `
      <div class="kpi-box"><div class="kpi-label">总销售额（合项）</div><div class="kpi-val">${fmtWan(s.totals.gmv)}</div><div class="kpi-sub">累计时长 ${s.totals.durationText}</div></div>
      <div class="kpi-box"><div class="kpi-label">整体时均销售额</div><div class="kpi-val">¥${s.totals.hourlyGmv.toLocaleString("zh-CN")}</div><div class="kpi-sub">GPM ¥${s.totals.gpm}</div></div>
      <div class="kpi-box"><div class="kpi-label">整体 ROI</div><div class="kpi-val">${s.totals.roi}</div><div class="kpi-sub">千川消耗 ${fmtWan(s.totals.spend)}</div></div>
      <div class="kpi-box"><div class="kpi-label">加权退款占比</div><div class="kpi-val">${fmtPct1(s.totals.refundRate)}</div><div class="kpi-sub">平均停留 ${s.totals.staySec} 秒</div></div>
    `;
    $("anchorTable").innerHTML = `
      <thead><tr><th>排名</th><th>主播</th><th>综合打分(时均0.6+ROI0.4)</th><th>累计时长</th><th>销售额(万)</th><th>时均销售额</th><th>退款占比</th><th>停留(秒)</th><th>GPM</th><th>整体ROI</th><th>千川消耗(万)</th></tr></thead>
      <tbody>
        ${s.rows
          .map(
            (r, i) => `
          <tr>
            <td>${i + 1}</td><td><strong>${r.name}</strong></td><td><strong style="color:#2563eb">${r.compositeScore ?? "-"}分</strong></td><td>${r.durationText}</td>
            <td>${fmtWan(r.gmv)}</td><td><strong>¥${r.hourlyGmv.toLocaleString("zh-CN")}</strong></td>
            <td>${fmtPct1(r.refundRate)}</td><td>${r.staySec}</td><td>${r.gpm}</td><td>${r.roi}</td><td>${fmtWan(r.spend)}</td>
          </tr>`
          )
          .join("")}
        <tr class="total-row">
          <td>合项</td><td>共 ${s.rows.length} 人</td><td>-</td><td>${s.totals.durationText}</td>
          <td>${fmtWan(s.totals.gmv)}</td><td>¥${s.totals.hourlyGmv.toLocaleString("zh-CN")}</td>
          <td>${fmtPct1(s.totals.refundRate)}</td><td>${s.totals.staySec}</td><td>${s.totals.gpm}</td><td>${s.totals.roi}</td><td>${fmtWan(s.totals.spend)}</td>
        </tr>
      </tbody>
    `;
    $("anchorRankBox").textContent = s.rankText;
  }

  $("anchorFileInput").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    try {
      const payload = await Promise.all(files.map(readAsBase64));
      const res = await fetch("api/anchor/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: $("anchorAccountInput").value.trim() || "默认账号",
          period: $("anchorPeriodInput").value.trim(),
          files: payload,
        }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || "导入失败");
      showBox("anchorFeedback", `导入完成：成功 ${res.data.importedCount} 份，重复跳过 ${res.data.skippedDupCount} 份，失败 ${res.data.errorCount} 份。`);
      await loadAnchorState();
    } catch (err) {
      showBox("anchorFeedback", err.message, true);
    } finally {
      e.target.value = "";
    }
  });

  $("anchorAccountSelect").addEventListener("change", () => {
    renderAnchorPeriods();
    refreshAnchorSummary();
  });
  $("anchorPeriodSelect").addEventListener("change", refreshAnchorSummary);
  $("delAnchorAccBtn").addEventListener("click", async () => {
    const acc = $("anchorAccountSelect").value;
    if (!acc || !confirm(`确认删除账号「${acc}」下的全部主播历史数据？`)) return;
    await fetch(`api/anchor/account?account=${encodeURIComponent(acc)}`, { method: "DELETE" });
    await loadAnchorState();
  });
  $("copyAnchorRankBtn").addEventListener("click", () => copyText(lastAnchorSummary?.rankText || "", "anchorFeedback", "主播时均排名"));
  $("exportAnchorBtn").addEventListener("click", async () => {
    const res = await fetch("api/anchor/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: $("anchorAccountSelect").value, period: $("anchorPeriodSelect").value }),
    });
    if (!res.ok) return showBox("anchorFeedback", "导出失败", true);
    triggerDownload(await res.blob(), "主播时均汇总_领导版.xlsx", res.headers.get("Content-Disposition"));
  });

  // =========================================================
  // 模块 5：视频首秒加 Logo
  // =========================================================
  async function loadFfmpegStatus() {
    const res = await fetch("api/video-logo/status").then((r) => r.json()).catch(() => null);
    const el = $("ffmpegStatusTag");
    if (res?.ok && res.data.available) {
      el.textContent = `ffmpeg 已就绪 (${res.data.bin})`;
    } else {
      el.textContent = "未检测到 ffmpeg";
    }
  }

  $("runVideoLogoBtn").addEventListener("click", async () => {
    const btn = $("runVideoLogoBtn");
    btn.disabled = true;
    btn.textContent = "正在批量处理...";
    showBox("vlFeedback", "正在调用本机 ffmpeg 批量加 Logo，请稍候...");
    try {
      const res = await fetch("api/video-logo/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoDir: $("vlVideoDir").value.trim(),
          logoPath: $("vlLogoPath").value.trim(),
          position: $("vlPosition").value,
          scalePct: Number($("vlScalePct").value || 18),
          marginPx: Number($("vlMarginPx").value || 24),
          durationSec: Number($("vlDurationSec").value || 1.0),
        }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || "处理失败");
      const d = res.data;
      showBox("vlFeedback", `批量完成！共 ${d.total} 个视频：成功 ${d.successCount} 个，失败 ${d.errorCount} 个。输出目录：${d.outDir}`);
      $("vlResultCard").classList.remove("hidden");
      $("vlOutDirTag").textContent = d.outDir;
      $("vlResultList").innerHTML = d.results
        .map((r) => `<div>${r.status === "ok" ? "✅" : "❌"} <strong>${r.filename}</strong> ${r.status === "ok" ? "→ 已输出" : r.message}</div>`)
        .join("");
    } catch (err) {
      showBox("vlFeedback", err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "开始批量加 Logo";
    }
  });

  // =========================================================
  // 模块 6：乘方 / 千川素材双期对比分析
  // =========================================================
  let matCurFiles = [];
  let matCmpFiles = [];
  let lastMatAnalysis = null;

  $("matCurFiles")?.addEventListener("change", (e) => {
    matCurFiles = [...(e.target.files || [])];
    $("matCurFilesLabel").textContent = `已选本期 (${matCurFiles.length} 份)`;
  });
  $("matCmpFiles")?.addEventListener("change", (e) => {
    matCmpFiles = [...(e.target.files || [])];
    $("matCmpFilesLabel").textContent = `已选对比期 (${matCmpFiles.length} 份)`;
  });

  function renderMatStructureSvg(cur, cmp) {
    const W = 480, H = 180;
    const rows = cmp ? [cmp, cur] : [cur];
    const bars = rows
      .map((p, idx) => {
        const y = 32 + idx * 68;
        const newW = Math.round(p.newStats.costShare * 320);
        const oldW = Math.max(0, 320 - newW);
        return `
          <text x="12" y="${y + 18}" font-size="12.5" font-weight="700" fill="#1e293b">${p.label}</text>
          <rect x="86" y="${y}" width="${Math.max(2, newW)}" height="28" rx="5" fill="#2563eb"/>
          <rect x="${86 + newW}" y="${y}" width="${Math.max(2, oldW)}" height="28" rx="5" fill="#94a3b8"/>
          <text x="86" y="${y + 44}" font-size="11.5" fill="#2563eb">新素材 ${fmtPct1(p.newStats.costShare)} (${p.newStats.count}条 / 过${p.th1}元 ${p.newStats.overTh1}条)</text>
          <text x="414" y="${y + 18}" font-size="12" font-weight="700" fill="#0f172a">${fmtWan(p.totals.cost)}</text>
        `;
      })
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${bars}</svg>`;
  }

  function renderMatBucketSvg(cur, cmp) {
    const W = 480, H = 180, padL = 20, padR = 20, padT = 26, padB = 30;
    const buckets = cur.buckets || [];
    const maxC = Math.max(1, ...buckets.map((b, i) => Math.max(b.count, cmp?.buckets?.[i]?.count || 0))) * 1.25;
    const step = (W - padL - padR) / buckets.length;
    const bw = cmp ? Math.min(26, step * 0.34) : Math.min(40, step * 0.45);
    const items = buckets
      .map((b, i) => {
        const cx = padL + i * step + step / 2;
        const hCur = ((H - padT - padB) * b.count) / maxC;
        let out = "";
        if (cmp) {
          const cmpCount = cmp.buckets?.[i]?.count || 0;
          const hCmp = ((H - padT - padB) * cmpCount) / maxC;
          out += `<rect x="${(cx - bw - 2).toFixed(1)}" y="${(H - padB - hCmp).toFixed(1)}" width="${bw}" height="${Math.max(2, hCmp).toFixed(1)}" rx="4" fill="#94a3b8"/>`;
          out += `<text x="${(cx - bw / 2 - 2).toFixed(1)}" y="${(H - padB - hCmp - 4).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="#64748b">${cmpCount}</text>`;
          out += `<rect x="${(cx + 2).toFixed(1)}" y="${(H - padB - hCur).toFixed(1)}" width="${bw}" height="${Math.max(2, hCur).toFixed(1)}" rx="4" fill="#2563eb"/>`;
          out += `<text x="${(cx + bw / 2 + 2).toFixed(1)}" y="${(H - padB - hCur - 4).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#2563eb">${b.count}</text>`;
        } else {
          out += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(H - padB - hCur).toFixed(1)}" width="${bw}" height="${Math.max(2, hCur).toFixed(1)}" rx="4" fill="#2563eb"/>`;
          out += `<text x="${cx.toFixed(1)}" y="${(H - padB - hCur - 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#2563eb">${b.count}条</text>`;
        }
        out += `<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="#334155">${b.label}</text>`;
        return out;
      })
      .join("");
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${items}</svg>`;
  }

  $("runMatAnalyzeBtn")?.addEventListener("click", async () => {
    if (!matCurFiles.length) return showBox("matFeedback", "请先选择至少一份「本期」素材数据表（.xlsx / .csv）", true);
    showBox("matFeedback", "正在解析并执行双期素材对比分析...");
    try {
      const curPayload = await Promise.all(matCurFiles.map(readAsBase64));
      const cmpPayload = await Promise.all(matCmpFiles.map(readAsBase64));
      const res = await fetch("api/material/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentFiles: curPayload,
          compareFiles: cmpPayload,
          currentLabel: $("matCurLabel").value.trim() || "本期",
          compareLabel: $("matCmpLabel").value.trim() || "对比期",
          currentNewSince: $("matCurSince").value,
          compareNewSince: $("matCmpSince").value,
          th1: Number($("matTh1").value || 500),
          th2: Number($("matTh2").value || 1000),
          roiNote: $("matRoiNote").value.trim(),
        }),
      }).then((r) => r.json());
      if (!res.ok) throw new Error(res.error || "分析失败");
      lastMatAnalysis = res.data;
      renderMatResult(res.data);
      showBox("matFeedback", `分析完成！本期共识别 ${res.data.current.totals.materialCount} 条有消耗素材${res.data.compare ? `，已与「${res.data.compare.label}」完成双期环比对比` : ""}。`);
    } catch (err) {
      showBox("matFeedback", err.message, true);
    }
  });

  function renderMatResult(data) {
    const { current: cur, compare: cmp, delta } = data;
    $("copyMatImgBtn").disabled = false;
    $("copyMatTextBtn").disabled = false;
    $("exportMatExcelBtn").disabled = false;
    $("matChartsDeck").classList.remove("hidden");
    $("matTablesCard").classList.remove("hidden");

    const diffTag = (v, isPct = true) => {
      if (v === null || v === undefined) return "";
      const sign = v >= 0 ? "+" : "";
      const color = v >= 0 ? "#16a34a" : "#dc2626";
      return `<span style="color:${color};font-weight:700">${sign}${isPct ? fmtPct1(v) : v}</span>`;
    };

    $("matKpiStrip").innerHTML = `
      <div class="kpi-box"><div class="kpi-label">总消耗（${cur.label}）</div><div class="kpi-val">${fmtWan(cur.totals.cost)}</div><div class="kpi-sub">${cmp ? `对比 ${cmp.label} ${fmtWan(cmp.totals.cost)}（${diffTag(delta.costPct)}）` : `有消耗素材 ${cur.totals.materialCount} 条`}</div></div>
      <div class="kpi-box"><div class="kpi-label">用户实付成交 / ROI</div><div class="kpi-val">${fmtWan(cur.totals.gmv)}</div><div class="kpi-sub">综合 ROI <strong>${cur.totals.roi}</strong>${cmp ? `（${diffTag(delta.roiDiff, false)}）` : ""}</div></div>
      <div class="kpi-box"><div class="kpi-label">新素材消耗占比</div><div class="kpi-val">${fmtPct1(cur.newStats.costShare)}</div><div class="kpi-sub">${cur.newStats.count} 条新片 · 起量率 <strong>${fmtPct1(cur.newStats.takeoffRate)}</strong>（过${cur.th1}元 ${cur.newStats.overTh1} 条）</div></div>
      <div class="kpi-box"><div class="kpi-label">老素材 TOP3 依赖度</div><div class="kpi-val">${fmtPct1(cur.oldStats.top3Share)}</div><div class="kpi-sub">${cur.oldStats.top3Share > 0.35 ? "⚠️ 老素材依赖偏高，需强推上新" : "✅ 素材结构较健康"}</div></div>
    `;

    $("matChartsDeck").innerHTML = `
      <div class="chart-card">
        <div class="section-head" style="margin-bottom:6px"><h3>新老素材消耗结构对比</h3><span class="meta-tag">蓝=新素材 · 灰=老素材</span></div>
        ${renderMatStructureSvg(cur, cmp)}
      </div>
      <div class="chart-card">
        <div class="section-head" style="margin-bottom:6px"><h3>素材消耗分级漏斗（条数分布）</h3><span class="meta-tag">${cmp ? `灰=${cmp.label} · 蓝=${cur.label}` : cur.label}</span></div>
        ${renderMatBucketSvg(cur, cmp)}
      </div>
    `;

    const renderMatRows = (list) =>
      list.length
        ? list
            .map(
              (m, i) => `
            <tr>
              <td>${i + 1}</td>
              <td style="text-align:left;max-width:260px;overflow:hidden;text-overflow:ellipsis" title="${m.title}">${m.title}</td>
              <td>${m.createdAt || "-"}</td>
              <td><strong>¥${m.cost.toLocaleString("zh-CN")}</strong></td>
              <td>${fmtWan(m.gmv)}</td>
              <td>${m.netRoi || m.roi}</td>
            </tr>`
            )
            .join("")
        : `<tr><td colspan="6" style="color:#94a3b8">暂无数据</td></tr>`;

    $("matNewTable").innerHTML = `<thead><tr><th>#</th><th>新素材名称</th><th>创建时间</th><th>消耗</th><th>成交</th><th>ROI</th></tr></thead><tbody>${renderMatRows(cur.newStats.topList)}</tbody>`;
    $("matOldTable").innerHTML = `<thead><tr><th>#</th><th>老素材名称</th><th>创建时间</th><th>消耗</th><th>成交</th><th>ROI</th></tr></thead><tbody>${renderMatRows(cur.oldStats.topList)}</tbody>`;
    $("matCreatorTable").innerHTML = `
      <thead><tr><th>编导 / 标签</th><th>有消耗条数</th><th>过${cur.th1}元条数</th><th>起量率</th><th>总消耗(万)</th><th>消耗占比</th><th>成交额(万)</th><th>综合ROI</th></tr></thead>
      <tbody>
        ${cur.creators
          .map(
            (c) => `
          <tr>
            <td><strong>${c.creator}</strong></td><td>${c.count}</td><td>${c.overTh1}</td>
            <td>${fmtPct1(c.takeoffRate)}</td><td>${fmtWan(c.cost)}</td><td>${fmtPct1(c.costShare)}</td>
            <td>${fmtWan(c.gmv)}</td><td>${c.roi}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    `;
    $("matWeeklyText").value = data.weeklyText;
  }

  $("copyMatTextBtn")?.addEventListener("click", () => copyText($("matWeeklyText").value, "matFeedback", "周报 PART 3 投放+内容文案"));
  $("copyMatImgBtn")?.addEventListener("click", async () => {
    if (typeof window.copyElementAsImage === "function") {
      await window.copyElementAsImage($("matDashboardCapture"), "乘方素材双期对比看板");
    } else {
      showBox("matFeedback", "已生成分析，请直接截图或点击导出 Excel。");
    }
  });
  $("exportMatExcelBtn")?.addEventListener("click", async () => {
    if (!lastMatAnalysis) return;
    const res = await fetch("api/material/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ analysis: lastMatAnalysis }),
    });
    if (!res.ok) return showBox("matFeedback", "导出失败", true);
    triggerDownload(await res.blob(), "乘方素材双期分析_领导版.xlsx", res.headers.get("Content-Disposition"));
  });

  // 初始化加载
  loadInvMeta();
  loadAnchorState();
  loadFfmpegStatus();
})();
