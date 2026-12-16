(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const cloud = document.documentElement.dataset.mode === "cloud";
  const views = {
    ielts: { title: "雅思面板", route: "/sub/ielts/打卡/index.html", bundle: "ielts_html" },
    workout: { title: "利拉德跟练", route: "/sub/workout/利拉德训练跟练器.html", bundle: "workout_html" },
    bci: { title: "脑机接口" }
  };
  const store = {
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); }
      catch { /* Private browsing may disable storage. */ }
    }
  };
  const localChecksKey = "daily_hub_local_checks_v1";
  const checkKey = cloud ? "daily_hub_cloud_checks_v2" : localChecksKey;
  const desktop = location.protocol !== "file:" && !cloud;
  let online = false;
  let cloudBundle = null;
  let data = window.DAILY_HUB_DATA || { days: [] };
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  let activeDate = today;
  let activeMonth = today.slice(0, 7);
  const journalKey = "daily_hub_calendar_notes_v1";
  const savedPassKey = "daily_hub_saved_pass_v1";
  let notes = desktop ? {} : store.get(journalKey, {});
  let notesReady = !desktop;
  let timelineMode = false;
  const drafts = new Map();
  let activeView = "today";
  let toastTimer;
  let updating = false;
  let panelGeneration = 0;
  const panels = new Map();

  function element(tag, text, cls) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (cls) item.className = cls;
    return item;
  }

  function linkView(view, label) {
    const link = element("a", label);
    link.href = "#" + view;
    return link;
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const dark = theme === "dark";
    $("theme").textContent = dark ? "☀" : "☾";
    $("theme").title = dark ? "切换到浅色" : "切换到深色";
    $("theme").setAttribute("aria-label", $("theme").title);
    document.querySelector('meta[name="theme-color"]').content = dark ? "#111214" : "#eeece7";
  }

  function toast(text) {
    $("toast").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 5000);
  }

  function updateData(value) {
    data = value;
    render();
  }

  function day() {
    return data.days?.find((entry) => entry.date === activeDate);
  }

  function renderCountdowns() {
    $("countdowns").replaceChildren(...(data.countdowns ?? []).map((entry) => {
      const card = element("article", null, "countdown");
      const days = entry.days > 0 ? entry.days + " 天" : entry.days === 0 ? "今天" : "已过";
      const date = element("time", entry.date);
      date.dateTime = entry.date;
      const label = { dec21: "互联网医疗", bci: "脑机接口" }[entry.id] || entry.label;
      card.append(element("span", label), element("strong", days), date);
      return card;
    }));
  }

  function selectDate(dateStr, scroll = true) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    activeDate = dateStr;
    activeMonth = dateStr.slice(0, 7);
    render();
    if (scroll) {
      $("days").querySelector(`[data-date="${activeDate}"]`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }

  function renderJumps() {
    const days = data.days ?? [];
    if (!days.length) { $("jumps").replaceChildren(); return; }
    const available = new Set(days.map((entry) => entry.date));
    const milestones = [
      [data.default_active_date, "近期聚焦"],
      ["2026-12-14", "互联网医疗 12/14"],
      ["2026-12-23", "互联网医疗考 12/23"],
      ["2026-12-24", "脑机接口 12/24"],
      ["2027-01-06", "寒假冲雅 01/06"],
      ["2027-01-11", "全真模考 01/11"],
      ["2027-01-23", "雅思首考 01/23"]
    ];
    const items = [];
    const seen = new Set();
    for (const [dt, label] of milestones) {
      if (!dt || !available.has(dt) || seen.has(dt)) continue;
      seen.add(dt);
      const btn = element("button", label, "button small");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(dt === activeDate));
      if (dt === activeDate) btn.style.borderColor = "var(--accent-border)";
      btn.addEventListener("click", () => selectDate(dt, true));
      items.push(btn);
    }
    const picker = element("input", null, "jump-date");
    picker.type = "date";
    picker.value = activeDate || days[0].date;
    picker.setAttribute("aria-label", "跳到指定日期");
    picker.addEventListener("change", () => selectDate(picker.value, true));
    items.push(picker);
    $("jumps").replaceChildren(...items);
  }

  function tasksFor(entry) {
    return entry?.checklist ?? (entry?.timeline ?? []).filter((block) => block.kind === "task");
  }

  function isComplete(block, checks) {
    return online ? !!block.done : (checks[block.slot_id] ?? !!block.done);
  }

  function shortTitle(title) {
    const text = title.replace(/^[^\p{L}\p{N}]+/u, "");
    if (text.startsWith("互联网医疗")) return text;
    if (text.includes("期末考突击")) return "互联网医疗";
    const workout = text.match(/^利拉德训练.*Day\s*(\d+)/);
    if (workout) return "利拉德 · 第 " + workout[1] + " 练";
    if (text.startsWith("脑机接口")) {
      const topic = text.replace(/^脑机接口(?:原理)?\s*·\s*/, "").replace(/^脑机 · /, "");
      return "脑机接口 · " + topic;
    }
    const match = text.match(/^雅思\[(.+?)\]\s*·\s*(.*)/);
    if (!match) return title;
    const [, subject, task] = match;
    const label = subject === "其他" ? "雅思" : subject;
    const test = task.match(/剑桥(\d+)\s*Test(\d+)(?:\s*(Section|Passage)([\d+]+))?/);
    if (test && (subject !== "写作" || task.includes("Writing"))) {
      const part = test[3] ? " " + test[3][0] + test[4] : "";
      return label + " · 剑" + test[1] + " T" + test[2] + part;
    }
    const essay = task.match(/T([12])-\d+/);
    if (essay) return (/提纲/.test(task) ? "列提纲" : essay[1] === "1" ? "小作文" : "大作文") + " · " + essay[0];
    const rules = [
      [/背新词.*?(\d+) 个/, "背单词 · $1 个"],
      [/只复习旧词/, "复习旧词"],
      [/复习本周全部新词/, "复习新词和错词"],
      [/只复习错题本/, "复习错词"],
      [/^精析/, label + " · 分析错题"],
      [/^周复盘/, "雅思 · 周复盘"],
      [/^题型【选择题/, "阅读 · 选择与匹配"],
      [/^看人工批改/, "复盘批改反馈"],
      [/高频错词/, "复习高频错词"],
      [/^打开网页.*新题库/, "查看雅思新题库"],
      [/^对答案/, "核对并记录成绩"],
      [/^通读.*错题本/, "听读错题复盘"],
      [/^背写作模板/, "背模板 · 复习错句"],
      [/^各写 1 段/, "练开头和概述"],
      [/^复看所有批改/, "整理写作错题"],
      [/^针对最弱/, "大作文专项练习"],
      [/^考完立刻/, "记录考题"],
      [/英文播客/, "听英文播客"],
      [/^小作文：剑桥(\d+) Test(\d+)/, "小作文 · 剑$1 T$2"],
      [/Part2 素材\s*(#[\d#/–]+)/, "口语 · P2 $1"],
      [/完整模拟口试/, "口语 · 全套模拟"],
      [/新题库 Part2\/3/, "口语 · P2/3 录音"],
      [/新题库 Part2 4 题/, "口语 · P2/3 新题"],
      [/新题库 Part2 全部/, "口语 · P2 提纲"],
      [/新题库 Part1 全部/, "口语 · P1/2 复习"],
      [/(\d+) 个 Part([12])/, "口语 · P$2 练 $1 题"],
      [/Part([123])[^，：]*?(\d+) 题/, "口语 · P$1 练 $2 题"],
      [/Part([123]).*?(\d+) 个话题/, "口语 · P$1 练 $2 题"],
      [/Part([123])【/, "口语 · P$1 话题练习"],
      [/确认考点/, "确认考点和路线"],
      [/准备好身份证件/, "准备考试用品"],
      [/带好报名/, "带证件去考试"]
    ];
    for (const [pattern, replacement] of rules) {
      const found = task.match(pattern);
      if (found) return found[0].replace(pattern, replacement);
    }
    return label + " · " + task.split(/[（，；：。]/)[0].replace(/Part(\d)/g, "P$1");
  }

  const editKey = "daily_hub_slot_edits_v1";
  let edits = store.get(editKey, {});
  let editing = null;

  function originalText(block) {
    // A running local server may still use the previous plan parser.
    const heading = block.subject === "bci" && block.subtitle?.match(/^【([^】]+)】/);
    const title = shortTitle(heading ? "脑机接口 · " + heading[1] : block.title);
    if (block.subject === "dec21_exam" && title === "互联网医疗") {
      return { title, detail: "12 月 23 日开卷考试" };
    }
    const full = !["bci", "dec21_exam"].includes(block.subject) && title !== block.title && block.title;
    return { title, detail: [full, heading ? block.subtitle.slice(heading[0].length) : block.subtitle, block.detail].filter(Boolean).join("\n") };
  }

  function taskText(block) {
    return edits[block.slot_id] ?? originalText(block);
  }

  function fillEditor(value) {
    $("edit-title").value = value.title;
    $("edit-detail").value = value.detail;
  }

  function editTask(block, date) {
    editing = block;
    $("edit-heading").textContent = "编辑任务 · " + date;
    $("edit-status").textContent = online ? "保存后将同步到本机与 iPad / 手机端。" : "仅修改当天这一项，保存在当前浏览器。";
    fillEditor(taskText(block));
    $("edit-slot").showModal();
    $("edit-title").focus();
  }

  $("edit-reset").addEventListener("click", () => fillEditor(originalText(editing)));
  $("edit-slot").addEventListener("close", () => {
    editing = null;
    $("edit-slot-form").reset();
  });
  $("edit-slot-form").addEventListener("submit", event => {
    event.preventDefault();
    const target = editing;
    if (!target) return;
    const value = { title: $("edit-title").value.trim(), detail: $("edit-detail").value.trim() };
    const original = originalText(target);
    const isReset = value.title === original.title && value.detail === original.detail.trim();
    const finishLocal = (next) => {
      try { localStorage.setItem(editKey, JSON.stringify(next)); }
      catch { /* ignore quota */ }
      edits = next;
      $("edit-slot").close();
      render();
      toast("任务已保存");
    };
    if (online) {
      runAction(event.submitter, async () => {
        const res = await loadJson("/api/slot-edits", isReset
          ? { slot_id: target.slot_id, reset: true }
          : { slot_id: target.slot_id, title: value.title, detail: value.detail });
        finishLocal(res.edits || {});
      }, (msg) => { $("edit-status").textContent = msg; });
      return;
    }
    const next = { ...edits };
    if (isReset) delete next[target.slot_id];
    else next[target.slot_id] = value;
    try { localStorage.setItem(editKey, JSON.stringify(next)); }
    catch { $("edit-status").textContent = "保存失败，请检查浏览器存储空间和权限。"; return; }
    finishLocal(next);
  });

  function renderDates(checks) {
    const [year, month] = activeMonth.split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const entries = new Map((data.days ?? []).map((entry) => [entry.date, entry]));
    $("month-title").textContent = year + "年 " + month + "月";
    const cells = Array.from({ length: Math.ceil((offset + monthLength) / 7) * 7 }, (_, index) => {
      const date = new Date(Date.UTC(year, month - 1, index - offset + 1));
      const dateStr = date.toISOString().slice(0, 10);
      const tasks = tasksFor(entries.get(dateStr));
      const note = notes[dateStr];
      const button = element("button", null, "month-cell");
      button.type = "button";
      button.dataset.date = dateStr;
      button.classList.toggle("outside-month", date.getUTCMonth() !== month - 1);
      button.setAttribute("aria-pressed", String(dateStr === activeDate));
      if (dateStr === today) button.setAttribute("aria-current", "date");
      button.setAttribute("aria-label", dateStr + (tasks.length ? "，" + tasks.length + " 项待办" : "") + (note ? "，有记录" : ""));
      const dayNumber = element("span", String(date.getUTCDate()), "month-day-number");
      button.append(dayNumber);
      const limit = note ? 5 : 6;
      for (const task of tasks.slice(0, limit)) {
        const value = taskText(task);
        const label = task.subject === "bci" && !edits[task.slot_id]
          ? value.title.replace("脑机接口 · ", "脑机接口 ").replace(/第([一二三四五六七八九])章/, (_, n) => "一二三四五六七八九".indexOf(n) + 1 + "章").replace(" · ", " ")
          : value.title;
        const item = element("span", label, "month-task");
        item.dataset.editSlot = task.slot_id;
        item.dataset.subject = task.subject || "";
        item.classList.toggle("done", isComplete(task, checks));
        item.title = "点击编辑 · " + value.title;
        button.append(item);
      }
      if (tasks.length > limit) button.append(element("span", "另有 " + (tasks.length - limit) + " 项", "month-more"));
      if (note) button.append(element("span", note.split("\n")[0], "month-note"));
      return button;
    });
    $("days").replaceChildren(...cells);
  }

  function renderSlot(block, checks) {
    const checked = isComplete(block, checks);
    const row = element("article", null, checked ? "slot done" : "slot");
    row.dataset.subject = block.subject || "";
    const main = element("div", null, "slot-main");
    const title = element("div", null, "slot-head");
    const value = taskText(block);
    if (block.kind === "task") {
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.checked = checked;
      checkbox.dataset.slot = block.slot_id;
      checkbox.setAttribute("aria-label", "完成 " + value.title);
      title.append(checkbox);
    }
    if (timelineMode && block.start && block.end) {
      title.append(element("time", block.start + "–" + block.end));
    }
    title.append(element("strong", value.title));
    main.append(title);
    if (block.kind === "task" && block.subject !== "workout") {
      const meta = element("div", null, "slot-meta");
      meta.append(element("span", block.requires_pc ? "🏠 回家电脑" : "📱 校内iPad可做", "slot-badge " + (block.requires_pc ? "pc" : "ipad")));
      if (block.min) meta.append(element("span", block.min + "m", "slot-badge"));
      main.append(meta);
    }
    const detail = value.detail;
    if (detail) {
      const info = element("details");
      info.append(element("summary", "详情"), element("p", detail));
      main.append(info);
    }
    const actions = element("div", null, "slot-actions");
    if (block.kind === "task") {
      const edit = element("button", "编辑", "slot-edit");
      edit.type = "button";
      edit.setAttribute("aria-label", "编辑 " + value.title);
      edit.addEventListener("click", () => editTask(block, activeDate));
      actions.append(edit);
    }
    if (views[block.subject]) actions.append(linkView(block.subject, "打开"));
    row.append(main, actions);
    return row;
  }

  function dayContextSummary(entry) {
    if (!entry) return "吃饭、午休，任务之间留一点缓冲。";
    const parts = [];
    const classes = (entry.timeline ?? []).filter((b) => b.kind === "class");
    if (classes.length) parts.push("🎓 " + classes.length + " 节固定课");
    const games = (entry.timeline ?? []).filter((b) => b.kind === "blazers");
    if (games.length) parts.push("🏀 开拓者 " + games[0].start);
    if (timelineMode && entry.effective_wake && entry.sleep_time) parts.push("作息 " + entry.effective_wake + "–" + entry.sleep_time);
    parts.push("吃饭、午休留缓冲");
    return parts.join(" · ");
  }

  function render() {
    const entry = day();
    $("agenda-title").textContent = activeDate + (entry?.weekday ? " · " + entry.weekday : "");
    $("day-meta").textContent = dayContextSummary(entry);
    $("view-mode").hidden = !entry;
    $("view-mode").textContent = timelineMode ? "切回清单" : "时间轴";
    $("view-mode").setAttribute("aria-pressed", String(timelineMode));
    $("day-actions").hidden = !online || activeView !== "today";
    $("light-mode").hidden = !online || !entry;
    const light = entry?.banners?.some((line) => line.includes("轻载模式")) ?? false;
    $("light-mode").textContent = light ? "恢复常规" : "轻载模式";
    $("light-mode").setAttribute("aria-pressed", String(light));
    renderCountdowns();
    renderJumps();
    const checks = store.get(checkKey, {});
    renderDates(checks);
    const listBlocks = timelineMode ? (entry?.timeline ?? []) : tasksFor(entry);
    const slots = listBlocks.map((block) => renderSlot(block, checks));
    $("timeline").replaceChildren(...(slots.length ? slots : [element("p", "这一天暂无待办。", "small-row muted")]));
    $("journal-text").value = drafts.get(activeDate) ?? notes[activeDate] ?? "";
    $("journal-text").disabled = $("journal-save").disabled = !notesReady;
    $("journal-status").textContent = drafts.has(activeDate) ? "有未保存的修改" : "";
    $("games").replaceChildren(...(data.blazers?.upcoming ?? []).slice(0, 4).map((game) => {
      const row = element("div", null, "game-chip");
      const kickoff = [game.date.slice(5), game.start].filter(Boolean).join(" · ");
      row.append(element("strong", game.matchup), element("span", kickoff, "muted"));
      return row;
    }));
    $("games-card").hidden = !$("games").children.length;
    $("chats").replaceChildren(...(cloud ? [] : (data.chats ?? []).slice(0, 4)).map((chat) => {
      const row = element("div", null, "small-row");
      row.append(element("strong", chat.title), element("span", chat.last_user || chat.last_active || "", "muted"));
      return row;
    }));
    $("chat-card").hidden = !$("chats").children.length;
    $("connection").textContent = cloud ? "手机网页版" : online ? "本地服务在线" : "离线快照";
    $("sync-card").querySelector(".actions").hidden = !online;
    const icloud = data.icloud ?? {};
    const synced = icloud.pushed?.length ?? 0;
    const syncLabel = cloud ? "加密快照" : icloud.read_ok ? "已读取 iCloud 日历" : icloud.configured ? "iCloud 已配置" : "iCloud 未配置";
    $("sync-status").textContent = [syncLabel, data.generated_at, synced ? "本次推送 " + synced + " 天" : ""].filter(Boolean).join(" · ");
  }

  function setCloudFields(status) {
    const form = $("cloud-form");
    form.elements.passcode.required = !status.hub_passcode_set;
    form.elements.passcode.placeholder = status.hub_passcode_set ? "留空沿用已保存口令" : "设置专用于此网站的口令";
    form.elements.auto.checked = !!status.cloud_auto;
    $("show-passcode").hidden = !status.hub_passcode_set;
  }

  async function loadJson(path, body) {
    const opts = { cache: "no-store" };
    if (body !== undefined) Object.assign(opts, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    const response = await fetch(path, opts);
    const result = await response.json();
    if (!response.ok || result.ok === false) throw new Error(result.error || "请求失败");
    return result;
  }

  async function runAction(button, operation, onError = toast) {
    if (updating) return;
    updating = true;
    if (button) button.disabled = true;
    try { await operation(); }
    catch (error) { onError(error.message || "操作失败，请重试。"); }
    finally {
      updating = false;
      if (button) button.disabled = false;
    }
  }

  function updateSchedule(button, path, body, success) {
    return runAction(button, async () => {
      const result = await loadJson(path, body);
      updateData(result.data);
      toast(typeof success === "function" ? success(result.data) : success);
      if (result.cloud?.error) toast("排程已更新 · 手机网站：" + result.cloud.error);
    });
  }

  function inlineText(text) {
    return text.replace(/!?(\[([^\]]+)\])\((?:[^()]|\([^()]*\))*\)/g, "$2")
      .replaceAll("<br>", " ").replaceAll("**", "").replaceAll("`", "");
  }

  function renderMarkdown(source) {
    const reader = element("article", null, "reader");
    const lines = (source || "").split(/\r?\n/);
    let target = reader;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || /^---+$/.test(line)) continue;
      if (line === "<details>" || line.startsWith("<details")) {
        const det = element("details");
        det.style.margin = "14px 0";
        det.style.padding = "10px 14px";
        det.style.border = "1px solid var(--border)";
        det.style.borderRadius = "10px";
        target.append(det);
        target = det;
        continue;
      }
      if (line === "</details>") {
        target = reader;
        continue;
      }
      if (line.startsWith("<summary>") && line.endsWith("</summary>")) {
        const sum = element("summary", line.slice(9, -10).trim());
        sum.style.cursor = "pointer";
        sum.style.fontWeight = "600";
        sum.style.color = "var(--accent)";
        target.append(sum);
        continue;
      }
      if (line.startsWith("```")) {
        const code = [];
        while (++i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i]);
        if (!line.includes("mermaid")) target.append(element("pre", code.join("\n")));
      } else if (line.startsWith("|")) {
        const wrapper = element("div", null, "table-scroll");
        const table = element("table");
        const tbody = table.createTBody();
        const header = table.createTHead().insertRow();
        const cells = (row) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/);
        for (const value of cells(line)) header.append(element("th", inlineText(value.trim())));
        while (lines[i + 1]?.trim().startsWith("|")) {
          const next = lines[++i];
          if (/^\s*\|[\s:|-]+$/.test(next)) continue;
          const row = tbody.insertRow();
          for (const value of cells(next)) row.append(element("td", inlineText(value.trim())));
        }
        wrapper.append(table);
        target.append(wrapper);
      } else {
        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) target.append(element("h" + Math.min(heading[1].length + 1, 6), inlineText(heading[2])));
        else target.append(element("p", inlineText(line.replace(/^>\s*/, ""))));
      }
    }
    return reader;
  }

  async function makePanel(key, container) {
    if (!online && !cloud) {
      container.append(element("p", "请双击「打开每日总控台.vbs」启动本地工作台。", "muted"));
      return;
    }
    if (key !== "bci") {
      const view = views[key];
      const frame = element("iframe");
      frame.title = view.title;
      if (cloud) frame.srcdoc = cloudBundle?.[view.bundle] || "<p>此快照没有该面板。</p>";
      else frame.src = view.route;
      container.append(frame);
      return;
    }
    const source = cloud ? cloudBundle : await loadJson("/api/bci-docs");
    const actions = element("div", null, "actions doc-row");
    const reader = element("div");
    const bciPpts = source.bci_ppts || {};
    const guidedSet = new Set((source.chapter_guides ?? []).map((g) => g.chapter));
    const extraPptDocs = Object.keys(bciPpts)
      .filter((ch) => !guidedSet.has(ch))
      .map((ch) => [ch + " PPT原文", "", bciPpts[ch]]);
    const docs = [
      ["复习规划", source.bci_plan_md, []],
      ...(source.chapter_guides ?? []).map((g) => [g.label, g.md, bciPpts[g.chapter] || []]),
      ...extraPptDocs,
      ["前六章考点", source.bci_guide_md, []],
    ];
    for (const [label, md, slides] of docs) {
      const button = element("button", label, "button small");
      button.type = "button";
      button.addEventListener("click", () => {
        for (const choice of actions.querySelectorAll("button")) choice.setAttribute("aria-pressed", String(choice === button));
        const nodes = [];
        if (slides && slides.length) {
          const box = element("details", null, "ppt-box");
          if (!md) box.open = true;
          box.append(element("summary", "📄 展开「" + label + "」对应 PPT 每页原文（共 " + slides.length + " 页）"));
          for (const s of slides) {
            const row = element("div", null, "ppt-slide");
            row.append(element("b", "P" + s.page), document.createTextNode(s.text));
            box.append(row);
          }
          nodes.push(box);
        }
        if (md) nodes.push(renderMarkdown(md));
        reader.replaceChildren(...nodes);
      });
      actions.append(button);
    }
    container.append(actions);
    if (!cloud) {
      const deckList = element("div", null, "actions doc-row");
      for (const filename of source.ppts) {
        const button = element("button", "打开 " + filename.replace(/\.pptx$/i, ""), "button small");
        button.type = "button";
        button.addEventListener("click", () => runAction(button, async () => {
          await loadJson("/api/open-ppt", { filename });
          toast("已请求打开 " + filename);
        }));
        deckList.append(button);
      }
      container.append(deckList);
    }
    container.append(reader);
    actions.firstElementChild.click();
  }

  async function showView() {
    if (cloud && !cloudBundle) return;
    const key = location.hash.slice(1);
    activeView = Object.hasOwn(views, key) ? key : "today";
    $("day-actions").hidden = !online || activeView !== "today";
    $("today-view").hidden = activeView !== "today";
    $("panel-view").hidden = activeView === "today";
    for (const item of $("nav").querySelectorAll("a")) {
      if (item.dataset.view === activeView) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    for (const [name, panel] of panels) panel.hidden = name !== activeView;
    if (activeView === "today") return;
    $("panel-title").textContent = views[activeView].title;
    if (panels.has(activeView)) return;
    const view = activeView;
    const generation = panelGeneration;
    const panel = element("div");
    panels.set(view, panel);
    $("panel-content").append(panel);
    try { await makePanel(view, panel); }
    catch (error) {
      if (generation !== panelGeneration) return;
      const retry = element("button", "重新加载面板", "button small");
      retry.type = "button";
      retry.addEventListener("click", () => {
        panel.remove();
        panels.delete(view);
        showView();
      });
      panel.replaceChildren(element("p", error.message, "banner"), retry);
    }
  }

  async function unlock(passcode) {
    if (!window.crypto?.subtle) throw new Error("请用 HTTPS 打开固定网址。");
    const response = await fetch("vault.json", { cache: "no-store" });
    if (!response.ok) throw new Error("还没有可供解锁的排程。");
    const vault = await response.json();
    if (vault.v !== 1 || !Number.isInteger(vault.iter) || vault.iter < 150000 || vault.iter > 2000000) throw new Error("加密文件格式不兼容。");
    const decode = (value) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
    const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passcode), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: decode(vault.salt), iterations: vault.iter }, material,
      { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    try {
      const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(vault.iv) }, key, decode(vault.ct));
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch { throw new Error("口令不正确，或加密文件已损坏。"); }
  }

  function lock() {
    $("edit-slot").close();
    panelGeneration++;
    cloudBundle = null;
    data = { days: [] };
    activeDate = today;
    activeMonth = today.slice(0, 7);
    drafts.clear();
    panels.clear();
    $("panel-content").replaceChildren();
    render();
    $("today-view").hidden = true;
    $("panel-view").hidden = true;
    $("vault").hidden = false;
    $("nav").hidden = true;
    $("lock").hidden = true;
  }

  $("theme").addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    store.set("daily_hub_theme_v2", theme);
    applyTheme(theme);
  });
  $("view-mode").addEventListener("click", () => {
    timelineMode = !timelineMode;
    render();
  });
  $("lock").addEventListener("click", () => {
    try { localStorage.removeItem(savedPassKey); } catch {}
    lock();
  });
  window.addEventListener("hashchange", showView);
  function moveMonth(step) {
    const [year, month] = activeMonth.split("-").map(Number);
    const next = new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 10);
    selectDate(next, false);
  }
  $("month-prev").addEventListener("click", () => moveMonth(-1));
  $("month-next").addEventListener("click", () => moveMonth(1));
  $("month-today").addEventListener("click", () => selectDate(today, false));
  $("days").addEventListener("click", (event) => {
    const button = event.target.closest("[data-date]");
    if (!button) return;
    selectDate(button.dataset.date, false);
    const slot = event.target.dataset.editSlot;
    const task = slot && tasksFor(day()).find(item => item.slot_id === slot);
    if (task) { editTask(task, activeDate); return; }
    $("days").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 1100px)").matches) $("agenda-title").scrollIntoView({ block: "start" });
  });
  $("journal-text").addEventListener("input", (event) => {
    drafts.set(activeDate, event.target.value);
    $("journal-status").textContent = "有未保存的修改";
  });
  $("journal-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const date = activeDate;
    const submitted = $("journal-text").value;
    runAction($("journal-save"), async () => {
      const note = desktop ? (await loadJson("/api/calendar-notes", { date, note: submitted })).note : submitted.trim();
      const next = { ...notes };
      if (note) next[date] = note;
      else delete next[date];
      if (!desktop) localStorage.setItem(journalKey, JSON.stringify(next));
      notes = next;
      if (drafts.get(date) === submitted) drafts.delete(date);
      render();
      if (activeDate === date && !drafts.has(date)) $("journal-status").textContent = "已保存";
    });
  });
  $("timeline").addEventListener("change", (event) => {
    const checkbox = event.target;
    if (!checkbox.dataset.slot) return;
    if (online) {
      if (updating) { render(); return; }
      const checked = checkbox.checked;
      runAction(checkbox, async () => {
        const result = await loadJson("/api/toggle", { slot_id: checkbox.dataset.slot, done: checked });
        updateData(result.data);
        toast("已更新打卡");
      }, (message) => { render(); toast(message); });
    } else {
      const checks = store.get(checkKey, {});
      checks[checkbox.dataset.slot] = checkbox.checked;
      store.set(checkKey, checks);
      render();
    }
  });
  document.querySelectorAll("[data-dialog]").forEach((button) => button.addEventListener("click", () => {
    if (online) $(button.dataset.dialog).showModal();
  }));
  document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
  $("resync").addEventListener("click", (event) => updateSchedule(event.currentTarget, "/api/resync", {}, "已更新排程"));
  $("light-mode").addEventListener("click", (event) => updateSchedule(event.currentTarget, "/api/day-override",
    { date: activeDate, light_mode: event.currentTarget.getAttribute("aria-pressed") !== "true" }, "已更新当天负荷"));
  function iCloudResult(value) {
    const result = value.icloud ?? {};
    if (result.error) return "iCloud 同步失败：" + result.error;
    if (value.days?.some((day) => day.checklist) && result.read_ok) return "已读取 iCloud 日历";
    return result.pushed?.length ? "已同步 " + result.pushed.length + " 天到 iPhone 日历" : "本次没有推送日程，请检查 iCloud 配置。";
  }
  $("push-icloud").addEventListener("click", (event) => updateSchedule(event.currentTarget, "/api/resync", { push_icloud: true }, iCloudResult));
  $("task-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    runAction(event.submitter, async () => {
      const body = Object.fromEntries(new FormData(form));
      body.daily_min = Number(body.daily_min);
      const result = await loadJson("/api/custom-task", body);
      updateData(result.data);
      form.reset();
      $("task-dialog").close();
      toast(result.cloud?.error ? "任务已加入 · 手机网站：" + result.cloud.error : "已加入任务并更新排程");
    });
  });
  $("icloud-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    body.alarm_minutes = Number(body.alarm_minutes);
    runAction(event.submitter, async () => {
      const result = await loadJson("/api/icloud/save", body);
      updateData(result.data);
      $("icloud-form").elements.app_password.value = "";
      $("icloud-dialog").close();
      toast(iCloudResult(result.data));
    });
  });
  $("cloud-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const push = event.submitter?.value === "publish";
    $("cloud-status").textContent = push ? "正在生成并推送加密副本…" : "正在生成加密副本…";
    runAction(event.submitter, async () => {
      const result = await loadJson("/api/cloud/publish", { passcode: form.elements.passcode.value, auto: form.elements.auto.checked, push });
      form.elements.passcode.value = "";
      form.elements.passcode.type = "password";
      setCloudFields(result);
      $("cloud-status").textContent = push
        ? (result.push?.ok ? "已推送加密副本，GitHub Pages 可能需要片刻更新。" : result.push?.error || "推送未完成。")
        : "已生成加密副本。";
    }, (message) => { $("cloud-status").textContent = message; });
  });
  $("show-passcode").addEventListener("click", (event) => {
    runAction(event.currentTarget, async () => {
      const result = await loadJson("/api/cloud/passcode", {});
      const field = $("cloud-form").elements.passcode;
      field.type = "text";
      field.value = result.passcode;
      field.select();
    });
  });
  $("generate-passcode").addEventListener("click", () => {
    const field = $("cloud-form").elements.passcode;
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    field.type = "text";
    field.value = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
    field.select();
  });
  $("cloud-dialog").addEventListener("close", () => {
    const field = $("cloud-form").elements.passcode;
    field.type = "password";
    field.value = "";
  });
  async function applyCloudUnlock(passcode, remember) {
    cloudBundle = await unlock(passcode);
    if (remember) {
      try { localStorage.setItem(savedPassKey, passcode); } catch {}
    }
    notes = { ...(cloudBundle.calendar_notes || {}), ...store.get(journalKey, {}) };
    edits = { ...(cloudBundle.slot_edits || {}), ...store.get(editKey, {}) };
    notesReady = true;
    $("unlock-status").textContent = "";
    $("vault").hidden = true;
    $("nav").hidden = false;
    $("lock").hidden = false;
    updateData(cloudBundle.hub);
    await showView();
  }

  $("unlock-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const field = $("unlock-pass");
    const remember = !!$("remember-pass")?.checked;
    $("unlock-status").textContent = "正在解锁…";
    runAction(event.submitter, async () => {
      const pass = field.value;
      field.value = "";
      await applyCloudUnlock(pass, remember);
    }, (message) => { $("unlock-status").textContent = message; });
  });

  applyTheme(store.get("daily_hub_theme_v2", "dark"));
  if (cloud) {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
    lock();
    let saved = "";
    try { saved = localStorage.getItem(savedPassKey) || ""; } catch {}
    if (saved) {
      $("unlock-status").textContent = "正在自动解锁并同步最新排程…";
      applyCloudUnlock(saved, true).catch(() => {
        try { localStorage.removeItem(savedPassKey); } catch {}
        $("unlock-status").textContent = "已保存口令失效，请重新输入。";
      });
    }
  } else {
    updateData(data);
    if (desktop) {
      loadJson("/api/calendar-notes").then((result) => {
        notes = result.notes;
        notesReady = true;
        render();
      }).catch(() => { $("journal-status").textContent = "暂时无法读取本机记录。"; });
      loadJson("/api/slot-edits").then((result) => {
        if (result.edits && Object.keys(result.edits).length) {
          edits = { ...edits, ...result.edits };
          render();
        }
      }).catch(() => {});
      loadJson("/api/status").then((status) => {
        online = true;
        const form = $("icloud-form");
        form.elements.apple_id.value = status.icloud_apple_id ?? "";
        form.elements.calendar_name.value = status.icloud_calendar ?? "🎯 每日计划";
        form.elements.alarm_minutes.value = status.icloud_alarm ?? 10;
        setCloudFields(status);
        if (status.data) {
          updateData(status.data);
          if (status.data.build_warnings?.length) toast(status.data.build_warnings.join("；"));
        } else render();
      }).catch(() => { online = false; }).finally(showView);
    } else showView();
  }
})();
