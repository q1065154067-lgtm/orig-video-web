/* =========================================================
 * 6 合 1 电商 / 短视频工具箱 —— 前端交互逻辑
 * 纯原生 JS，无依赖。对应 index.html 中的全部 id / class。
 * ========================================================= */
(function () {
  "use strict";

  /* ---------------- 通用工具 ---------------- */
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function absUrl(url) {
    if (!url) return "";
    try {
      return new URL(url, window.location.origin).href;
    } catch (e) {
      return url;
    }
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function setStatus(statusEl, textEl, message, type, loading) {
    statusEl.className = "status";
    if (message || loading) statusEl.classList.add("show");
    if (loading) statusEl.classList.add("loading");
    if (type === "err") statusEl.classList.add("err");
    if (type === "ok") statusEl.classList.add("ok");
    textEl.textContent = message || "";
  }

  async function copyText(text) {
    text = text == null ? "" : String(text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* 走下面的兜底方案 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  // 点击按钮后短暂把文字改为「已复制」
  function flashCopied(btn, original) {
    const old = original || btn.textContent;
    btn.textContent = "已复制 ✓";
    setTimeout(function () {
      btn.textContent = old;
    }, 1400);
  }

  function storageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* 隐私模式等场景下忽略 */
    }
  }

  async function postJson(url, payload) {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let data;
    try {
      data = await resp.json();
    } catch (e) {
      data = null;
    }
    if (!resp.ok) {
      const detail = data && (data.detail || data.message);
      throw new Error(detail || "请求失败（HTTP " + resp.status + "）");
    }
    if (!data) throw new Error("服务端返回内容无法解析");
    return data;
  }

  /* =========================================================
   * 1. Tab 切换
   * ========================================================= */
  function initTabs() {
    const buttons = $$("[data-tab]");
    const panels = $$(".panel");

    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const name = btn.getAttribute("data-tab");
        buttons.forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
        panels.forEach(function (p) {
          // 用 hidden class 控制显示，与 .panel:not([hidden]) 的 CSS 对应
          if (p.id === "tab-" + name) {
            p.classList.remove("hidden");
            p.removeAttribute("hidden");
          } else {
            p.classList.add("hidden");
            p.setAttribute("hidden", "");
          }
        });
      });
    });
  }

  /* =========================================================
   * 2. Tab 1 —— 无水印原视频 & 图集
   * ========================================================= */
  const HISTORY_KEY = "toolbox_extract_history_v1";
  let historyItems = storageGet(HISTORY_KEY, []);
  if (!Array.isArray(historyItems)) historyItems = [];

  function saveHistory(items) {
    items.forEach(function (item) {
      if (!item || !item.ok) return;
      // 去重：以 id + title 作为键，新记录排最前
      const key = String(item.id || "") + "|" + String(item.title || "");
      historyItems = historyItems.filter(function (old) {
        return String(old.id || "") + "|" + String(old.title || "") !== key;
      });
      historyItems.unshift(item);
    });
    historyItems = historyItems.slice(0, 8);
    storageSet(HISTORY_KEY, historyItems);
    renderHistory();
  }

  function renderHistory() {
    const box = $("historyBox");
    const list = $("historyList");
    if (!box || !list) return;
    list.innerHTML = "";
    box.style.display = historyItems.length ? "" : "none";
    historyItems.forEach(function (item, idx) {
      const row = el("div", "history-item");
      row.title = "点击重新查看解析结果";
      const title = el("span", "history-title", item.title || item.url || "未命名");
      const platform = el("span", "pill" + (item.ok ? " ok" : ""), item.platform || "记录");
      row.appendChild(title);
      row.appendChild(platform);
      row.addEventListener("click", function () {
        renderVideoItem(item, idx);
        try {
          $("results").scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (e) {
          /* 老浏览器忽略 */
        }
      });
      list.appendChild(row);
    });
  }

  function addCopyButton(label) {
    const btn = el("button", "btn-copy", label || "复制链接");
    btn.type = "button";
    return btn;
  }

  function renderVideoItem(item, historyIndex) {
    const results = $("results");
    if (!results) return;
    results.innerHTML = "";

    if (!item || !item.ok) {
      const errBox = el("div", "err", (item && item.error) || "提取失败");
      results.appendChild(errBox);
      return;
    }

    const card = el("div", "item");
    const coverWrap = el("div");
    if (item.cover) {
      const img = el("img", "cover");
      img.src = absUrl(item.cover);
      img.alt = "封面";
      coverWrap.appendChild(img);
    }
    card.appendChild(coverWrap);

    const info = el("div", "info");
    const h3 = el("h3", null, item.title || "未命名作品");
    info.appendChild(h3);

    const meta = el("div", "meta");
    if (item.platform) meta.appendChild(el("span", "pill ok", item.platform));
    if (item.strategy) meta.appendChild(el("span", "pill", item.strategy));
    const q = item.quality || {};
    [
      ["分辨率", q.resolution],
      ["码率", q.bitrate],
      ["编码", q.codec],
      ["帧率", q.fps],
      ["大小", q.size],
    ].forEach(function (pair) {
      if (pair[1]) meta.appendChild(el("span", "pill", pair[0] + "：" + pair[1]));
    });
    info.appendChild(meta);

    const btnRow = el("div", "actions");
    btnRow.style.marginTop = "0";
    if (item.download_url) {
      const a = el("a", "dl-btn", "下载无水印原视频");
      a.href = absUrl(item.download_url);
      a.setAttribute("download", "");
      btnRow.appendChild(a);
      const copyBtn = addCopyButton("复制下载链接");
      copyBtn.addEventListener("click", function () {
        copyText(absUrl(item.download_url)).then(function (ok) {
          if (ok) flashCopied(copyBtn);
        });
      });
      btnRow.appendChild(copyBtn);
    }
    info.appendChild(btnRow);

    // 图集原图网格
    const images = Array.isArray(item.images) ? item.images : [];
    if (images.length) {
      info.appendChild(el("div", "section-title", "图集原图（" + images.length + " 张）"));
      const grid = el("div", "img-grid");
      images.forEach(function (pic, i) {
        const imgCard = el("div", "img-card");
        const im = el("img");
        im.src = absUrl(pic.url || pic.download_url);
        im.alt = "原图 " + (i + 1);
        im.loading = "lazy";
        imgCard.appendChild(im);
        if (pic.download_url) {
          const link = el("a", null, "下载原图 " + (i + 1));
          link.href = absUrl(pic.download_url);
          link.setAttribute("download", "");
          imgCard.appendChild(link);
        }
        grid.appendChild(imgCard);
      });
      info.appendChild(grid);
    }

    // 小红书实况视频
    const lives = Array.isArray(item.live_videos) ? item.live_videos : [];
    if (lives.length) {
      info.appendChild(el("div", "section-title", "实况视频（" + lives.length + " 段）"));
      const liveRow = el("div", "live-row");
      lives.forEach(function (live, i) {
        if (!live.download_url) return;
        const a = el("a", "live-btn", "下载实况视频 " + (i + 1));
        a.href = absUrl(live.download_url);
        a.setAttribute("download", "");
        liveRow.appendChild(a);
      });
      info.appendChild(liveRow);
    }

    if (historyIndex != null) {
      info.appendChild(el("div", "inline-hint", "（来自历史记录）"));
    }

    card.appendChild(info);
    results.appendChild(card);
  }

  function initVideoTab() {
    const input = $("inputText");
    const cookie = $("cookieInput");
    const status = $("status");
    const statusText = $("statusText");
    const extractBtn = $("extractBtn");

    $("pasteBtn").addEventListener("click", function () {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        setStatus(status, statusText, "当前浏览器不支持读取剪贴板，请手动粘贴（Ctrl/Cmd + V）。", "err", false);
        return;
      }
      navigator.clipboard.readText().then(function (text) {
        input.value = text || "";
        setStatus(status, statusText, "已粘贴剪贴板内容", "ok", false);
      }).catch(function () {
        setStatus(status, statusText, "剪贴板读取失败，请手动粘贴。", "err", false);
      });
    });

    $("clearBtn").addEventListener("click", function () {
      input.value = "";
      $("results").innerHTML = "";
      setStatus(status, statusText, "", null, false);
    });

    extractBtn.addEventListener("click", async function () {
      const text = input.value.trim();
      if (!text) {
        setStatus(status, statusText, "请先粘贴分享链接。", "err", false);
        return;
      }
      extractBtn.disabled = true;
      setStatus(status, statusText, "正在解析原画，请稍候…", null, true);
      try {
        const data = await postJson("/api/extract", { text: text, cookie: (cookie.value || "").trim() });
        const items = Array.isArray(data.items) ? data.items : [];
        $("results").innerHTML = "";
        if (!items.length) {
          setStatus(status, statusText, "未解析到任何结果。", "err", false);
          return;
        }
        let okCount = 0;
        items.forEach(function (item) {
          renderVideoItem(item, null);
          if (item && item.ok) okCount++;
        });
        saveHistory(items);
        setStatus(status, statusText, "完成：成功 " + okCount + " / " + items.length + " 条", "ok", false);
      } catch (err) {
        setStatus(status, statusText, "提取失败：" + err.message, "err", false);
      } finally {
        extractBtn.disabled = false;
      }
    });

    renderHistory();
  }

  /* =========================================================
   * 3. Tab 2 —— 纯音频 MP3 & 文案
   * ========================================================= */
  function renderAudioItem(item) {
    const root = $("audioResults");

    if (!item || !item.ok) {
      const errBox = el("div", "err", (item && item.error) || "提取失败");
      root.appendChild(errBox);
      return;
    }

    const card = el("div", "item");
    const info = el("div", "info");
    info.appendChild(el("h3", null, item.title || "未命名作品"));

    const meta = el("div", "meta");
    if (item.platform) meta.appendChild(el("span", "pill ok", item.platform));
    info.appendChild(meta);

    // 正文文案
    const desc = String(item.description || "");
    info.appendChild(el("div", "section-title", "口播文案"));
    const descText = el("div", null, desc || "（无正文文案）");
    descText.style.cssText = "white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.8;";
    info.appendChild(descText);
    const copyDescBtn = el("button", "btn-copy", "复制文案");
    copyDescBtn.type = "button";
    copyDescBtn.style.marginLeft = "0";
    copyDescBtn.style.marginTop = "10px";
    copyDescBtn.addEventListener("click", function () {
      copyText(desc).then(function (ok) {
        if (ok) flashCopied(copyDescBtn, "复制文案");
      });
    });
    info.appendChild(copyDescBtn);

    // 话题标签
    const tags = Array.isArray(item.hashtags) ? item.hashtags : [];
    if (tags.length) {
      info.appendChild(el("div", "section-title", "话题标签（" + tags.length + " 个）"));
      const tagWrap = el("div", "word-tags");
      tagWrap.style.marginTop = "0";
      tags.forEach(function (t) {
        tagWrap.appendChild(el("span", "pill", String(t)));
      });
      info.appendChild(tagWrap);
      const copyTagsBtn = el("button", "btn-copy", "复制全部标签");
      copyTagsBtn.type = "button";
      copyTagsBtn.style.marginLeft = "0";
      copyTagsBtn.style.marginTop = "10px";
      copyTagsBtn.addEventListener("click", function () {
        copyText(tags.join(" ")).then(function (ok) {
          if (ok) flashCopied(copyTagsBtn, "复制全部标签");
        });
      });
      info.appendChild(copyTagsBtn);
    }

    // 自带字幕
    const subs = String(item.subtitles_text || "");
    if (subs) {
      info.appendChild(el("div", "section-title", "视频字幕"));
      const subText = el("div", null, subs);
      subText.style.cssText = "white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.8;color:#374151;";
      info.appendChild(subText);
      const copySubBtn = el("button", "btn-copy", "复制字幕");
      copySubBtn.type = "button";
      copySubBtn.style.marginLeft = "0";
      copySubBtn.style.marginTop = "10px";
      copySubBtn.addEventListener("click", function () {
        copyText(subs).then(function (ok) {
          if (ok) flashCopied(copySubBtn, "复制字幕");
        });
      });
      info.appendChild(copySubBtn);
    }

    // 纯净 MP3
    if (item.mp3_download_url) {
      const actions = el("div", "actions");
      const mp3 = el("a", "dl-btn", "下载纯净 MP3 音频");
      mp3.href = absUrl(item.mp3_download_url);
      mp3.setAttribute("download", "");
      actions.appendChild(mp3);
      info.appendChild(actions);
    }

    card.appendChild(info);
    root.appendChild(card);
  }

  function initAudioTab() {
    const btn = $("audioBtn");
    const status = $("audioStatus");
    const statusText = $("audioStatusText");

    btn.addEventListener("click", async function () {
      const text = $("audioInput").value.trim();
      if (!text) {
        setStatus(status, statusText, "请先粘贴视频分享链接。", "err", false);
        return;
      }
      const cookie = $("cookieInput") ? $("cookieInput").value.trim() : "";
      btn.disabled = true;
      $("audioResults").innerHTML = "";
      setStatus(status, statusText, "正在提取语音文案与字幕…", null, true);
      try {
        const data = await postJson("/api/extract-audio-text", { text: text, cookie: cookie });
        const items = Array.isArray(data.items) ? data.items : [];
        if (!items.length) {
          setStatus(status, statusText, "未提取到文案。", "err", false);
          return;
        }
        items.forEach(renderAudioItem);
        setStatus(status, statusText, "完成：共 " + items.length + " 条", "ok", false);
      } catch (err) {
        setStatus(status, statusText, "提取失败：" + err.message, "err", false);
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* =========================================================
   * 4. Tab 3 —— 直播/口播话术体检（违禁词）
   * ========================================================= */
  const WORD_LIB = {
    极限绝对词: {
      words: ["第一", "最", "全网最低", "永久", "100%", "绝对"],
      safe: "改用「很 / 非常 / 热门 / 领先 / 优选」等相对表述",
    },
    医疗功效词: {
      words: ["治疗", "根治", "消炎", "抗癌", "防脱", "药效"],
      safe: "改用「呵护 / 养护 / 舒缓 / 帮助改善体验」，避免疾病治疗承诺",
    },
    虚假价格承诺: {
      words: ["亏本", "清仓", "原价999"],
      safe: "改用「限时优惠 / 活动价 / 到手价」，价格需真实可查",
    },
    站外导流: {
      words: ["加微", "vx", "私信领", "扫码"],
      safe: "改用「关注直播间 / 进店铺看看」，勿引导站外交易",
    },
    诱导互动: {
      words: ["不赞不发", "必须点关注"],
      safe: "改用「喜欢的话点个赞 / 欢迎关注」，不要胁迫式引导",
    },
  };

  const CUSTOM_WORDS_KEY = "toolbox_custom_words_v1";
  let customWords = storageGet(CUSTOM_WORDS_KEY, []);
  if (!Array.isArray(customWords)) customWords = [];

  function wordCategoryMap() {
    const map = new Map();
    Object.keys(WORD_LIB).forEach(function (cat) {
      WORD_LIB[cat].words.forEach(function (w) {
        if (!map.has(w)) map.set(w, cat);
      });
    });
    customWords.forEach(function (w) {
      if (!map.has(w)) map.set(w, "自定义词");
    });
    return map;
  }

  function regexEscape(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function findMatches(text) {
    const map = wordCategoryMap();
    const words = Array.from(map.keys()).filter(function (w) {
      return w && w.length > 0;
    });
    if (!words.length) return [];
    // 长词优先，避免「最」抢先匹配掉「全网最低」
    words.sort(function (a, b) {
      return b.length - a.length;
    });
    const re = new RegExp(words.map(regexEscape).join("|"), "g");
    const matches = [];
    let m;
    let lastEnd = -1;
    while ((m = re.exec(text)) !== null) {
      if (m.index < lastEnd) continue; // 跳过重叠
      matches.push({ index: m.index, word: m[0], category: map.get(m[0]) || "自定义词" });
      lastEnd = m.index + m[0].length;
      if (m[0].length === 0) re.lastIndex++;
    }
    return matches;
  }

  function renderCustomWords() {
    const list = $("customWordsList");
    list.innerHTML = "";
    if (!customWords.length) {
      list.appendChild(el("span", "pill", "暂无自定义词"));
      return;
    }
    customWords.forEach(function (w) {
      const tag = el("span", "word-tag", w);
      tag.title = "点击移除";
      tag.addEventListener("click", function () {
        customWords = customWords.filter(function (x) {
          return x !== w;
        });
        storageSet(CUSTOM_WORDS_KEY, customWords);
        renderCustomWords();
      });
      list.appendChild(tag);
    });
  }

  function checkScript() {
    const text = $("scriptInput").value;
    const stats = $("scriptStats");
    const highlight = $("scriptHighlight");
    stats.innerHTML = "";

    const chars = text.replace(/\s/g, "").length;
    const minutes = chars / 220;
    const totalSeconds = Math.round(minutes * 60);
    const mm = Math.floor(totalSeconds / 60);
    const ss = totalSeconds % 60;
    const durationText = mm + " 分 " + String(ss).padStart(2, "0") + " 秒";

    const matches = findMatches(text);
    const byCat = {};
    matches.forEach(function (m) {
      byCat[m.category] = (byCat[m.category] || 0) + 1;
    });
    const catCount = Object.keys(byCat).length;

    // 高亮预览：对原文逐段转义，避免 XSS
    if (!text) {
      highlight.innerHTML = '<span style="color:#9ca3af;">检测后在此显示高亮结果…</span>';
    } else {
      let html = "";
      let cursor = 0;
      matches.forEach(function (m) {
        html += escapeHtml(text.slice(cursor, m.index));
        html += "<mark>" + escapeHtml(m.word) + "</mark>";
        cursor = m.index + m.word.length;
      });
      html += escapeHtml(text.slice(cursor));
      highlight.innerHTML = html;
    }

    // 统计卡片
    [
      [String(chars), "总字数"],
      [durationText, "口播时长（220字/分）"],
      [String(matches.length), "违禁词命中"],
      [String(catCount), "涉及分类"],
    ].forEach(function (pair) {
      const box = el("div", "stat-box");
      box.appendChild(el("div", "num", pair[0]));
      box.appendChild(el("div", "lbl", pair[1]));
      stats.appendChild(box);
    });

    // 命中分类统计 + 安全替代建议
    const detail = el("div");
    detail.style.cssText = "grid-column:1 / -1;background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px 14px;font-size:13px;";
    if (!matches.length) {
      detail.appendChild(el("div", "ok", "未命中内置或自定义违禁词，话术较安全。"));
    } else {
      detail.appendChild(el("div", null, "命中分类统计与安全替代建议："));
      const ul = el("ul");
      ul.style.cssText = "margin:8px 0 0;padding-left:20px;line-height:1.9;";
      Object.keys(byCat).forEach(function (cat) {
        const li = el("li");
        const wordsHit = matches
          .filter(function (m) {
            return m.category === cat;
          })
          .map(function (m) {
            return m.word;
          });
        const uniq = Array.from(new Set(wordsHit));
        li.appendChild(document.createTextNode(cat + " × " + byCat[cat] + "（" + uniq.join("、") + "）→ "));
        const safe = cat === "自定义词" ? "请人工复核该词是否合规" : WORD_LIB[cat].safe;
        const strong = el("b", null, safe);
        strong.style.color = "#047857";
        li.appendChild(strong);
        ul.appendChild(li);
      });
      detail.appendChild(ul);
    }

    // 钩子与节奏提示
    const tips = el("div");
    tips.style.cssText = "margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);color:var(--muted);line-height:1.9;";
    tips.appendChild(el("div", null, "节奏提示：前 3 秒钩子建议控制在 15-22 字，快速抛出利益点。"));
    tips.appendChild(el("div", null, "45-53 秒区间：建议安排核心卖点 / 价格锚点 / 转化引导，避免节奏拖沓。"));
    detail.appendChild(tips);
    stats.appendChild(detail);
  }

  function initScriptTab() {
    $("checkScriptBtn").addEventListener("click", checkScript);

    $("addWordBtn").addEventListener("click", function () {
      const input = $("customWordsInput");
      const parts = input.value.split(/[\s,，、;；]+/).filter(Boolean);
      if (!parts.length) return;
      let added = 0;
      parts.forEach(function (w) {
        w = w.trim();
        if (w && customWords.indexOf(w) === -1) {
          customWords.push(w);
          added++;
        }
      });
      storageSet(CUSTOM_WORDS_KEY, customWords);
      input.value = "";
      renderCustomWords();
      if (added) setStatusHint("已添加 " + added + " 个词");
    });

    $("customWordsInput").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        $("addWordBtn").click();
      }
    });

    // 用描述行做轻量提示，不侵入布局
    function setStatusHint(msg) {
      const desc = $("customWordsList").parentElement.querySelector(".desc");
      if (!desc) return;
      const old = desc.getAttribute("data-origin") || desc.textContent;
      desc.setAttribute("data-origin", old);
      desc.textContent = msg;
      setTimeout(function () {
        desc.textContent = old;
      }, 1500);
    }

    renderCustomWords();
  }

  /* =========================================================
   * 5. Tab 4 —— 保本 ROI 计算器
   * ========================================================= */
  const num = (id) => {
    const v = parseFloat($(id).value);
    return isFinite(v) ? v : 0;
  };
  const fmt = (v, digits) => {
    if (!isFinite(v)) return "—";
    return Number(v).toFixed(digits == null ? 2 : digits);
  };

  function computeRoi() {
    // 百分比输入统一转为小数费率
    const gmv = num("roiGmv");
    const refundRate = num("roiRefund") / 100;
    const vatRate = num("roiVat") / 100;
    const adTaxRate = num("roiAdTax") / 100;
    const grossRate = num("roiGross") / 100;
    const fixedRate = num("roiFixed") / 100;
    const otherRate = num("roiOther") / 100;
    const cpsRate = num("roiCps") / 100;
    const opLaborRate = num("roiOpLabor") / 100;
    const outLaborRate = num("roiOutLabor") / 100;
    const targetProfitRate = num("roiTargetProfit") / 100;
    const currentRoi = num("roiCurrent");

    // 无税收入 = 含税 GMV × (1 − 退款率) ÷ (1 + 商品增值税率)
    const netRevenue = (gmv * (1 - refundRate)) / (1 + vatRate);

    // 保本可承受投放费率 = 毛利率 − 固定 − 其他 − CPS − 运营人工 − 外包人工
    const breakEvenAdRate = grossRate - fixedRate - otherRate - cpsRate - opLaborRate - outLaborRate;
    // 保本账号 ROI = (1+增值税率) ÷ ((1−退款率) × (1+广告进项税率) × 保本可承受投放费率)
    const breakEvenRoi = breakEvenAdRate > 0
      ? (1 + vatRate) / ((1 - refundRate) * (1 + adTaxRate) * breakEvenAdRate)
      : Infinity;

    // 目标投放费率 = 保本可承受投放费率 − 目标财务利润率
    const targetAdRate = breakEvenAdRate - targetProfitRate;
    // 目标安全账号 ROI = (1+增值税率) ÷ ((1−退款率) × (1+广告进项税率) × 目标投放费率)
    const targetSafeRoi = targetAdRate > 0
      ? (1 + vatRate) / ((1 - refundRate) * (1 + adTaxRate) * targetAdRate)
      : Infinity;

    // 按当前账号 ROI 正算现金花费与实际投放费率
    const bookSpend = currentRoi > 0 ? gmv / currentRoi : Infinity;
    const cashSpend = bookSpend / (1 + adTaxRate);
    const actualAdRate = netRevenue > 0 ? cashSpend / netRevenue : Infinity;

    // 利润表（各项费率均以无税收入为基数）
    const grossProfit = netRevenue * grossRate;
    const fixedFee = netRevenue * fixedRate;
    const otherFee = netRevenue * otherRate;
    const cpsFee = netRevenue * cpsRate;
    const laborFee = netRevenue * (opLaborRate + outLaborRate);
    const financeProfit = grossProfit - fixedFee - otherFee - cpsFee - laborFee - cashSpend;
    const financeProfitRate = netRevenue > 0 ? financeProfit / netRevenue : 0;

    const result = $("roiResult");
    result.innerHTML = "";

    const lines = el("div", "roi-lines");
    function line(label, value, highlight) {
      const row = el("div", "roi-line");
      row.appendChild(el("span", null, label));
      const b = el("b", null, value);
      if (highlight === "bad") b.style.color = "var(--danger)";
      if (highlight === "good") b.style.color = "var(--primary-dark)";
      row.appendChild(b);
      lines.appendChild(row);
    }
    function section(title) {
      const h = el("div", "roi-verdict");
      h.style.cssText = "margin:10px 0 2px;font-weight:700;color:#0f766e;";
      h.textContent = title;
      lines.appendChild(h);
    }

    section("一、无税收入与投放阈值");
    line("无税收入（含税 GMV 扣退款、除增值税）", fmt(netRevenue) + " 元", "good");
    line("保本可承受投放费率", fmt(breakEvenAdRate * 100, 2) + "%", breakEvenAdRate > 0 ? "good" : "bad");
    line("保本账号 ROI", isFinite(breakEvenRoi) ? fmt(breakEvenRoi) : "无法保本（投放费率≤0）", isFinite(breakEvenRoi) ? "good" : "bad");
    line("目标投放费率（保本费率 − 目标利润率）", fmt(targetAdRate * 100, 2) + "%", targetAdRate > 0 ? "good" : "bad");
    line("目标安全账号 ROI", isFinite(targetSafeRoi) ? fmt(targetSafeRoi) : "目标利润率过高，无法达到", isFinite(targetSafeRoi) ? "good" : "bad");

    section("二、按当前账号 ROI 正算");
    line("账面总花费（GMV ÷ 当前 ROI）", isFinite(bookSpend) ? fmt(bookSpend) + " 元" : "—");
    line("账户现金花费（账面花费 ÷ 1+进项税）", isFinite(cashSpend) ? fmt(cashSpend) + " 元" : "—");
    line("实际投放费率（现金花费 ÷ 无税收入）", isFinite(actualAdRate) ? fmt(actualAdRate * 100, 2) + "%" : "—");

    section("三、财务利润表（费率均基于无税收入）");
    line("毛利额", fmt(grossProfit) + " 元", "good");
    line("固定费用", "− " + fmt(fixedFee) + " 元");
    line("其他费用", "− " + fmt(otherFee) + " 元");
    line("CPS 费用", "− " + fmt(cpsFee) + " 元");
    line("人工费用（运营 + 外包）", "− " + fmt(laborFee) + " 元");
    line("账户现金花费", "− " + fmt(cashSpend) + " 元");
    line("财务利润额", fmt(financeProfit) + " 元", financeProfit >= 0 ? "good" : "bad");
    line("财务利润率", fmt(financeProfitRate * 100, 2) + "%", financeProfitRate >= 0 ? "good" : "bad");

    result.appendChild(lines);

    const verdict = el("div", "roi-verdict");
    if (breakEvenAdRate <= 0) {
      verdict.textContent = "各项费率之和已吞噬毛利，保本投放费率≤0，任何投放都会亏损，请调整费率结构。";
      verdict.style.color = "var(--danger)";
    } else if (targetAdRate <= 0) {
      verdict.textContent = "目标财务利润率 ≥ 保本投放费率，无安全投放空间，请降低目标利润率或优化费率结构。";
      verdict.style.color = "var(--danger)";
    } else if (!isFinite(actualAdRate)) {
      verdict.textContent = "当前账号 ROI 需大于 0 才能正算花费与利润。";
      verdict.style.color = "var(--danger)";
    } else if (actualAdRate <= targetAdRate) {
      verdict.textContent = "当前实际投放费率 " + fmt(actualAdRate * 100, 2) + "% ≤ 目标投放费率 " + fmt(targetAdRate * 100, 2) + "%，财务利润率达标（当前 " + fmt(financeProfitRate * 100, 2) + "%）。";
      verdict.style.color = "var(--primary-dark)";
    } else if (actualAdRate <= breakEvenAdRate) {
      verdict.textContent = "当前实际投放费率 " + fmt(actualAdRate * 100, 2) + "% 高于目标但低于保本费率 " + fmt(breakEvenAdRate * 100, 2) + "%，仍有微利（当前财务利润率 " + fmt(financeProfitRate * 100, 2) + "%）。";
      verdict.style.color = "#b45309";
    } else {
      verdict.textContent = "当前实际投放费率 " + fmt(actualAdRate * 100, 2) + "% 已超过保本费率 " + fmt(breakEvenAdRate * 100, 2) + "%，账号处于亏损状态（当前财务利润率 " + fmt(financeProfitRate * 100, 2) + "%）。";
      verdict.style.color = "var(--danger)";
    }
    result.appendChild(verdict);
  }

  function initRoiTab() {
    [
      "roiGmv", "roiRefund", "roiVat", "roiAdTax", "roiGross", "roiFixed",
      "roiOther", "roiCps", "roiOpLabor", "roiOutLabor", "roiTargetProfit", "roiCurrent",
    ].forEach(function (id) {
      $(id).addEventListener("input", computeRoi);
    });
    computeRoi();
  }

  /* =========================================================
   * 6. Tab 5 —— 视频首秒加 Logo
   * ========================================================= */
  function initLogoTab() {
    const btn = $("logoSubmitBtn");
    const logoStatus = $("logoStatus");
    const logoStatusText = $("logoStatusText");

    btn.addEventListener("click", async function () {
      const videoFile = $("logoVideoFile").files[0];
      const logoFile = $("logoImgFile").files[0];

      if (!videoFile || !logoFile) {
        setStatus(logoStatus, logoStatusText, "请先选择源视频和 Logo 图片。", "err", false);
        return;
      }

      const fd = new FormData();
      fd.append("video", videoFile);
      fd.append("logo", logoFile);
      fd.append("duration", $("logoDuration").value || "1.5");
      fd.append("position", $("logoPos").value);
      const scalePercent = parseFloat($("logoScale").value) || 18;
      fd.append("scale", String(scalePercent / 100)); // 后端接收 0-1 的比例

      btn.disabled = true;
      setStatus(logoStatus, logoStatusText, "正在合成加水印视频，请稍候…", null, true);
      try {
        const resp = await fetch("/api/video-logo", { method: "POST", body: fd });
        if (!resp.ok) {
          let detail = "处理失败（HTTP " + resp.status + "）";
          try {
            const ct = resp.headers.get("content-type") || "";
            if (ct.indexOf("application/json") !== -1) {
              const j = await resp.json();
              detail = j.detail || detail;
            } else {
              detail = (await resp.text()) || detail;
            }
          } catch (e) {
            /* 保留默认错误 */
          }
          throw new Error(detail);
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "logo-output.mp4";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 60000);
        setStatus(logoStatus, logoStatusText, "处理完成，已自动开始下载。", "ok", false);
      } catch (err) {
        setStatus(logoStatus, logoStatusText, "处理失败：" + err.message, "err", false);
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* =========================================================
   * 7. Tab 6 —— 电商高频导航
   * ========================================================= */
  const NAV_KEY = "toolbox_custom_nav_v1";
  const DEFAULT_NAVS = [
    { name: "巨量百应", url: "https://buyin.jinritemai.com/" },
    { name: "抖店商家后台", url: "https://fxg.jinritemai.com/" },
    { name: "巨量千川", url: "https://qianchuan.jinritemai.com/" },
    { name: "抖音电商罗盘", url: "https://compass.jinritemai.com/" },
    { name: "飞瓜数据", url: "https://www.feigua.cn/" },
    { name: "蝉管家", url: "https://www.chanmama.com/" },
    { name: "飞书妙记", url: "https://www.feishu.cn/minutes" },
    { name: "小红书创作平台", url: "https://creator.xiaohongshu.com/" },
    { name: "Gemini 网页端", url: "https://gemini.google.com/" },
    { name: "本地电商运营工作台", url: "/ops-hub/" },
  ];
  let customNavs = storageGet(NAV_KEY, []);
  if (!Array.isArray(customNavs)) customNavs = [];

  function renderNavGrid() {
    const grid = $("navGrid");
    grid.innerHTML = "";
    const all = DEFAULT_NAVS.map(function (n) {
      return { name: n.name, url: n.url, fixed: true };
    }).concat(
      customNavs.map(function (n) {
        return { name: n.name, url: n.url, fixed: false };
      })
    );

    all.forEach(function (nav) {
      const card = el("a", "nav-card");
      card.href = nav.url;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
      card.title = nav.url;

      const ico = el("div", "ico");
      const badge = el("span", null, String(nav.name || "?").trim().charAt(0).toUpperCase());
      badge.style.cssText = "font-weight:800;color:var(--primary-dark);font-size:15px;";
      ico.appendChild(badge);
      card.appendChild(ico);
      card.appendChild(el("div", "name", nav.name));
      card.appendChild(el("div", "url", nav.url));

      if (!nav.fixed) {
        const del = el("button", "del", "×");
        del.type = "button";
        del.title = "删除该导航";
        del.addEventListener("click", function (e) {
          e.preventDefault();
          e.stopPropagation();
          customNavs = customNavs.filter(function (n) {
            return !(n.name === nav.name && n.url === nav.url);
          });
          storageSet(NAV_KEY, customNavs);
          renderNavGrid();
        });
        card.appendChild(del);
      }
      grid.appendChild(card);
    });
  }

  function initNavTab() {
    $("addNavBtn").addEventListener("click", function () {
      const nameInput = $("navNameInput");
      const urlInput = $("navUrlInput");
      const name = nameInput.value.trim();
      let url = urlInput.value.trim();
      if (!name || !url) return;
      if (!/^https?:\/\//i.test(url)) url = "https://" + url;
      customNavs.push({ name: name, url: url });
      storageSet(NAV_KEY, customNavs);
      nameInput.value = "";
      urlInput.value = "";
      renderNavGrid();
      nameInput.focus();
    });

    [$("navNameInput"), $("navUrlInput")].forEach(function (inp) {
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          $("addNavBtn").click();
        }
      });
    });

    renderNavGrid();
  }

  /* =========================================================
   * 启动
   * ========================================================= */
  function init() {
    initTabs();
    initVideoTab();
    initAudioTab();
    initScriptTab();
    initRoiTab();
    initLogoTab();
    initNavTab();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
