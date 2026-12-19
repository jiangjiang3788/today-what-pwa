const DB_KEY = "today_what_db_v5";
const UNDO_KEY = "today_what_undo_v5";
const ENERGY = ["没电", "有一点电", "挺精神", "未设置"];
const SCOPE = ["小任务", "大任务", "工作"];
const MODES = ["once", "repeat"];
const DURATION_OPTIONS = ["全部", "10 分钟内", "10–30 分钟", "30–60 分钟", "1 小时以上"];
const CONTEXT_DURATION_OPTIONS = ["全部", "10 分钟内", "30 分钟内", "1 小时内"];

const emptyDb = () => ({
  version: 5,
  categories: [], items: [], itemExperiences: [], settings: {mediaBaseUrl:"", browserSearch:"baidu", openMode:"auto", device:"auto"},
  groups: [],
  tasks: [],
  records: [],
  taskSignals: [],
  contextPresets: [],
  contextUsage: [],
  deletionLog: [],
  dailyMinutes: {},
  activeTimer: null,
  energy: "全部",
  filters: { screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部", groupId: "全部", categoryId:"全部", value:"全部", range:"daily", tags: [] },
  lastTaskId: null,
  seenByContext: {}
});

let db = emptyDb();
let undoStack = [];
let currentScreen = "home";
let libraryTab = "进行中";
let libraryFilters = { energy: "全部", screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部", value:"全部", mode:"全部", scope:"全部", tags:[] };
let selectedGroupId = "all";
let editorTaskId = null;
let editorReturnScreen = "home";
let editorImageData = "";
let groupEditorId = null;
let manageMode = false;
let selectedIds = new Set();
let pendingImport = null;
let pendingImportSource = "file";
let toastTimer = null;
let confirmAction = null;
let pendingCompletion = null;
let pendingOpinionTaskId = null;
let contextDraft = null;
let homeTrail = [];
let homeTrailIndex = -1;
let homeTrailContext = "";
const volatileStore = {};
let storagePersistFailed = false;
let storageFailureNotified = false;
let storageFailureReason = "";

function storageGet(k) { try { return localStorage.getItem(k); } catch { return volatileStore[k] ?? null; } }
function storageSet(k, v) {
  try {
    localStorage.setItem(k, v);
    if (k === DB_KEY) { storagePersistFailed = false; storageFailureReason = ""; }
    return true;
  } catch (err) {
    volatileStore[k] = String(v);
    if (k === DB_KEY) {
      storagePersistFailed = true;
      storageFailureReason = err?.name || err?.message || "本地存储不可用";
    }
    return false;
  }
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function esc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c])); }
function uid(prefix = "id") { return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function list(v) { return Array.isArray(v) ? [...new Set(v.map(x => String(x).trim()).filter(Boolean))] : String(v || "").split(/[,，]/).map(x => x.trim()).filter(Boolean); }
function now() { return new Date().toISOString(); }
function safeImage(v) { const x = String(v || "").trim(); return /^(https?:\/\/|data:image\/)/i.test(x) ? x : ""; }
function parseMinutes(text) { const n = String(text || "").match(/\d+/g); return n ? Math.round(n.map(Number).reduce((a, b) => a + b, 0) / n.length) : 0; }
function dayKey() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function formatDate(v) { const d = new Date(v); if (isNaN(d)) return ""; return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
function formatTimer(min) { const sec = Math.max(0, Math.floor(min * 60)); return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`; }
function safeId(v) { return String(v || "").trim(); }

function normalizeGroup(g) {
  return {
    id: safeId(g?.id) || uid("group"),
    title: String(g?.title || "").trim(),
    type: g?.type === "open" ? "open" : "finite",
    description: String(g?.description || "").trim(),
    createdAt: g?.createdAt || now(),
    updatedAt: g?.updatedAt || now(),
    deletedAt: g?.deletedAt || null
  };
}

function normalizeResource(r) {
  const type = ["image", "video", "link", "text"].includes(r?.type) ? r.type : "link";
  const value = String(r?.value || r?.url || r?.content || "").trim();
  if (!value) return null;
  if (type !== "text" && !safeHttp(value) && !relativeMedia(value)) return null;
  return { id: safeId(r?.id) || uid("resource"), type, value, title: String(r?.title || "").trim(), ...(type==="video" && (safeHttp(r?.poster)||relativeMedia(r?.poster)) ? {poster:String(r.poster)}:{}) };
}
function lines(v) { return String(v || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean); }
function resourceHtml(task, compact = false) {
  const rs = (task.resources || []).slice(0, compact ? 8 : 12);
  return rs.map(r => { const url = mediaUrl(r.value); if(r.type === "text") return `<p class="task-note">${esc(r.value)}</p>`; if(!url) return "";
    if(r.type === "image") return `<div class="resource-gallery"><a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="${esc(r.title)}" loading="lazy"></a></div>`;
    if(r.type === "video") return `<div class="v5-video"><video controls preload="none" playsinline ${mediaUrl(r.poster)?`poster="${esc(mediaUrl(r.poster))}"`:""} src="${esc(url)}"></video><a href="${esc(url)}" target="_blank" rel="noopener">打开视频</a></div>`;
    return `<div class="resource-links"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(r.title || "资料链接")}</a></div>`; }).join("");
}

function normalizeTask(t) {
  const minutes = Number(t?.minutes)>0 ? Math.min(1440, Number(t.minutes)) : (parseMinutes(t?.duration) || null);
  const mode = MODES.includes(t?.mode) ? t.mode : "repeat";
  const resources = Array.isArray(t?.resources) ? t.resources.map(normalizeResource).filter(Boolean) : [];
  return {
    id: safeId(t?.id) || uid("task"),
    title: String(t?.title || "").trim(),
    mode,
    completedAt: mode === "once" ? (t?.completedAt || null) : null,
    groupId: safeId(t?.groupId) || null,
    sourceTaskId: safeId(t?.sourceTaskId) || null,
    sourceRecordId: safeId(t?.sourceRecordId) || null,
    content: String(t?.content || "").trim(),
    energy: ENERGY.includes(t?.energy) ? t.energy : "未设置",
    scope: SCOPE.includes(t?.scope) ? t.scope : "小任务",
    duration: String(t?.duration || (minutes ? `${minutes} 分钟` : "未设置")),
    minutes,
    note: String(t?.note || "").trim(),
    image: safeImage(t?.image) || relativeMedia(t?.image),
    resources,
    categoryId: safeId(t?.categoryId) || null,
    preference: pref(t?.preference),
    values: list(t?.values),
    actions: normalizeActions(t?.actions),
    originalTitle: String(t?.originalTitle || ""),
    legacyKind: String(t?.legacyKind || ""),
    question: String(t?.question || ""),
    sourceUrl: safeHttp(t?.sourceUrl),
    screen: list(t?.screen),
    place: list(t?.place),
    people: list(t?.people),
    kind: ACTION_KINDS.includes(t?.kind) ? t.kind : "其他",
    tags: list(t?.tags),
    weight: Math.min(3, Math.max(1, Number(t?.weight) || 1)),
    createdAt: t?.createdAt || now(),
    updatedAt: t?.updatedAt || now(),
    deletedAt: t?.deletedAt || null
  };
}


function normalizeTaskSignal(s) {
  if (!s || typeof s !== "object") return null;
  const type = ["opinion", "not_done", "skip", "browse_back", "delete", "purge"].includes(s.type) ? s.type : "opinion";
  const snapshot = s.snapshot && typeof s.snapshot === "object" ? {
    title: String(s.snapshot.title || s.title || "").trim(),
    groupId: safeId(s.snapshot.groupId) || null,
    groupTitle: String(s.snapshot.groupTitle || "").trim(),
    kind: String(s.snapshot.kind || "").trim(),
    categoryId:safeId(s.snapshot.categoryId)||null, values:list(s.snapshot.values),
    tags: list(s.snapshot.tags),
    energy: String(s.snapshot.energy || "").trim(),
    scope: String(s.snapshot.scope || "").trim(),
    duration: String(s.snapshot.duration || "").trim(),
    mode: s.snapshot.mode === "repeat" ? "repeat" : "once"
  } : {
    title: String(s.title || "").trim(),
    groupId: safeId(s.groupId) || null,
    groupTitle: String(s.groupTitle || "").trim(),
    kind: String(s.kind || "").trim(),
    tags: list(s.tags),
    energy: String(s.energy || "").trim(),
    scope: String(s.scope || "").trim(),
    duration: String(s.duration || "").trim(),
    mode: s.mode === "repeat" ? "repeat" : "once"
  };
  if (!snapshot.title && !safeId(s.taskId)) return null;
  return {
    id: safeId(s.id) || uid("signal"),
    taskId: safeId(s.taskId) || null,
    type,
    note: String(s.note || "").trim(),
    reason: String(s.reason || "").trim(),
    deleteReason: String(s.deleteReason || "").trim(),
    snapshot,
    at: s.at || now()
  };
}
function normalizeExecutionRecord(r) {
  if (!r || typeof r !== "object") return null;
  const mode = r.mode === "repeat" ? "repeat" : "once";
  const raw = r.snapshot && typeof r.snapshot === "object" ? r.snapshot : {};
  const snapshot = {
    title: String(raw.title || r.title || "").trim(),
    groupId: safeId(raw.groupId || r.groupId) || null,
    groupTitle: String(raw.groupTitle || r.groupTitle || "").trim(),
    kind: String(raw.kind || r.kind || "").trim(),
    categoryId:safeId(raw.categoryId)||null, values:list(raw.values),
    tags: list(raw.tags || r.tags),
    energy: String(raw.energy || r.energy || "").trim(),
    scope: String(raw.scope || r.scope || "").trim(),
    duration: String(raw.duration || r.duration || "").trim(),
    mode: raw.mode === "repeat" || mode === "repeat" ? "repeat" : "once"
  };
  if (!snapshot.title && !safeId(r.taskId)) return null;
  return {
    id: safeId(r.id) || uid("record"),
    taskId: safeId(r.taskId) || null,
    groupId: safeId(r.groupId || snapshot.groupId) || null,
    title: String(r.title || snapshot.title || "").trim(),
    mode,
    reflection: String(r.note ?? r.reflection ?? "").trim(),
    note: String(r.note ?? r.reflection ?? "").trim(),
    itemId: safeId(r.itemId) || null,
    snapshot,
    at: r.at || now()
  };
}


function normalizeContextFilters(f) {
  const base = { screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部", groupId: "全部", categoryId:"全部", value:"全部", range:"daily", tags: [] };
  const out = { ...base, ...(f || {}) };
  for (const k of ["screen", "place", "people", "duration", "kind", "groupId", "categoryId", "value"]) out[k] = String(out[k] || "全部");
  out.tags = list(out.tags);
  out.range = ["daily","explore","all"].includes(out.range) ? out.range : "daily";
  return out;
}
function normalizeContextSpec(v) {
  const energy = v?.energy === "全部" || ENERGY.includes(v?.energy) ? v.energy : "全部";
  return { energy, filters: normalizeContextFilters(v?.filters) };
}
function normalizeContextPreset(v) {
  const spec = normalizeContextSpec(v);
  return {
    id: safeId(v?.id) || uid("scene"),
    title: String(v?.title || "").trim(),
    ...spec,
    useCount: Math.max(0, Number(v?.useCount) || 0),
    createdAt: v?.createdAt || now(),
    updatedAt: v?.updatedAt || now(),
    lastUsedAt: v?.lastUsedAt || null
  };
}
function normalizeContextUsage(v) {
  if (!v || typeof v !== "object") return null;
  const spec = normalizeContextSpec(v);
  return {
    id: safeId(v?.id) || uid("scene-use"),
    ...spec,
    source: v?.source === "preset" ? "preset" : "manual",
    presetId: safeId(v?.presetId) || null,
    at: v?.at || now()
  };
}
function normalizeDb(v) {
  const base = emptyDb();
  const out = { ...base, ...(v || {}), version: 5 };
  out.categories = (Array.isArray(v?.categories) ? v.categories : []).map(normalizeCategory).filter(c=>c.name);
  out.items = (Array.isArray(v?.items) ? v.items : []).map(normalizeItem).filter(i=>i.name);
  out.itemExperiences = Array.isArray(v?.itemExperiences) ? v.itemExperiences : [];
  out.settings = normalizeSettings(v?.settings);
  out.groups = Array.isArray(v?.groups) ? v.groups.map(normalizeGroup).filter(g => g.title) : [];
  out.tasks = Array.isArray(v?.tasks) ? v.tasks.map(normalizeTask).filter(t => t.title) : [];
  const groupIds = new Set(out.groups.map(g => g.id));
  out.tasks.forEach(t => { if (t.groupId && !groupIds.has(t.groupId)) t.groupId = null; });
  out.records = Array.isArray(v?.records) ? v.records.map(normalizeExecutionRecord).filter(Boolean) : [];
  out.taskSignals = Array.isArray(v?.taskSignals) ? v.taskSignals.map(normalizeTaskSignal).filter(Boolean) : [];
  out.contextPresets = Array.isArray(v?.contextPresets) ? v.contextPresets.map(normalizeContextPreset).filter(x => x.title) : [];
  out.contextUsage = Array.isArray(v?.contextUsage) ? v.contextUsage.map(normalizeContextUsage).filter(Boolean) : [];
  out.deletionLog = Array.isArray(v?.deletionLog) ? v.deletionLog : [];
  out.dailyMinutes = v?.dailyMinutes && typeof v.dailyMinutes === "object" ? v.dailyMinutes : {};
  out.energy = v?.energy === "全部" || ENERGY.includes(v?.energy) ? v.energy : "全部";
  out.filters = normalizeContextFilters(v?.filters);
  out.seenByContext = v?.seenByContext && typeof v.seenByContext === "object" ? v.seenByContext : {};
  if (out.lastTaskId && !out.tasks.some(t => t.id === out.lastTaskId && isAvailableTask(t))) out.lastTaskId = null;
  return out;
}

function dbApproxBytes() {
  try { return new Blob([JSON.stringify(db)]).size; } catch { return 0; }
}
function renderStorageStatus() {
  const el = document.getElementById("storageStatus");
  if (!el) return;
  const kb = Math.max(1, Math.round(dbApproxBytes() / 1024));
  el.classList.toggle("warning", storagePersistFailed);
  el.innerHTML = storagePersistFailed
    ? `<strong>⚠ 保存失败</strong>`
    : `<strong>本地 · ${kb} KB</strong>`;
}
function save() {
  const ok = storageSet(DB_KEY, JSON.stringify(db));
  renderStorageStatus();
  if (!ok && !storageFailureNotified && document.getElementById("toast")) {
    storageFailureNotified = true;
    setTimeout(() => toast("本地存储失败：这次改动可能刷新后丢失，请立即导出 JSON", "导出", exportDb), 0);
  }
  if (ok) storageFailureNotified = false;
  return ok;
}
function saveUndo() { /* 当前会话撤销，避免多份大库耗尽本地配额 */ }
function load() {
  try {
    const v = JSON.parse(storageGet(DB_KEY) || "null");
    if (v && typeof v === "object") db = normalizeDb(v);
  } catch {}
  try {
    const u = JSON.parse(storageGet(UNDO_KEY) || "[]");
    if (Array.isArray(u)) undoStack = u.slice(-12);
  } catch { undoStack = []; }
  save();
}
function checkpoint(label) { undoStack.push({ label, at: now(), db: clone(db) }); undoStack = undoStack.slice(-4); saveUndo(); renderUndo(); }
function undo() {
  const item = undoStack.pop();
  if (!item) return toast("没有可撤销的操作");
  stopTimer(false);
  db = normalizeDb(item.db);
  save(); saveUndo();
  selectedGroupId = "all";
  manualTaskId=null; renderLibraryCategory();
  resetTrail(db.lastTaskId);
  renderAll();
  toast(`已撤销：${item.label}`);
}

function allActiveTasks() { return db.tasks.filter(t => !t.deletedAt); }
function availableTasks() { return allActiveTasks().filter(t => t.mode === "repeat" || !t.completedAt); }
function completedTasks() { return allActiveTasks().filter(t => t.mode === "once" && !!t.completedAt); }
function deletedTasks() { return db.tasks.filter(t => !!t.deletedAt); }
function activeGroups() { return db.groups.filter(g => !g.deletedAt); }
function findTask(id) { return db.tasks.find(t => t.id === id); }
function findGroup(id) { return db.groups.find(g => g.id === id && !g.deletedAt); }
function groupName(id) { return findGroup(id)?.title || ""; }
function sourceName(id) { return findTask(id)?.title || ""; }
function findRecord(id) { return db.records.find(r => r.id === id); }
function taskSnapshot(t) {
  return {
    title: t?.title || "",
    groupId: t?.groupId || null,
    groupTitle: groupName(t?.groupId),
    kind: t?.kind || "",
    categoryId:t?.categoryId||null, values:list(t?.values),
    tags: Array.isArray(t?.tags) ? [...t.tags] : [],
    energy: t?.energy || "",
    scope: t?.scope || "",
    duration: t?.duration || "",
    mode: t?.mode === "repeat" ? "repeat" : "once"
  };
}
function pushTaskSignal(t, type, note = "", reason = "") {
  if (!t) return null;
  const item = normalizeTaskSignal({ id: uid("signal"), taskId: t.id, type, note, reason, snapshot: taskSnapshot(t), at: now() });
  if (!item) return null;
  db.taskSignals.unshift(item);
  return item;
}
function taskOpinionCount(taskId) { return db.taskSignals.filter(x => x.taskId === taskId && x.type === "opinion").length; }

function focusInputNow(target) {
  const resolve = () => typeof target === "string" ? document.getElementById(target) : target;
  const focus = () => {
    const el = resolve();
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch { el.focus(); }
    if (typeof el.setSelectionRange === "function") {
      const end = String(el.value || "").length;
      try { el.setSelectionRange(end, end); } catch {}
    }
  };
  // 移动端在弹层刚显示的同一帧 focus 可能被忽略；同步 + 下一帧 + 短延迟三次兜底。
  focus();
  requestAnimationFrame(focus);
  setTimeout(focus, 60);
}
function sourceContextHtml(t, flat = false) {
  if (!t) return "";
  const record = t.sourceRecordId ? findRecord(t.sourceRecordId) : null;
  const sourceTask = t.sourceTaskId ? findTask(t.sourceTaskId) : null;
  const title = sourceTask?.title || record?.title || "";
  if (!title && !record?.reflection) return "";
  const meta = record?.at ? formatDate(record.at) : "";
  if (!record?.reflection) return `<div class="source-context source-context-plain">↳ 来自：${esc(title || "一次执行")}${meta ? `<span>${esc(meta)}</span>` : ""}</div>`;
  if (flat) return `<div class="source-context source-context-plain">↳ 来自：${esc(title || "一次执行")}${meta ? `<span>${esc(meta)}</span>` : ""}<div class="source-reflection">${esc(record.reflection)}</div></div>`;
  return `<details class="source-context"><summary>↳ 来自：${esc(title || "一次执行")}${meta ? `<span>${esc(meta)}</span>` : ""}</summary><div class="source-reflection">${esc(record.reflection)}</div></details>`;
}
function usageKey(id) { return `${dayKey()}|${id}`; }
function usedMinutes(task) { if (!task) return 0; let n = Number(db.dailyMinutes[usageKey(task.id)] || 0); if (db.activeTimer?.taskId === task.id) n += (Date.now() - db.activeTimer.startedAt) / 60000; return Math.max(0, n); }
function limitFor(task) { return Infinity; }
function isAvailableTask(t) { return !!t && !t.deletedAt && (t.mode === "repeat" || !t.completedAt); }

function stopTimer(shouldSave = true) {
  if (!db.activeTimer) return;
  const elapsed = Math.max(0, (Date.now() - db.activeTimer.startedAt) / 60000);
  const key = usageKey(db.activeTimer.taskId);
  db.dailyMinutes[key] = Number(db.dailyMinutes[key] || 0) + elapsed;
  db.activeTimer = null;
  if (shouldSave) save();
}
function startTimer(task) {
  if (!isAvailableTask(task)) return;
  if (db.activeTimer?.taskId === task.id) { stopTimer(); renderHome(); return; }
  if (db.activeTimer) stopTimer();
  db.activeTimer = { taskId: task.id, startedAt: Date.now() };
  save(); renderHome();
}
function completeTask(id, { moveNext = false } = {}) {
  const t = findTask(id);
  if (!t || t.deletedAt || (t.mode === "once" && t.completedAt)) return;
  pendingCompletion = { taskId: id, moveNext };
  document.getElementById("completeModalTitle").textContent = t.mode === "once" ? "完成这个任务" : "记录这一次";
  const picked=db.items.find(i=>i.id===selectedTaskItems[t.id]);if(picked)$("completeModalTitle").textContent+=` · ${picked.name}`;
  document.getElementById("completeReflection").value = "";
  document.getElementById("completeModal").classList.add("show");
  focusInputNow("completeReflection");
}
function closeCompletion() { pendingCompletion = null; document.getElementById("completeModal").classList.remove("show"); }
function finalizeCompletion(copyNext = false) {
  if (!pendingCompletion) return;
  const { taskId, moveNext } = pendingCompletion;
  const t = findTask(taskId);
  if (!t || t.deletedAt) return closeCompletion();
  const reflection = document.getElementById("completeReflection").value.trim();
  if (db.activeTimer?.taskId === t.id) stopTimer(false);
  checkpoint(t.mode === "once" ? "完成一次性任务" : "记录一次完成");
  if (t.mode === "once") { t.completedAt = now(); t.updatedAt = now(); }
  const record = normalizeExecutionRecord({ id: uid("record"), taskId: t.id, groupId: t.groupId || null, title: t.title, mode: t.mode, reflection, itemId: selectedTaskItems[t.id] || null, snapshot: taskSnapshot(t), at: now() });
  db.records.unshift(record);
  if(record.itemId && db.items.some(i=>i.id===record.itemId)){ const item=db.items.find(i=>i.id===record.itemId); item.collected=true;item.experienced=true; db.itemExperiences.unshift({id:uid("experience"),itemId:record.itemId,itemName:item.name,taskId:t.id,note:reflection,at:record.at}); }
  delete selectedTaskItems[t.id]; delete taskActionQueries[t.id];
  if (db.lastTaskId === t.id && t.mode === "once") db.lastTaskId = null;
  closeCompletion();
  save();
  if (moveNext || !currentTask()) selectNextAvailable();
  renderAll();
  if (copyNext) copyPrompt();
  else toast(t.mode === "once" ? "已完成，进度已更新" : "已记录这一次完成");
}
function reopenTask(id) {
  const t = findTask(id);
  if (!t || t.mode !== "once" || !t.completedAt) return;
  checkpoint("重新打开任务");
  t.completedAt = null; t.updatedAt = now();
  save(); renderAll(); toast("任务已重新打开");
}
function resetTaskToday(id = null) {
  const t = findTask(id || currentTask()?.id); if (!t) return;
  checkpoint("清除今日计时");
  if (db.activeTimer?.taskId === t.id) db.activeTimer = null;
  delete db.dailyMinutes[usageKey(t.id)];
  save(); renderHome();
  if (editorTaskId === t.id) openEditor(t.id);
  toast("已重置今天的计时");
}
function resetToday() { resetTaskToday(); }

function openTaskOpinion(id = null) {
  const t = findTask(id || currentTask()?.id);
  if (!t) return toast("当前没有任务");
  pendingOpinionTaskId = t.id;
  document.getElementById("opinionTaskTitle").textContent = t.title;
  document.getElementById("taskOpinionText").value = "";
  document.getElementById("opinionType").value="opinion";
  const count = taskOpinionCount(t.id);
  document.getElementById("opinionHint").textContent = count ? `这个任务已经记过 ${count} 条看法。新记录会继续保留。` : "记录你现在对它的真实想法就行，不需要整理成正式笔记。";
  document.getElementById("opinionModal").classList.add("show"); syncAllSegments();
  focusInputNow("taskOpinionText");
}
function closeTaskOpinion() {
  pendingOpinionTaskId = null;
  document.getElementById("opinionModal").classList.remove("show");
}
function saveTaskOpinion() {
  const t = findTask(pendingOpinionTaskId);
  const note = document.getElementById("taskOpinionText").value.trim();
  if (!t) return closeTaskOpinion();
  const type=document.getElementById("opinionType").value;
  if (!note && type==="opinion") return toast("写一句真实想法就可以");
  checkpoint("记录任务看法");
  pushTaskSignal(t, type, note);
  save();
  closeTaskOpinion();
  renderHome();
  renderSignalHistory();
  toast("已记录。以后即使删除任务，这条看法也会保留");
}

function groupStats(groupId) {
  const tasks = allActiveTasks().filter(t => t.groupId === groupId);
  const once = tasks.filter(t => t.mode === "once");
  const done = once.filter(t => t.completedAt).length;
  return { total: tasks.length, onceTotal: once.length, done, left: Math.max(0, once.length - done), percent: once.length ? Math.round(done / once.length * 100) : 0 };
}

function dynamicValues(key, tasks = availableTasks()) {
  return [...new Set(tasks.flatMap(t => key === "kind" ? [t.kind] : (t[key] || [])).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "zh-CN"));
}
function filterMeta(tasks = availableTasks()) {
  return {
    screen: ["全部", ...dynamicValues("screen", tasks)],
    place: ["全部", ...dynamicValues("place", tasks)],
    people: ["全部", ...dynamicValues("people", tasks)],
    duration: DURATION_OPTIONS,
    kind: ["全部", ...dynamicValues("kind", tasks)]
  };
}
function allKnownTags(tasks = availableTasks()) {
  const counts = new Map();
  for (const t of tasks) for (const tag of (t.tags || [])) counts.set(tag, (counts.get(tag) || 0) + 1);
  return [...counts.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0],"zh-CN")).map(([tag])=>tag);
}
function durationMatch(m, v) { if (v === "全部") return true; if(m == null || m<=0) return false; if (v === "10 分钟内") return m <= 10; if (v === "30 分钟内") return m <= 30; if (v === "1 小时内") return m <= 60; if (v === "10–30 分钟") return m > 10 && m <= 30; if (v === "30–60 分钟") return m > 30 && m < 60; if (v === "1 小时以上") return m >= 60; return true; }
function taskMatches(t, f) { return (f.energy === undefined || f.energy === "全部" || t.energy === f.energy) && (f.screen === "全部" || t.screen.includes(f.screen)) && (f.place === "全部" || t.place.includes(f.place)) && (f.people === "全部" || t.people.includes(f.people)) && durationMatch(t.minutes, f.duration) && (f.kind === "全部" || t.kind === f.kind); }
function currentContextSpec() { return normalizeContextSpec({ energy: db.energy, filters: db.filters }); }
function contextKeyFromSpec(spec) {
  const x = normalizeContextSpec(spec);
  return JSON.stringify({ energy:x.energy, screen:x.filters.screen, place:x.filters.place, people:x.filters.people, duration:x.filters.duration, kind:x.filters.kind, groupId:x.filters.groupId, categoryId:x.filters.categoryId, value:x.filters.value, range:x.filters.range, tags:[...x.filters.tags].sort() });
}
function contextKey() { return contextKeyFromSpec(currentContextSpec()); }
function contextTaskMatches(t, spec) {
  const x = normalizeContextSpec(spec), f = x.filters;
  const tagsOk = !f.tags.length || f.tags.some(tag => (t.tags || []).includes(tag));
  return (x.energy === "全部" || t.energy === x.energy)
    && (f.screen === "全部" || t.screen.includes(f.screen))
    && (f.place === "全部" || t.place.includes(f.place))
    && (f.people === "全部" || t.people.includes(f.people))
    && durationMatch(t.minutes, f.duration)
    && (f.kind === "全部" || t.kind === f.kind)
    && (f.groupId === "全部" || t.groupId === f.groupId)
    && (f.categoryId === "全部" || t.categoryId === f.categoryId)
    && (f.value === "全部" || t.values.includes(f.value))
    && tagsOk;
}
function homePoolFor(spec) { const range=normalizeContextSpec(spec).filters.range; return availableTasks().filter(t => t.preference!=="hidden" && (range==="all" || t.preference===range) && contextTaskMatches(t,spec)); }
function homePool() { return homePoolFor(currentContextSpec()); }
function contextEmoji(energy) { return energy === "没电" ? "🫠" : energy === "挺精神" ? "✨" : energy === "有一点电" ? "🙂" : ""; }
function contextSummary(spec, compact = false) {
  const x = normalizeContextSpec(spec), f=x.filters, parts=[];
  if(x.energy!=="全部")parts.push(x.energy);
  if(f.place!=="全部")parts.push(f.place);
  if(f.duration!=="全部")parts.push(f.duration);
  if(f.people!=="全部")parts.push(f.people);
  if(f.screen!=="全部")parts.push(f.screen);
  parts.push(({daily:"日常",explore:"探索",all:"日常与探索"})[f.range]);
  if(f.categoryId!=="全部")parts.push(categoryName(f.categoryId));
  if(f.groupId!=="全部")parts.push(groupName(f.groupId)||"任务组");
  if(f.kind!=="全部")parts.push(f.kind);
  if(f.value!=="全部")parts.push(f.value);
  if(f.tags.length)parts.push(f.tags.slice(0,2).join("/"));
  if (!parts.length) return "不限条件";
  const unique=[]; for (const item of parts) if (!unique.includes(item)) unique.push(item);
  return unique.join(" · ");
}
function contextAggregate() {
  const map = new Map();
  for (const e of db.contextUsage) {
    const key = contextKeyFromSpec(e); const row = map.get(key) || { key, ...normalizeContextSpec(e), count: 0, firstUsedAt: e.at, lastUsedAt: e.at, presetUses: 0, manualUses: 0 };
    row.count += 1; if (e.source === "preset") row.presetUses += 1; else row.manualUses += 1;
    if (String(e.at) < String(row.firstUsedAt)) row.firstUsedAt = e.at;
    if (String(e.at) > String(row.lastUsedAt)) row.lastUsedAt = e.at;
    map.set(key, row);
  }
  return [...map.values()].sort((a,b) => b.count - a.count || String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)));
}
function recordContextUsage(spec, source = "manual", presetId = null) {
  const x = normalizeContextSpec(spec);
  db.contextUsage.unshift({ id: uid("scene-use"), ...x, source: source === "preset" ? "preset" : "manual", presetId: presetId || null, at: now() });
  if (presetId) { const p = db.contextPresets.find(x => x.id === presetId); if (p) { p.useCount = (Number(p.useCount)||0) + 1; p.lastUsedAt = now(); p.updatedAt = now(); } }
}
function applyContextSpec(spec, { source = "manual", presetId = null, close = true, record = true } = {}) {
  manualTaskId=null;
  if (db.activeTimer) stopTimer();
  const x = normalizeContextSpec(spec); db.energy = x.energy; db.filters = normalizeContextFilters(x.filters); db.lastTaskId = null;
  if (record) recordContextUsage(x, source, presetId);
  save(); resetTrail(null); nextSlip(); renderContextDataSummary();
  if (close) closeContextModal();
}

function nextTask() {
  manualTaskId=null;
  const pool = homePool();
  if (!pool.length) return { task: null, newRound: false };
  const key = contextKey();
  const poolIds = new Set(pool.map(t => t.id));
  let seen = [...new Set((Array.isArray(db.seenByContext[key]) ? db.seenByContext[key] : []).filter(id => poolIds.has(id)))];
  let available = pool.filter(t => !seen.includes(t.id));
  let newRound = false;
  if (!available.length) { seen = []; available = [...pool]; newRound = true; }
  if (db.lastTaskId && available.length > 1) available = available.filter(t => t.id !== db.lastTaskId);
  const total = available.reduce((sum, t) => sum + t.weight, 0);
  let r = Math.random() * total;
  let picked = available[0];
  for (const t of available) { r -= t.weight; if (r <= 0) { picked = t; break; } }
  seen.push(picked.id);
  db.seenByContext[key] = seen;
  db.lastTaskId = picked.id;
  save();
  return { task: picked, newRound };
}
function currentTask() { const t = findTask(db.lastTaskId); return isAvailableTask(t) ? t : null; }
function markSeenInContext(id) {
  if (!id) return;
  const pool = homePool(); if (!pool.some(t => t.id === id)) return;
  const key = contextKey();
  const poolIds = new Set(pool.map(t => t.id));
  const seen = [...new Set((Array.isArray(db.seenByContext[key]) ? db.seenByContext[key] : []).filter(x => poolIds.has(x)))];
  if (!seen.includes(id)) seen.push(id);
  db.seenByContext[key] = seen;
}
function resetTrail(id = null) { homeTrailContext = contextKey(); homeTrail = id ? [id] : []; homeTrailIndex = id ? 0 : -1; }
function pruneTrail() {
  const poolIds = new Set(homePool().map(t => t.id));
  const currentId = homeTrail[homeTrailIndex] || null;
  homeTrail = homeTrail.filter(id => poolIds.has(id) && isAvailableTask(findTask(id)));
  homeTrailIndex = currentId ? homeTrail.indexOf(currentId) : -1;
}
function selectNextAvailable() {
  pruneTrail();
  const pool = homePool();
  if (!pool.length) { db.lastTaskId = null; resetTrail(null); save(); return null; }
  const result = nextTask();
  const t = result.task;
  if (!t) { db.lastTaskId = null; resetTrail(null); save(); return null; }
  if (result.newRound) homeTrail = [];
  if (!homeTrail.includes(t.id)) homeTrail.push(t.id);
  homeTrailIndex = homeTrail.indexOf(t.id);
  db.lastTaskId = t.id;
  save();
  return t;
}
function ensureCurrentCandidate() {
  const poolIds = new Set(homePool().map(t => t.id));
  const current = currentTask();
  if (current && (poolIds.has(current.id) || manualTaskId===current.id)) return current;
  return selectNextAvailable();
}

function ensureTrail() {
  const k = contextKey();
  if (homeTrailContext !== k) resetTrail(currentTask()?.id || null);
  pruneTrail();
  if (homeTrailIndex < 0 && currentTask()) resetTrail(currentTask().id);
}
function roundStats() { const pool = homePool(); const poolIds = new Set(pool.map(t => t.id)); const raw = Array.isArray(db.seenByContext[contextKey()]) ? db.seenByContext[contextKey()] : []; const seen = new Set(raw.filter(id => poolIds.has(id))); return { total: pool.length, seen: seen.size }; }
function renderSlipHint() {}
function animateSlip(dir) { const card = document.getElementById("taskCard"); if (!card) return; card.classList.remove("slip-in-next", "slip-in-prev"); void card.offsetWidth; card.classList.add(dir === "prev" ? "slip-in-prev" : "slip-in-next"); setTimeout(() => card.classList.remove("slip-in-next", "slip-in-prev"), 320); }
function nextSlip() {
  if (db.activeTimer) stopTimer();
  ensureTrail();
  while (homeTrailIndex < homeTrail.length - 1) {
    homeTrailIndex++;
    const id = homeTrail[homeTrailIndex];
    if (homePool().some(t => t.id === id) && isAvailableTask(findTask(id))) { db.lastTaskId = id; save(); renderHome(); animateSlip("next"); return; }
  }
  const t = selectNextAvailable();
  renderHome();
  if (t) animateSlip("next");
}
function prevSlip() {
  if (db.activeTimer) stopTimer();
  ensureTrail();
  for (let i = homeTrailIndex - 1; i >= 0; i--) {
    const id = homeTrail[i];
    if (homePool().some(t => t.id === id) && isAvailableTask(findTask(id))) { homeTrailIndex = i; db.lastTaskId = id; save(); renderHome(); animateSlip("prev"); return; }
  }
  toast("已经是这一轮的第一笺");
}

function userNextSlip(reason = "swipe") {
  const before = currentTask();
  const beforeId = before?.id || null;
  nextSlip();
  const afterId = currentTask()?.id || null;
  if (before && beforeId !== afterId) {
    pushTaskSignal(before, "skip", "", reason);
    save();
    renderSignalHistory();
  }
}
function userPrevSlip(reason = "swipe") {
  const before = currentTask();
  const beforeId = before?.id || null;
  prevSlip();
  const afterId = currentTask()?.id || null;
  if (before && beforeId !== afterId) {
    pushTaskSignal(before, "browse_back", "", reason);
    save();
    renderSignalHistory();
  }
}
function setCurrent(id) { const t = findTask(id); db.lastTaskId = isAvailableTask(t) ? t.id : null; markSeenInContext(db.lastTaskId); save(); resetTrail(db.lastTaskId); renderHome(); }
function startFromLibrary(id) { const t = findTask(id); if (!isAvailableTask(t)) return; manualTaskId=id; db.lastTaskId = id; markSeenInContext(id); save(); resetTrail(id); showScreen("home"); }

// Shared filter language and visual order; each existing single-valued field remains single-valued.
const FILTER_EMPTY = () => ({energy:"全部",duration:"全部",place:"全部",people:"全部",screen:"全部",kind:"全部",value:"全部",mode:"全部",scope:"全部",tags:[]});
function optionChoice(key, current, opt, type="filter") {
  const {value,label}=typeof opt==="string"?{value:opt,label:opt}:opt;
  return `<button type="button" class="plain-choice ${current===value?"chosen":""}" role="radio" aria-checked="${current===value}" data-${type}-key="${esc(key)}" data-${type}-value="${esc(value)}"><span class="choice-mark" aria-hidden="true"></span>${esc(label)}</button>`;
}
function optionRow(key,label,opts,current,type="filter") {
  return `<div class="${type==="context"?"context-condition-row":"filter-row"}"><div class="filter-label">${esc(label)}</div><div class="plain-choices" role="radiogroup" aria-label="${esc(label)}">${opts.map(o=>optionChoice(key,current,o,type)).join("")}</div></div>`;
}
function filterSections(tasks, isContext=false){
  const meta=filterMeta(tasks);
  return [["当前状态与条件",[["energy","精力",["全部",...ENERGY]],["place","地点",meta.place],["duration","时间",isContext?CONTEXT_DURATION_OPTIONS:meta.duration],["people","和谁",meta.people],["screen","屏幕",meta.screen]]],["进一步限定",[["kind","行动方式",meta.kind],["value","价值",["全部","滋养","发展"]],...(!isContext?[["mode","性质",[{value:"全部",label:"全部"},{value:"once",label:"一次性"},{value:"repeat",label:"可重复"}]],["scope","大小",["全部",...SCOPE]]]:[])]]];
}
function renderFilterRows(containerId, filters, includeEnergy = false, tasks = availableTasks()) {
  const sections=filterSections(tasks); const html=rows=>rows.map(([key,label,opts])=>optionRow(key,label,opts,filters[key]??"全部")).join("");
  document.getElementById(containerId).innerHTML=html(sections[0][1]);
  document.getElementById("libraryFurtherRows").innerHTML=html(sections[1][1]);
}
function contextDraftRowsHtml(spec, currentOnly=false) {
  const x=normalizeContextSpec(spec),rangeTasks=availableTasks().filter(t=>t.preference!=="hidden"&&(x.filters.range==="all"||t.preference===x.filters.range));
  const groups=[...activeGroups()].sort((a,b)=>a.type.localeCompare(b.type)||a.title.localeCompare(b.title,"zh-CN"));
  // Current-condition choices must not depend on a task range selected later.
  const conditions=filterSections(availableTasks().filter(t=>t.preference!=="hidden"),true);
  const sections=[conditions[0],["想找什么任务",[["range","推荐范围",[{value:"daily",label:"日常"},{value:"explore",label:"探索"},{value:"all",label:"全部"}]],["categoryId","内容方向",[{value:"全部",label:"全部"},...db.categories.filter(c=>rangeTasks.some(t=>t.categoryId===c.id)).sort((a,b)=>a.name.localeCompare(b.name,"zh-CN")).map(c=>({value:c.id,label:c.name}))]],["groupId","任务组",[{value:"全部",label:"全部"},...groups.map(g=>({value:g.id,label:g.title}))]]]],conditions[1]];
  return (currentOnly?sections.slice(0,1):sections.slice(1)).map(([section,rows])=>`<h3 class="field-section-label">${section}</h3>`+rows.map(([key,label,opts])=>optionRow(key,label,opts,key==="energy"?x.energy:x.filters[key],"context")).join("")).join("")+(currentOnly?"":`<div class="context-condition-row"><div class="filter-label">标签（任一）</div><input class="context-tag-input" id="contextTagInput" value="${esc(x.filters.tags.join("，"))}" placeholder="逗号分隔，可留空"></div><div id="contextTagChoices" class="tag-options"></div>`);
}

function tagOptionsHtml(tasks,selected,scope){const options=[...new Set([...allKnownTags(tasks).slice(0,8),...selected])];return options.length?options.map(tag=>`<label class="multi-option"><input type="checkbox" data-quick-tag="${esc(tag)}" data-tag-scope="${scope}" ${selected.includes(tag)?"checked":""}>${esc(tag)}</label>`).join(""):"";}
function refreshContextTags(){const el=$("contextTagChoices");if(el&&contextDraft){const x=normalizeContextSpec(contextDraft),tasks=availableTasks().filter(t=>t.preference!=="hidden"&&(x.filters.range==="all"||t.preference===x.filters.range));el.innerHTML=tagOptionsHtml(tasks,x.filters.tags,"context");}}
function renderHomeContextBar() {
  const el = document.getElementById("homeContextSummary"); if (el) el.textContent = contextSummary(currentContextSpec());
}
function renderContextModal() {
  if (!contextDraft) contextDraft = clone(currentContextSpec());
  document.getElementById("contextConditionRows").innerHTML = contextDraftRowsHtml(contextDraft,true);
  document.getElementById("contextTaskRows").innerHTML = contextDraftRowsHtml(contextDraft);refreshContextTags();
  document.getElementById("contextMatchCount").textContent = `${homePoolFor(contextDraft).length} 个任务`;
  const presetList = document.getElementById("contextPresetList");
  const presets = [...db.contextPresets].sort((a,b) => (b.useCount||0)-(a.useCount||0) || String(b.lastUsedAt||b.updatedAt).localeCompare(String(a.lastUsedAt||a.updatedAt)));
  presetList.innerHTML = presets.length ? presets.map(p => `<button class="context-preset" data-context-preset="${esc(p.id)}"><strong>${esc(p.title)}</strong><small>${esc(contextSummary(p,true))}${p.useCount ? ` · ${p.useCount} 次` : ""}</small></button><button class="context-preset-delete" data-delete-context-preset="${esc(p.id)}" aria-label="删除 ${esc(p.title)}">×</button>`).join("") : `<span class="context-empty">还没有保存场景</span>`;
  const currentPresetKeys = new Set(db.contextPresets.map(contextKeyFromSpec));
  const recent = contextAggregate().filter(x => !currentPresetKeys.has(x.key)).slice(0,4);
  const recentSection = document.getElementById("recentContextSection");
  recentSection.hidden = !recent.length;
  document.getElementById("recentContextList").innerHTML = recent.map(x => `<button class="context-auto" data-context-auto="${esc(x.key)}"><strong>${esc(contextSummary(x,true))}</strong><small>${x.count} 次 · 最近 ${formatDate(x.lastUsedAt)}</small></button>`).join("");
}
function openContextModal() { contextDraft = clone(currentContextSpec()); renderContextModal(); document.getElementById("contextModal").classList.add("show"); }
function closeContextModal() { document.getElementById("contextModal").classList.remove("show"); contextDraft = null; }
function resetContextDraft() { contextDraft = normalizeContextSpec({ energy: "全部", filters: { screen:"全部", place:"全部", people:"全部", duration:"全部", kind:"全部", groupId:"全部", tags:[] } }); renderContextModal(); }
function saveContextPreset() {
  if (!contextDraft) contextDraft = clone(currentContextSpec());
  const duplicate = db.contextPresets.find(p => contextKeyFromSpec(p) === contextKeyFromSpec(contextDraft));
  const name = window.prompt("给这个场景起个名字", duplicate?.title || contextSummary(contextDraft,true));
  if (!name?.trim()) return;
  checkpoint(duplicate ? "重命名常用场景" : "保存常用场景");
  if (duplicate) { duplicate.title = name.trim(); duplicate.updatedAt = now(); }
  else db.contextPresets.push(normalizeContextPreset({ title: name.trim(), ...contextDraft }));
  save(); renderContextModal(); renderContextDataSummary(); toast(duplicate ? "场景名称已更新" : "已保存常用场景");
}
function deleteContextPreset(id) {
  const p = db.contextPresets.find(x => x.id === id); if (!p) return;
  checkpoint("删除常用场景"); db.contextPresets = db.contextPresets.filter(x => x.id !== id); save(); renderContextModal(); renderContextDataSummary(); toast(`已删除：${p.title}`);
}
function renderContextDataSummary() {
  const el = document.getElementById("contextDataSummary"); if (!el) return;
  el.textContent = `${db.contextPresets.length} 预设 · ${contextAggregate().length} 组合 · ${db.contextUsage.length} 次`;
  const entries=$("contextUsageList");
  if(entries) entries.innerHTML=db.contextUsage.length?db.contextUsage.slice(0,100).map(e=>`<div class="history-item"><strong>${esc(contextSummary(e))}</strong><small>${formatDate(e.at)}</small></div>`).join(""):'<div class="empty">还没有场景使用记录。</div>';
  $("clearContextUsageBtn").hidden=!db.contextUsage.length;
  $("exportContextBtn").hidden=!db.contextUsage.length&&!db.contextPresets.length;
}
function exportContextAnalytics() {
  const payload = {
    format: "today-what-context-analysis-v1",
    exportedAt: now(),
    current: currentContextSpec(),
    presets: [...db.contextPresets].sort((a,b)=>(b.useCount||0)-(a.useCount||0)),
    combinations: contextAggregate(),
    events: db.contextUsage
  };
  downloadJson(payload, `今天干点啥_场景分析_${dayKey()}.json`); toast("场景数据已导出，可直接交给 AI 分析");
}
function clearContextUsage() {
  if (!db.contextUsage.length) return toast("还没有场景使用记录");
  confirmBox("清空场景使用记录", "保留你保存的常用场景，只清空自动记录的使用历史。", () => { checkpoint("清空场景使用记录"); db.contextUsage = []; save(); renderContextDataSummary(); if (document.getElementById("contextModal").classList.contains("show")) renderContextModal(); toast("场景使用记录已清空"); });
}

function updateHomeTimer() {
  if (currentScreen !== "home") return;
  const t = currentTask();
  const timerEl = document.querySelector("#taskCard .timer");
  const stopEl = document.querySelector("#taskCard .stopline");
  if (!t || !timerEl || !stopEl) return;
  const used = usedMinutes(t);
  const limit = limitFor(t);
  timerEl.textContent = formatTimer(used);
  stopEl.textContent = Number.isFinite(limit) ? `今日 ${Math.floor(used)} / ${limit} 分钟` : `今日 ${Math.floor(used)} 分钟`;
  const executeBtn = document.getElementById("executeBtn");
  if (executeBtn) executeBtn.textContent = db.activeTimer?.taskId === t.id ? "停止计时" : "开始计时";
}

function renderHome() {
  const card = document.getElementById("taskCard");
  const t = currentTask(); const pool = homePool();
  card.classList.toggle("has-task", Boolean(t));
  renderHomeContextBar();
  document.getElementById("executeBtn").disabled = !t;
  document.getElementById("completeBtn").disabled = !t;
  document.getElementById("homeOpinionBtn").disabled = !t;
  ensureTrail(); renderSlipHint();
  if (!t) {
    card.innerHTML = `<div class="empty-home"><div><strong>${availableTasks().length ? "没有符合条件的任务" : "现在没有可做任务"}</strong><div class="subtle">${allActiveTasks().length ? "可以换个条件、到探索里找内容，或在任务库将任务设为日常。" : "导入个人数据库，或粘贴外部 AI 生成的内容。"}</div><div class="empty-actions"><button class="btn primary" data-go="editor">新增任务</button><button class="btn" data-import>导入 JSON</button></div></div></div>`;
    document.getElementById("executeBtn").textContent = "开始这个";
    document.getElementById("completeBtn").textContent = "完成";
    document.getElementById("homeOpinionBtn").title = "记录想法";
    return;
  }
  const used = usedMinutes(t); const limit = limitFor(t); const running = db.activeTimer?.taskId === t.id;
  const stop = Number.isFinite(limit) ? `今日 ${Math.floor(used)} / ${limit} 分钟` : `今日 ${Math.floor(used)} 分钟`;
  const img = safeImage(t.image) || mediaUrl(t.image); const group = findGroup(t.groupId); const sourceContext = sourceContextHtml(t);
  const context = [group?.title || "", categoryName(t.categoryId), (t.values||[]).join("·"), t.duration].filter(Boolean).join(" · ");
  const opinionCount = taskOpinionCount(t.id);
  const showTimer = running || used >= 0.05;
  card.innerHTML = `<div class="task-card-body">${img ? `<div class="task-visual"><img src="${esc(img)}" alt="" loading="lazy"></div>` : ""}<div class="task-title-line"><div class="task-title" data-task-edit="${esc(t.id)}" tabindex="0" aria-label="${esc(t.title)}，双击编辑">${esc(t.title)}</div><div class="inline-tools">${taskActionIcons(t)}</div></div>${t.content ? `<div class="task-content">${esc(t.content)}</div>` : ""}${resourceHtml(t)}${taskActionHtml(t,"home")}</div>${showTimer ? `<div class="timer-box"><div class="timer-row"><div class="timer">${formatTimer(used)}</div><div class="stopline">${esc(stop)}</div></div></div>` : ""}`;
  document.getElementById("homeOpinionBtn").title = opinionCount ? `记录想法（已有 ${opinionCount} 条）` : "记录想法";
  document.getElementById("executeBtn").textContent = running ? "停止计时" : "开始计时";
  document.getElementById("completeBtn").textContent = t.mode === "once" ? "完成任务" : "记一次完成";
}

function renderGroupFocus() {
  const el = document.getElementById("groupFocus");
  if (!el) return;
  if (selectedGroupId === "all") { el.hidden = true; el.innerHTML = ""; return; }
  const g = findGroup(selectedGroupId);
  if (!g) { el.hidden = true; el.innerHTML = ""; return; }
  const s = groupStats(g.id);
  const available = availableTasks().filter(t => t.groupId === g.id).length;
  const completed = completedTasks().filter(t => t.groupId === g.id).length;
  const metric = g.type === "finite"
    ? `<strong>${s.done}/${s.onceTotal}</strong><span>${s.percent}% · 剩 ${s.left}</span>`
    : `<strong>${s.total}</strong><span>共 ${s.total} 项 · 当前可做 ${available}</span>`;
  el.hidden = false;
  el.innerHTML = `<div class="group-focus-head"><div><div class="kicker">${g.type === "finite" ? "有限计划" : "开放主题"}</div><h3>${esc(g.title)}</h3></div><div class="group-focus-metric">${metric}</div></div>${g.description ? `<p>${esc(g.description)}</p>` : ""}<div class="group-focus-foot"><span>进行中 ${available}${g.type === "finite" ? ` · 已完成 ${completed}` : ""}</span><button class="link-btn" data-clear-group-filter>退出组视图</button></div>`;
}
function renderGroups() {
  const el=document.getElementById("groupList");
  const groups=[...activeGroups()].sort((a,b)=>a.type.localeCompare(b.type)||a.title.localeCompare(b.title,"zh-CN"));
  const row=(id,label,meta="",editable=false)=>`<div class="group-option-row"><button class="plain-choice ${selectedGroupId===id?"chosen":""}" role="radio" aria-checked="${selectedGroupId===id}" data-group-filter="${esc(id)}"><span class="choice-mark" aria-hidden="true"></span><span>${esc(label)}</span>${meta?`<small>${esc(meta)}</small>`:""}</button>${editable?`<button class="icon-action group-edit" data-edit-group="${esc(id)}" title="编辑任务组" aria-label="编辑 ${esc(label)}">${uiIcon("edit")}</button>`:""}</div>`;
  el.innerHTML=row("all","全部任务组")+[["finite","有限计划"],["open","开放主题"]].map(([type,label])=>{const matched=groups.filter(g=>g.type===type);return matched.length?`<div class="group-type-label">${label}</div>`+matched.map(g=>{const s=groupStats(g.id);return row(g.id,g.title,g.type==="finite"?`${s.done}/${s.onceTotal}`:`${s.total} 项`,true)}).join(""):""}).join("");
  el.setAttribute("role","radiogroup");el.setAttribute("aria-label","任务组");
  renderGroupFocus();
}
function renderLibraryFilters() {
  const tasks=libraryTab==="已删除"?deletedTasks():allActiveTasks();
  const meta=filterMeta(tasks);
  for(const k of ["screen","place","people","kind"]) if(libraryFilters[k]!=="全部"&&!meta[k].includes(libraryFilters[k])) libraryFilters[k]="全部";
  renderFilterRows("libraryFilterRows",libraryFilters,true,tasks);$("libraryTagChoices").innerHTML=tagOptionsHtml(tasks,libraryFilters.tags||[],"library");
  const active=Object.entries(libraryFilters).filter(([k,v])=>k!=="tags"&&v!=="全部").length+(libraryFilters.tags?.length?1:0)+(selectedGroupId!=="all"?1:0)+($("libraryCategory").value?1:0)+($("libraryPref").value?1:0);
  $("libraryFilterSummary").textContent=active?`筛选 ${active}`:"筛选";
}
function libraryVisible() {
  const query = document.getElementById("taskSearch").value.trim().toLowerCase();
  let tasks;
  if (libraryTab === "已删除") tasks = deletedTasks();
  else if (libraryTab === "已完成") tasks = completedTasks();
  else tasks = availableTasks();
  if (selectedGroupId !== "all") tasks = tasks.filter(t => t.groupId === selectedGroupId);
  tasks = tasks.filter(t => taskMatches(t, libraryFilters) && (libraryFilters.value==="全部"||t.values.includes(libraryFilters.value)) && (libraryFilters.mode==="全部"||t.mode===libraryFilters.mode) && (libraryFilters.scope==="全部"||t.scope===libraryFilters.scope) && (!libraryFilters.tags?.length||libraryFilters.tags.some(tag=>t.tags.includes(tag))));
  const catFilter=document.getElementById("libraryCategory")?.value||""; const pf=document.getElementById("libraryPref")?.value||"";
  if(catFilter) tasks=tasks.filter(t=>t.categoryId===catFilter); if(pf) tasks=tasks.filter(t=>t.preference===pf);
  if (query) tasks = tasks.filter(t => [categoryName(t.categoryId), t.title, t.content, t.note, t.question, t.kind, ...t.values, prefLabel(t.preference), ...(t.actions||[]).flatMap(a=>[a.topic||"",a.intent||""]), groupName(t.groupId), sourceName(t.sourceTaskId), ...t.tags, ...t.screen, ...t.place, ...t.people].join(" ").toLowerCase().includes(query));
  return tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function taskListRow(t, library = false) {
  const deleted=!!t.deletedAt, done=t.mode==="once" && !!t.completedAt;
  const img=safeImage(t.image)||mediaUrl(t.image);
  const selected=db.items.find(i=>i.id===selectedTaskItems[t.id]);
  const info=[t.note,t.question].filter(Boolean);
  const content=(img?`<div class="task-visual compact"><img src="${esc(img)}" alt="" loading="lazy"></div>`:"")+(t.content?`<div class="task-content compact-content">${esc(t.content)}</div>`:"")+resourceHtml(t,true)+(selected?`<div class="selected-object-name">${esc(selected.name)}</div>`:"")+(t.sourceUrl?`<div class="resource-links"><a href="${esc(t.sourceUrl)}" target="_blank" rel="noopener">原始内容</a></div>`:"")+info.map(v=>`<p class="inline-task-note">${esc(v)}</p>`).join("")+sourceContextHtml(t,true);
  const actions=deleted ? iconButton("restore","恢复任务","data-restore",t.id)+iconButton("trash","彻底删除","data-purge",t.id) : done ? iconButton("restore","重新打开","data-reopen",t.id)+taskActionIcons(t) : taskRowActions(t);
  const select=library?`<label class="select-wrap"><input type="checkbox" data-select-id="${esc(t.id)}" aria-label="选择 ${esc(t.title)}" ${selectedIds.has(t.id)?"checked":""}></label>`:"";
  const row=`${select}<div class="task-summary-main"><div class="task-row-title" tabindex="0" data-task-edit="${esc(t.id)}" aria-label="${esc(t.title)}，双击编辑">${done?"✓ ":""}${esc(t.title)}</div></div><div class="inline-tools task-row-tools">${actions}</div>`;
  const cls=`task-item ${deleted?"deleted":""} ${done?"done":""}`;
  return content?`<details class="${cls}" data-task-id="${esc(t.id)}"><summary>${row}</summary><div class="task-detail">${content}</div></details>`:`<div class="${cls}" data-task-id="${esc(t.id)}"><div class="task-row">${row}</div></div>`;
}
function taskRowActions(t) {
  return iconButton("play","做这个","data-start",t.id)+iconButton("complete",t.mode==="once"?"完成任务":"记一次完成","data-complete",t.id)+iconButton("opinion","记想法","data-opinion",t.id)+taskActionIcons(t);
}
function renderLibrary() {
  renderCounts(); renderGroups(); renderLibraryFilters();
  const tasks = libraryVisible();
  document.getElementById("libraryMatchCount").textContent = `${tasks.length} 个任务`; document.getElementById("libraryResultCount").textContent=`${tasks.length} 项`;
  document.getElementById("taskList").classList.toggle("manage-mode", manageMode);
  document.getElementById("manageBtn").textContent = manageMode ? "完成" : "管理";
  if (!tasks.length) { document.getElementById("taskList").innerHTML = `<div class="empty">${libraryTab === "已完成" ? "还没有完成的一次性任务。" : libraryTab === "已删除" ? "没有已删除任务。" : "这里没有符合条件的任务。"}</div>`; updateBulk(); return; }
  document.getElementById("taskList").innerHTML = tasks.map(t => taskListRow(t, true)).join("");
  updateBulk();
}
function renderCounts() { document.getElementById("activeCount").textContent = availableTasks().length; document.getElementById("completedCount").textContent = completedTasks().length; document.getElementById("deletedCount").textContent = deletedTasks().length; }
function toggleManage() { manageMode = !manageMode; selectedIds.clear(); renderLibrary(); }
function updateBulk() { document.getElementById("bulkPrefBtn").hidden=libraryTab==="已删除"; document.getElementById("bulkbar").classList.toggle("show", manageMode); document.getElementById("selectedCount").textContent = `已选 ${selectedIds.size} 项`; document.getElementById("bulkActionBtn").textContent = libraryTab === "已删除" ? "恢复" : "删除"; }
function selectVisible() { for (const t of libraryVisible()) selectedIds.add(t.id); renderLibrary(); }
function bulkAction() { if (!selectedIds.size) return; const ids = [...selectedIds]; if (libraryTab === "已删除") restoreTasks(ids); else deleteTasks(ids); selectedIds.clear(); renderLibrary(); }

function renderGroupOptions(selected = "") {
  const el = document.getElementById("editGroup");
  el.innerHTML = `<option value="">不分组</option>${activeGroups().map(g => `<option value="${esc(g.id)}" ${g.id === selected ? "selected" : ""}>${esc(g.title)}${g.type === "finite" ? " · 有限" : " · 开放"}</option>`).join("")}`;
}
function renderSourceOptions(selected = "", editingId = null) {
  const el = document.getElementById("editSourceTask");
  const tasks = allActiveTasks().filter(t => t.id !== editingId).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  el.innerHTML = `<option value="">没有来源</option>${tasks.map(t => `<option value="${esc(t.id)}" ${t.id === selected ? "selected" : ""}>${esc(t.title)}</option>`).join("")}`;
}
function previewEditorImage() {
  const box = document.getElementById("editImagePreview"), img = document.getElementById("editImagePreviewImg");
  const raw=editorImageData || document.getElementById("editImageUrl").value; const src = safeImage(raw)||mediaUrl(raw);
  if (!src) { box.classList.remove("show"); img.removeAttribute("src"); return; }
  img.src = src; box.classList.add("show"); img.onerror = () => box.classList.remove("show");
}
function openEditor(id = null) {
  editorReturnScreen = currentScreen === "editor" ? "home" : currentScreen;
  document.querySelectorAll(".editor-list-group").forEach(el=>el.open=el.id==="editorExecutionGroup"||el.id==="editorClassificationGroup");
  editorTaskId = id; const t = id ? findTask(id) : null;
  document.getElementById("editorTitle").textContent = t ? "编辑任务" : "新增任务";
  document.getElementById("deleteEditBtn").hidden = !t;
  fillV5Editor(t);
  const resetBtn = document.getElementById("editorResetTimeBtn");
  if (resetBtn) resetBtn.hidden = !t || (db.activeTimer?.taskId !== t?.id && usedMinutes(t) < 0.05);
  editorImageData = ""; document.getElementById("editImageFile").value = "";
  renderGroupOptions(t?.groupId || ""); renderSourceOptions(t?.sourceTaskId || "", t?.id || null);
  document.getElementById("editTitle").value = t?.title || "";
  document.getElementById("editMode").value = t?.mode || "repeat";
  document.getElementById("editContent").value = t?.content || "";
  document.getElementById("editEnergy").value = t?.energy || "未设置";
  document.getElementById("editScope").value = t?.scope || "小任务";
  document.getElementById("editMinutes").value = t?.minutes || "";
  document.getElementById("editDuration").value = t?.duration || "";
  document.getElementById("editScreen").value = (t?.screen || []).join(", ");
  document.getElementById("editPlace").value = (t?.place || []).join(", ");
  document.getElementById("editPeople").value = (t?.people || []).join(", ");
  for(const id of ["editScreen","editPlace","editPeople"])document.getElementById(id).classList.remove("multi-visible");
  document.getElementById("editKind").value = t?.kind || "";
  document.getElementById("editNote").value = t?.note || "";
  document.getElementById("editTags").value = (t?.tags || []).join(", ");
  document.getElementById("editImageUrls").value = (t?.resources || []).filter(r => r.type === "image").map(r => r.value).join("\n");
  document.getElementById("editLinks").value = (t?.resources || []).filter(r => r.type === "link").map(r => r.value).join("\n");
  if (t && /^data:image\//i.test(t.image || "")) { editorImageData = t.image; document.getElementById("editImageUrl").value = ""; } else document.getElementById("editImageUrl").value = t?.image || "";
  previewEditorImage(); showScreen("editor");
}
function collectEditor() {
  const title = document.getElementById("editTitle").value.trim(); if (!title) { toast("先写任务名"); return null; }
  const minutes = Number(document.getElementById("editMinutes").value)>0 ? Number(document.getElementById("editMinutes").value) : null;
  return {
    title,
    mode: document.getElementById("editMode").value,
    groupId: document.getElementById("editGroup").value || null,
    sourceTaskId: document.getElementById("editSourceTask").value || null,
    content: document.getElementById("editContent").value.trim(),
    energy: document.getElementById("editEnergy").value,
    scope: document.getElementById("editScope").value,
    minutes,
    duration: minutes ? (document.getElementById("editDuration").value.trim() || `${minutes} 分钟`) : "未设置",
    screen: list(document.getElementById("editScreen").value),
    place: list(document.getElementById("editPlace").value),
    people: list(document.getElementById("editPeople").value),
    kind: document.getElementById("editKind").value.trim() || "其他",
    note: document.getElementById("editNote").value.trim(),
    image: editorImageData || safeImage(document.getElementById("editImageUrl").value) || relativeMedia(document.getElementById("editImageUrl").value),
    resources: [
      ...lines(document.getElementById("editImageUrls").value).filter(x => safeHttp(x)||relativeMedia(x)).map(value => ({ type: "image", value })),
      ...lines(document.getElementById("editLinks").value).filter(x => safeHttp(x)||relativeMedia(x)).map(value => ({ type: "link", value })),
      ...lines(document.getElementById("editVideos").value).filter(x=>safeHttp(x)||relativeMedia(x)).map((value,i)=>({type:"video",value,poster:i===0?document.getElementById("editVideoPoster").value.trim():findTask(editorTaskId)?.resources?.find(r=>r.type==="video"&&r.value===value)?.poster||""})),
      ...(findTask(editorTaskId)?.resources||[]).filter(r=>r.type==="text")
    ],
    tags: list(document.getElementById("editTags").value),
    weight: findTask(editorTaskId)?.weight || 1,
    ...collectV5Editor()
  };
}
function saveEditor() {
  const data = collectEditor(); if (!data) return;
  if (editorTaskId) {
    const t = findTask(editorTaskId); if (!t) return;
    checkpoint("编辑任务");
    const oldMode = t.mode;
    data.resources=data.resources.map(r=>({...t.resources.find(x=>x.type===r.type&&x.value===r.value),...r}));
    Object.assign(t, normalizeTask({...t,...data, updatedAt:now()}));
    if (data.mode === "repeat") t.completedAt = null;
    if (oldMode === "repeat" && data.mode === "once") t.completedAt = null;
    save(); toast("已保存"); showScreen(editorReturnScreen);
  } else {
    checkpoint("新增任务");
    const t = normalizeTask({ id: uid("task"), ...data, createdAt: now(), updatedAt: now() });
    db.tasks.push(t); save(); renderAll(); toast("已加入任务库"); startFromLibrary(t.id);
  }
}
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onerror = () => reject(new Error("图片读取失败"));
    reader.onload = () => {
      const img = new Image(); img.onerror = () => reject(new Error("图片格式不支持"));
      img.onload = () => {
        const max = 960; let w = img.naturalWidth, h = img.naturalHeight; const scale = Math.min(1, max / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale));
        const c = document.createElement("canvas"); c.width = w; c.height = h; const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0, w, h);
        let data = c.toDataURL("image/webp", .76); if (!data.startsWith("data:image/webp")) data = c.toDataURL("image/jpeg", .78); resolve(data);
      }; img.src = reader.result;
    }; reader.readAsDataURL(file);
  });
}

function openGroupEditor(id = null) {
  groupEditorId = id; const g = id ? findGroup(id) : null;
  document.getElementById("groupModalTitle").textContent = g ? "编辑任务组" : "新建任务组";
  document.getElementById("groupTitle").value = g?.title || "";
  document.getElementById("groupType").value = g?.type || "finite";
  document.getElementById("groupDescription").value = g?.description || "";
  document.getElementById("deleteGroupBtn").hidden = !g;
  document.getElementById("groupModal").classList.add("show"); syncAllSegments();
}
function closeGroupEditor() { groupEditorId = null; document.getElementById("groupModal").classList.remove("show"); }
function saveGroupEditor() {
  const title = document.getElementById("groupTitle").value.trim(); if (!title) return toast("先写组名");
  const duplicate = activeGroups().find(g => g.title === title && g.id !== groupEditorId); if (duplicate) return toast("已经有同名任务组");
  const data = { title, type: document.getElementById("groupType").value === "open" ? "open" : "finite", description: document.getElementById("groupDescription").value.trim() };
  if (groupEditorId) { const g = findGroup(groupEditorId); if (!g) return; checkpoint("编辑任务组"); Object.assign(g, data, { updatedAt: now() }); }
  else { checkpoint("新增任务组"); db.groups.push(normalizeGroup({ id: uid("group"), ...data })); }
  save(); closeGroupEditor(); renderLibrary(); renderGroupOptions(); toast("任务组已保存");
}
function deleteGroup(id) {
  const g = findGroup(id); if (!g) return;
  confirmBox("删除任务组", `删除“${g.title}”只会取消分组，组里的任务会保留。`, () => {
    checkpoint("删除任务组");
    g.deletedAt = now(); g.updatedAt = now();
    db.tasks.forEach(t => { if (t.groupId === id) { t.groupId = null; t.updatedAt = now(); } });
    if (selectedGroupId === id) selectedGroupId = "all";
    save(); closeGroupEditor(); renderAll(); toast("任务组已删除，任务已保留");
  });
}

function deleteTasks(ids, personalReason=null) {
  if(personalReason===null) { pendingDeleteIds=ids; document.getElementById("deleteReasonInput").value=""; document.getElementById("deleteReasonModal").classList.add("show"); return; }
  const targets = ids.map(findTask).filter(t => t && !t.deletedAt); if (!targets.length) return;
  checkpoint(targets.length > 1 ? `删除 ${targets.length} 个任务` : "删除任务");
  if (db.activeTimer && ids.includes(db.activeTimer.taskId)) stopTimer(false);
  for (const t of targets) { const signal=pushTaskSignal(t, "delete", "", "soft-delete"); if(signal)signal.deleteReason=personalReason; t.deletedAt = now(); t.updatedAt = now(); db.deletionLog.unshift({ id: uid("delete"), taskId: t.id, title: t.title, at: now(), action: "删除", deleteReason:personalReason }); }
  if (ids.includes(db.lastTaskId)) db.lastTaskId = null;
  save(); pruneTrail();
  if (!currentTask()) selectNextAvailable();
  renderAll(); toast(targets.length > 1 ? `已删除 ${targets.length} 个任务` : "已删除");
}
function restoreTasks(ids) {
  const targets = ids.map(findTask).filter(t => t && t.deletedAt); if (!targets.length) return;
  checkpoint(targets.length > 1 ? `恢复 ${targets.length} 个任务` : "恢复任务");
  for (const t of targets) { t.deletedAt = null; t.updatedAt = now(); }
  save(); if (!currentTask()) selectNextAvailable(); renderAll(); toast(targets.length > 1 ? `已恢复 ${targets.length} 个任务` : "已恢复");
}
function purgeTask(id) {
  const t = findTask(id); if (!t) return;
  confirmBox("彻底删除任务", `“${t.title}”会从数据库中移除，但仍可通过“撤销上一步”恢复。`, () => {
    checkpoint("彻底删除任务"); if (db.activeTimer?.taskId === id) stopTimer(false);
    pushTaskSignal(t, "purge", "", "purge");
    db.tasks = db.tasks.filter(x => x.id !== id); db.tasks.forEach(x => { if (x.sourceTaskId === id) x.sourceTaskId = null; });
    db.deletionLog.unshift({ id: uid("delete"), taskId: id, title: t.title, at: now(), action: "彻底删除" });
    if (db.lastTaskId === id) db.lastTaskId = null;
    save(); pruneTrail(); if (!currentTask()) selectNextAvailable(); renderAll(); toast("已彻底删除");
  });
}
function renderHistory() {
  const el = document.getElementById("history"); document.getElementById("clearHistoryBtn").hidden = !db.records.length;
  if (!db.records.length) { el.innerHTML = '<div class="empty">还没有。</div>'; return; }
  const visible = db.records.slice(0, 60);
  el.innerHTML = visible.map(h => { const groupTitle = h.snapshot?.groupTitle || (h.groupId && groupName(h.groupId)) || ""; return `<div class="history-item"><strong>${esc(h.snapshot?.title || h.title)}</strong><small>${h.mode === "repeat" ? "完成一次" : "完成任务"}${groupTitle ? ` · ${esc(groupTitle)}` : ""} · ${formatDate(h.at)}</small>${h.reflection ? `<div class="history-reflection">${esc(h.reflection)}</div>` : ""}</div>`; }).join("") + (db.records.length > visible.length ? `<div class="retention-note">这里只显示最近 ${visible.length} 条；完整 ${db.records.length} 条会继续保留在数据库和导出文件中。</div>` : "");
}
function renderDeletionLog() {
  const el = document.getElementById("deletionLog"); document.getElementById("clearDeletionLogBtn").hidden = !db.deletionLog.length;
  if (!db.deletionLog.length) { el.innerHTML = '<div class="empty">还没有删除记录。</div>'; return; }
  el.innerHTML = db.deletionLog.slice(0, 80).map(x => `<div class="delete-log-item"><div class="delete-log-copy"><strong>${esc(x.title)}</strong><small>${esc(x.action || "删除")} · ${formatDate(x.at)}</small>${x.deleteReason?`<p>${esc(x.deleteReason)}</p>`:""}</div><button class="tiny-action" data-delete-log="${esc(x.id)}">删记录</button></div>`).join("");
}
function renderSignalHistory() {
  const el = document.getElementById("taskSignals");
  const clear = document.getElementById("clearTaskSignalsBtn");
  if (!el || !clear) return;
  clear.hidden = !db.taskSignals.length;
  if (!db.taskSignals.length) { el.innerHTML = '<div class="empty">还没有记录。</div>'; return; }
  const label = { opinion: "记录看法", not_done:"未执行", skip: "划到下一条", browse_back: "返回上一条", delete: "删除任务", purge: "彻底删除" };
  const visible = db.taskSignals.slice(0, 100);
  el.innerHTML = visible.map(x => {
    const title = x.snapshot?.title || x.taskId || "任务";
    const meta = [label[x.type] || x.type, x.snapshot?.groupTitle, formatDate(x.at)].filter(Boolean).join(" · ");
    return `<div class="signal-item ${x.type === "opinion" ? "opinion" : ""}"><strong>${esc(title)}</strong><small>${esc(meta)}</small>${x.note || x.deleteReason ? `<div class="signal-note">${esc(x.note || x.deleteReason)}</div>` : ""}</div>`;
  }).join("") + (db.taskSignals.length > visible.length ? `<div class="retention-note">这里只显示最近 ${visible.length} 条；完整 ${db.taskSignals.length} 条会继续保留在数据库和导出文件中。</div>` : "");
}
function clearTaskSignals() {
  if (!db.taskSignals.length) return;
  checkpoint("清空任务看法和行为记录");
  db.taskSignals = [];
  save();
  renderSignalHistory();
  renderHome();
  toast("任务看法和行为记录已清空");
}
function clearHistory() { if (!db.records.length) return; checkpoint("清空执行记录"); db.records = []; save(); renderHistory(); toast("已清空执行记录"); }
function clearDeletionLog() { if (!db.deletionLog.length) return; checkpoint("清空删除记录"); db.deletionLog = []; save(); renderDeletionLog(); toast("已清空删除记录"); }
function deleteLog(id) { const item = db.deletionLog.find(x => x.id === id); if (!item) return; checkpoint("删除一条删除记录"); db.deletionLog = db.deletionLog.filter(x => x.id !== id); save(); renderDeletionLog(); toast("记录已删除"); }
function renderUndo() { const last = undoStack[undoStack.length - 1]; const btn = document.getElementById("undoBtn"), status = document.getElementById("undoStatus"); btn.disabled = !last; status.hidden = !last; status.textContent = last ? last.label : ""; }

function exportDb() { downloadJson({format:"today-what-db-v5",version:5,exportedAt:now(),data:clone(db)},`今天干点啥_v5_${dayKey()}.json`); toast("数据库已导出"); }
function downloadJson(obj, name) { const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 800); }

function clearDb() { confirmBox("清空数据库", "会清空全部任务、任务组、个人分类与收藏、体验、执行记录和设置。请先导出备份；当前会话可撤销。", () => { checkpoint("清空数据库"); if (db.activeTimer) stopTimer(false); db = emptyDb(); manualTaskId=null; selectedGroupId = "all"; renderLibraryCategory(); save(); resetTrail(null); renderAll(); showScreen("home"); toast("数据库已清空"); }); }

function copyText(text,message="已复制") { if(navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(()=>toast(message)).catch(()=>window.prompt("复制这段内容：",text)); else window.prompt("复制这段内容：",text); }
function copyPrompt(){copyText(IMPORT_PROMPT,"导入提示词已复制");}
function confirmBox(title, text, action) { confirmAction = action; document.getElementById("confirmTitle").textContent = title; document.getElementById("confirmText").textContent = text; document.getElementById("confirmModal").classList.add("show"); }
function closeConfirm() { confirmAction = null; document.getElementById("confirmModal").classList.remove("show"); }
function toast(message, actionLabel, action) { const box = document.getElementById("toast"), text = document.getElementById("toastText"), button = document.getElementById("toastAction"); clearTimeout(toastTimer); text.textContent = message; if (actionLabel && action) { button.hidden = false; button.textContent = actionLabel; button.onclick = () => { box.classList.remove("show"); action(); }; } else button.hidden = true; box.classList.add("show"); toastTimer = setTimeout(() => box.classList.remove("show"), 2600); }
function showMePage(name = "") {
  if(name==="import"){openImport();return;}
  $("meOverview").hidden=!!name;
  document.querySelectorAll("[data-me-page]").forEach(el=>{el.hidden=el.dataset.mePage!==name;});
  const screen=document.querySelector('[data-screen="me"]'); screen.scrollTop=0;
  if(name) screen.querySelector('[data-me-page="'+name+'"] h2')?.focus({preventScroll:true});
  syncAllSegments();
}
function showScreen(name) {
  currentScreen = name;
  if(name === "me") showMePage();
  document.querySelectorAll(".screen").forEach(x => x.classList.toggle("active", x.dataset.screen === name));
  document.querySelectorAll("[data-nav]").forEach(x => x.classList.toggle("active", x.dataset.nav === name));
  if (name === "home") { ensureCurrentCandidate(); renderHome(); }
  if (name === "library") { renderLibraryCategory(); renderLibrary(); }
  if (name === "explore") renderExplore();
  if (name === "me") { renderSignalHistory(); renderHistory(); renderDeletionLog(); renderUndo(); renderStorageStatus(); renderContextDataSummary(); renderV5Settings(); }
  renderCounts();
  const screen = document.querySelector(`.screen[data-screen="${name}"]`); if (screen) screen.scrollTop = 0; syncAllSegments();
}
function renderAll() { renderHome(); renderLibrary(); renderHistory(); renderSignalHistory(); renderDeletionLog(); renderUndo(); renderStorageStatus(); renderContextDataSummary(); renderV5Settings(); renderExplore(); renderCounts(); syncAllSegments(); }

// 全局交互
document.addEventListener("click", e => {
  if(e.target.closest(".task-item>summary .inline-tools button")) e.preventDefault();
  const mePage=e.target.closest("[data-me-open],[data-me-back]"); if(mePage){showMePage(mePage.dataset.meOpen||"");return;}
  const nav = e.target.closest("[data-nav]"); if (nav) { nav.dataset.nav === "editor" ? openEditor() : showScreen(nav.dataset.nav); return; }
  const go = e.target.closest("[data-go]"); if (go) { go.dataset.go === "editor" ? openEditor() : showScreen(go.dataset.go); return; }
  const imp = e.target.closest("[data-import]"); if (imp) { openImport(); return; }
  const opinion = e.target.closest("[data-opinion]"); if (opinion) { openTaskOpinion(opinion.dataset.opinion); return; }
  const clearGroup = e.target.closest("[data-clear-group-filter]"); if (clearGroup) { selectedGroupId = "all"; selectedIds.clear(); renderLibrary(); return; }
  const ck = e.target.closest("[data-context-key]"); if (ck) { if (!contextDraft) contextDraft = clone(currentContextSpec()); const key = ck.dataset.contextKey, value = ck.dataset.contextValue; if (key === "energy") contextDraft.energy = value; else { contextDraft.filters[key] = value; if(key==="range"){contextDraft.filters.categoryId="全部";contextDraft.filters.kind="全部";contextDraft.filters.groupId="全部";contextDraft.filters.tags=[];} } renderContextModal(); return; }
  const cp = e.target.closest("[data-context-preset]"); if (cp) { const preset = db.contextPresets.find(x => x.id === cp.dataset.contextPreset); if (preset) applyContextSpec(preset, { source:"preset", presetId:preset.id }); return; }
  const ca = e.target.closest("[data-context-auto]"); if (ca) { const auto = contextAggregate().find(x => x.key === ca.dataset.contextAuto); if (auto) applyContextSpec(auto, { source:"manual" }); return; }
  const cdel = e.target.closest("[data-delete-context-preset]"); if (cdel) { e.stopPropagation(); deleteContextPreset(cdel.dataset.deleteContextPreset); return; }
  const lf = e.target.closest("#libraryFilterRows [data-filter-key],#libraryFurtherRows [data-filter-key]"); if (lf) { libraryFilters[lf.dataset.filterKey] = lf.dataset.filterValue; selectedIds.clear(); renderLibrary(); return; }
  const gf = e.target.closest("[data-group-filter]"); if (gf) { selectedGroupId = gf.dataset.groupFilter; selectedIds.clear(); renderLibrary(); return; }
  const eg = e.target.closest("[data-edit-group]"); if (eg) { openGroupEditor(eg.dataset.editGroup); return; }
  const edit = e.target.closest("[data-edit]"); if (edit) { openEditor(edit.dataset.edit); return; }
  const editHome = e.target.closest("[data-edit-home]"); if (editHome) { openEditor(editHome.dataset.editHome); return; }
  const del = e.target.closest("[data-delete]"); if (del) { deleteTasks([del.dataset.delete]); return; }
  const delHome = e.target.closest("[data-delete-home]"); if (delHome) { deleteTasks([delHome.dataset.deleteHome]); return; }
  const restore = e.target.closest("[data-restore]"); if (restore) { restoreTasks([restore.dataset.restore]); return; }
  const purge = e.target.closest("[data-purge]"); if (purge) { purgeTask(purge.dataset.purge); return; }
  const start = e.target.closest("[data-start]"); if (start) { startFromLibrary(start.dataset.start); return; }
  const complete = e.target.closest("[data-complete]"); if (complete) { completeTask(complete.dataset.complete); return; }
  const reopen = e.target.closest("[data-reopen]"); if (reopen) { reopenTask(reopen.dataset.reopen); return; }
  const log = e.target.closest("[data-delete-log]"); if (log) { deleteLog(log.dataset.deleteLog); return; }
  const summary = e.target.closest(".task-item summary"); if (summary && currentScreen==="library" && manageMode && !e.target.closest(".select-wrap")) e.preventDefault();
});
document.addEventListener("input", e => { if (e.target?.id === "contextTagInput") { if (!contextDraft) contextDraft = clone(currentContextSpec()); contextDraft.filters.tags = list(e.target.value); refreshContextTags(); document.getElementById("contextMatchCount").textContent = `${homePoolFor(contextDraft).length} 个任务`; } });
document.addEventListener("change", e => { const box = e.target.closest("[data-select-id]"); if (box) { box.checked ? selectedIds.add(box.dataset.selectId) : selectedIds.delete(box.dataset.selectId); updateBulk(); } });

document.getElementById("homeContextButton").onclick = openContextModal;
document.getElementById("closeContextBtn").onclick = closeContextModal;
document.getElementById("savePresetBtn").onclick = saveContextPreset;
document.getElementById("resetContextBtn").onclick = resetContextDraft;
document.getElementById("applyContextBtn").onclick = () => applyContextSpec(contextDraft || currentContextSpec(), { source:"manual" });
function closeLibraryFilter(){ $("libraryFilterModal").classList.remove("show");$("libraryFilterToggle").setAttribute("aria-expanded","false"); }
$("libraryFilterToggle").onclick=()=>{renderLibrary();$("libraryFilterModal").classList.add("show");$("libraryFilterToggle").setAttribute("aria-expanded","true");};
$("closeLibraryFilterBtn").onclick=closeLibraryFilter;$("applyLibraryFilters").onclick=()=>{closeLibraryFilter();document.querySelector('[data-screen="library"]').scrollTop=0;};
$("libraryFilterModal").addEventListener("click",e=>{if(e.target===$("libraryFilterModal"))closeLibraryFilter();});
document.addEventListener("change",e=>{const x=e.target;if(!x.matches("[data-quick-tag]"))return;const tag=x.dataset.quickTag;if(x.dataset.tagScope==="context"&&contextDraft){const arr=contextDraft.filters.tags;contextDraft.filters.tags=x.checked?[...new Set([...arr,tag])]:arr.filter(v=>v!==tag);$("contextTagInput").value=contextDraft.filters.tags.join("，");$("contextMatchCount").textContent=`${homePoolFor(contextDraft).length} 个任务`;refreshContextTags();}else if(x.dataset.tagScope==="library"){const arr=libraryFilters.tags||[];libraryFilters.tags=x.checked?[...new Set([...arr,tag])]:arr.filter(v=>v!==tag);$("libraryTagInput").value=libraryFilters.tags.join("，");selectedIds.clear();renderLibrary();}});
$("librarySearchBtn").onclick=()=>{const bar=$("librarySearchBar");bar.hidden=!bar.hidden;$("librarySearchBtn").setAttribute("aria-expanded",String(!bar.hidden));if(!bar.hidden)$("taskSearch").focus();else{$("taskSearch").value="";renderLibrary();}};
$("clearSearchBtn").onclick=()=>{ $("taskSearch").value="";$("librarySearchBar").hidden=true;$("librarySearchBtn").setAttribute("aria-expanded","false");renderLibrary();};
$("libraryTagInput").oninput=()=>{libraryFilters.tags=list($("libraryTagInput").value);selectedIds.clear();renderLibrary();};
$("exploreLocalSearchBtn").onclick=()=>{const input=$("exploreLocalFilter");input.hidden=!input.hidden;$("exploreLocalSearchBtn").setAttribute("aria-expanded",String(!input.hidden));if(!input.hidden)input.focus();else{input.value="";renderExplore();}};
$("exploreWebSearchBtn").onclick=()=>{const panel=document.querySelector('[data-screen="explore"] .v5-panel');panel.hidden=!panel.hidden;$("exploreWebSearchBtn").setAttribute("aria-expanded",String(!panel.hidden));if(!panel.hidden)$("exploreQuery").focus();};
document.getElementById("resetLibraryFilters").onclick = () => {libraryFilters=FILTER_EMPTY();selectedGroupId="all";$("libraryCategory").value="";$("libraryPref").value="";$("libraryTagInput").value="";selectedIds.clear();renderLibrary();syncAllSegments();};
document.getElementById("executeBtn").onclick = () => { const t = currentTask(); if (t) startTimer(t); };
document.getElementById("completeBtn").onclick = () => { const t = currentTask(); if (t) completeTask(t.id, { moveNext: true }); };
document.getElementById("homeOpinionBtn").onclick = () => { const t = currentTask(); if (t) openTaskOpinion(t.id); };
document.getElementById("taskSearch").oninput = () => renderLibrary();
document.getElementById("manageBtn").onclick = toggleManage;
document.getElementById("selectVisibleBtn").onclick = selectVisible;
document.getElementById("bulkActionBtn").onclick = bulkAction;
document.getElementById("addGroupBtn").onclick = () => openGroupEditor();
document.getElementById("saveGroupBtn").onclick = saveGroupEditor;
document.getElementById("cancelGroupBtn").onclick = closeGroupEditor;
document.getElementById("deleteGroupBtn").onclick = () => { if (groupEditorId) deleteGroup(groupEditorId); };
document.getElementById("editImageUrl").oninput = () => { editorImageData = ""; previewEditorImage(); };
document.getElementById("editImageFile").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { editorImageData = await compressImage(f); document.getElementById("editImageUrl").value = ""; previewEditorImage(); toast("配图已压缩并加入任务"); } catch (err) { toast(err.message || "图片处理失败"); } };
document.getElementById("removeImageBtn").onclick = () => { editorImageData = ""; document.getElementById("editImageUrl").value = ""; document.getElementById("editImageFile").value = ""; previewEditorImage(); };
document.getElementById("saveTaskBtn").onclick = saveEditor;
document.getElementById("editorAiBtn").onclick = copyPrompt;
document.getElementById("editorResetTimeBtn").onclick = () => { if (editorTaskId) resetTaskToday(editorTaskId); };
document.getElementById("cancelEditBtn").onclick = () => showScreen(editorReturnScreen);
document.getElementById("deleteEditBtn").onclick = () => { if (editorTaskId) { const id = editorTaskId; editorTaskId = null; deleteTasks([id]); showScreen("library"); } };
document.getElementById("clearHistoryBtn").onclick = () => confirmBox("清空执行记录", "仅清空这类记录，不删除任务。建议先导出备份。", clearHistory);
document.getElementById("clearTaskSignalsBtn").onclick = () => confirmBox("清空想法与行为", "仅清空这类记录，不删除任务。建议先导出备份。", clearTaskSignals);
document.getElementById("clearDeletionLogBtn").onclick = () => confirmBox("清空删除记录", "仅清空这类记录，不删除任务。建议先导出备份。", clearDeletionLog);
document.getElementById("openImportBtn").onclick = openImport;
document.getElementById("exportDbBtn").onclick = exportDb;
document.getElementById("checkAppUpdateBtn").onclick = checkAppUpdate;
document.getElementById("openContextBtn").onclick = openContextModal;
document.getElementById("exportContextBtn").onclick = exportContextAnalytics;
document.getElementById("clearContextUsageBtn").onclick = clearContextUsage;
document.getElementById("undoBtn").onclick = undo;
document.getElementById("clearDbBtn").onclick = clearDb;
document.getElementById("cancelImportBtn").onclick = closeImport;
document.getElementById("mergeImportBtn").onclick = () => commitImport("merge");
document.getElementById("replaceImportBtn").onclick = () => commitImport("replace");
document.getElementById("importFile").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { document.getElementById("importText").value = await f.text(); previewImport(); } catch { toast("文件读取失败"); } };
document.getElementById("pickAnotherImportBtn").onclick = pickImportFile;
document.getElementById("cancelCompleteBtn").onclick = closeCompletion;
document.getElementById("confirmCompleteBtn").onclick = () => finalizeCompletion(false);
document.getElementById("cancelOpinionBtn").onclick = closeTaskOpinion;
document.getElementById("saveOpinionBtn").onclick = saveTaskOpinion;
document.getElementById("confirmCancelBtn").onclick = closeConfirm;
document.getElementById("confirmOkBtn").onclick = () => { const fn = confirmAction; closeConfirm(); if (fn) fn(); };
document.querySelectorAll("[data-library-tab]").forEach(b => b.onclick = () => { libraryTab = b.dataset.libraryTab; document.querySelectorAll("[data-library-tab]").forEach(x => x.classList.toggle("active", x === b)); selectedIds.clear(); renderLibrary(); });

let swipeX = null, swipeY = null;
document.getElementById("taskStage").addEventListener("pointerdown", e => { if (e.target.closest("button,input,select,textarea,a,label,video,summary")) return; swipeX = e.clientX; swipeY = e.clientY; });
document.getElementById("taskStage").addEventListener("pointercancel",()=>{swipeX=swipeY=null;});
document.getElementById("taskStage").addEventListener("pointerup", e => { if (swipeX === null) return; const dx = e.clientX - swipeX, dy = e.clientY - swipeY; swipeX = swipeY = null; if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) dx < 0 ? userNextSlip("swipe-left") : userPrevSlip("swipe-right"); });
document.addEventListener("keydown", e => { if (currentScreen !== "home" || document.querySelector(".modal-backdrop.show")) return; const target = e.target; if (["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName) || target?.isContentEditable) return; if (e.key === "ArrowRight") { e.preventDefault(); userNextSlip("keyboard-right"); } else if (e.key === "ArrowLeft") { e.preventDefault(); userPrevSlip("keyboard-left"); } });
setInterval(updateHomeTimer, 1000);


/* V5.2: flat choices, optional help and direct editing. Native selects remain the data source. */
const PAGE_HELP={
 home:["首页","左右滑动换任务；电脑也可用方向键。双击任务标题可编辑。提醒与探索提示在编辑页中。默认抽取日常任务，在条件中可切换探索。计时和记录完成相互独立。"],
 library:["任务库","单击任务展开内容与注释，双击任务标题编辑；管理可批量调整推荐范围。任务组仍可单独筛选。"],
 editor:["任务编辑","只需任务名称。其他字段按需要填写。执行条件、资料、搜索配置和探索提示可以展开编辑；提醒不会默认显示在首页。"],
 explore:["探索与收藏","日常和探索使用同一份数据。可按分类选择对象，也可用五个平台搜索。外部搜索和远程媒体需要网络。"],
 me:["关于与帮助","任务、分类、对象、记录和设置保存在当前站点的浏览器 localStorage 中，不会上传。应用文件由 Service Worker 存在 Cache Storage，首次联网缓存完整后可离线打开。搜索、远程图片和视频需联网；本地上传的图片与任务一起保存。清除网站数据、系统回收存储、换域名或换设备可能丢失本地数据，请定期导出备份。应用不会在启动时主动下载新版；浏览器仍可能自行检查 Service Worker。检查更新会先完整下载，成功后切换，失败保留旧版本。"],
 context:["筛选条件","默认范围为日常；选择探索只抽取待探索任务，全部包含日常和探索，不包含隐藏任务。保存场景会记住所选条件。不限条件恢复日常。"],
 group:["任务组","有限组显示完成进度；开放组可持续增加内容。组名必填，其他说明可选。"],
 complete:["记录完成","可以直接记录一次完成；感受是选填，不需要回答任何问题。"],
 opinion:["任务想法","记录此刻对任务的想法，或明确这次没有执行。划过不等于不喜欢。"],
 import:["导入","可以粘贴外部 AI 返回的 JSON 或选择文件。普通内容导入忽略未经确认的个人字段；完整恢复会替换当前数据库，请先备份。"],
 delete:["删除任务","原因选填。软删除后不再推荐，可在已删除列表恢复。"],
 object:["对象与分类","名称必填，其他信息可选。偏好与是否体验过相互独立。"]
};
function showHelp(title, paragraphs, taskId=null){
 const modal=document.getElementById("helpModal");document.getElementById("helpTitle").textContent=title;
 document.getElementById("helpBody").innerHTML=paragraphs.filter(Boolean).map(x=>`<p>${esc(x)}</p>`).join("")+(taskId?`<button class="settings-row help-edit" data-help-edit="${esc(taskId)}">编辑任务 <span>›</span></button>`:"");modal.classList.add("show");document.getElementById("closeHelpBtn").focus();
}
function closeHelp(){document.getElementById("helpModal").classList.remove("show");}
document.getElementById("closeHelpBtn").onclick=closeHelp;
document.getElementById("helpModal").addEventListener("click",e=>{if(e.target.id==="helpModal")closeHelp();});
document.addEventListener("click",e=>{const edit=e.target.closest("[data-help-edit]");if(edit){closeHelp();openEditor(edit.dataset.helpEdit);return;}const b=e.target.closest("[data-help],[data-task-help]");if(!b)return;if(b.dataset.taskHelp){const t=findTask(b.dataset.taskHelp);if(t)showHelp("任务说明",[t.note,t.question,t.sourceTaskId?"来源："+sourceName(t.sourceTaskId):"", t.sourceRecordId?findRecord(t.sourceRecordId)?.reflection:"", "左右滑动换任务，双击任务标题可编辑。"],t.id);}else{const x=PAGE_HELP[b.dataset.help];if(x){const extra=b.closest(".modal")?.querySelectorAll(".ui-help-copy:not([hidden])");showHelp(x[0],[x[1],...Array.from(extra||[]).map(el=>el.textContent.trim()).filter(Boolean)]);}}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.getElementById("helpModal").classList.contains("show")){closeHelp();e.stopImmediatePropagation();}if(e.key==="Enter"&&e.target.matches("[data-task-edit]")){e.preventDefault();openEditor(e.target.dataset.taskEdit);}});
function taskEditTarget(el){if(manageMode&&currentScreen==="library"||el.closest("button,input,textarea,select,a,label,video"))return null;return el.closest("[data-task-edit]")?.dataset.taskEdit||el.closest(".task-item>summary")?.parentElement.dataset.taskId||null;}
document.addEventListener("dblclick",e=>{const id=taskEditTarget(e.target);if(id){e.preventDefault();openEditor(id);}});
let lastTap=null, tapStart=null;
document.addEventListener("pointerdown",e=>{if(e.pointerType!=="touch")return;tapStart={x:e.clientX,y:e.clientY,id:taskEditTarget(e.target)};},{passive:true});
document.addEventListener("pointerup",e=>{if(e.pointerType!=="touch"||!tapStart)return;const start=tapStart;tapStart=null;const id=taskEditTarget(e.target);if(!id||id!==start.id||Math.hypot(e.clientX-start.x,e.clientY-start.y)>12){lastTap=null;return;}const n=Date.now();if(lastTap?.id===id&&n-lastTap.at<360&&Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<32){lastTap=null;e.preventDefault();openEditor(id);}else lastTap={id,at:n,x:e.clientX,y:e.clientY};});
document.addEventListener("pointercancel",()=>{tapStart=null;lastTap=null;});
const LONG_SELECTS=new Set(["editCategory","editGroup","editSourceTask","editKind","libraryCategory","itemCat","importGroup","exploreCategorySelect","exploreMode"]);
function syncSegments(select){
 if(!select||select.multiple||LONG_SELECTS.has(select.id)||select.options.length<2||select.options.length>5)return;
 let group=select.nextElementSibling;if(!group?.classList.contains("direct-options")){group=document.createElement("div");group.className="direct-options";group.setAttribute("role","radiogroup");group.setAttribute("aria-label",select.labels?.[0]?.textContent?.trim()||select.getAttribute("aria-label")||"选择");select.after(group);select.classList.add("direct-native");}
 const signature=JSON.stringify(Array.from(select.options).map(o=>[o.value,o.textContent,o.disabled]));
 if(group.dataset.signature!==signature){group.dataset.signature=signature;group.replaceChildren(...Array.from(select.options).map(o=>{const b=document.createElement("button");b.type="button";b.innerHTML=`<span class="choice-mark" aria-hidden="true"></span>${esc(o.textContent.trim())}`;b.setAttribute("role","radio");b.dataset.optionValue=o.value;b.disabled=o.disabled;b.onclick=()=>{select.value=o.value;select.dispatchEvent(new Event("change",{bubbles:true}));syncSegments(select);};return b;}));}
 group.querySelectorAll("button").forEach(b=>{b.classList.toggle("selected",b.dataset.optionValue===select.value);b.setAttribute("aria-checked",String(b.dataset.optionValue===select.value));b.disabled=select.disabled||Array.from(select.options).find(o=>o.value===b.dataset.optionValue)?.disabled;});
}
function layoutDynamicLabels(){document.querySelectorAll("#v5ModalBody label:not(.v5-check),.v5-import-controls label").forEach(label=>{if(label.querySelector(":scope > .form-label"))return;const text=Array.from(label.childNodes).filter(x=>x.nodeType===3);if(!text.length)return;const span=document.createElement("span");span.className="form-label";span.textContent=text.map(x=>x.textContent).join("").trim();text.forEach(x=>x.remove());const control=document.createElement("span");control.className="form-control";while(label.firstChild)control.append(label.firstChild);label.append(span,control);});}
const MULTI_OPTIONS={editScreen:["无屏幕","手机","电脑"],editPlace:["在家","公司","出门","路上"],editPeople:["自己","家人朋友","垚垚"]};
function syncMultiField(id,options){const input=$(id);if(!input)return;let row=input.nextElementSibling;if(!row?.classList.contains("multi-options")){row=document.createElement("div");row.className="multi-options";input.after(row);row.innerHTML=options.map(v=>`<label class="multi-option"><input type="checkbox" data-multi-value="${esc(v)}">${esc(v)}</label>`).join("")+`<button type="button" class="multi-custom" aria-label="自定义选项">＋</button>`;row.querySelectorAll("[data-multi-value]").forEach(b=>b.onchange=()=>{const values=list(input.value),v=b.dataset.multiValue;input.value=(b.checked?[...new Set([...values,v])]:values.filter(x=>x!==v)).join(", ");syncMultiField(id,options);});row.querySelector(".multi-custom").onclick=()=>{input.classList.toggle("multi-visible");if(input.classList.contains("multi-visible"))input.focus();};input.addEventListener("input",()=>syncMultiField(id,options));}const values=list(input.value);if(values.some(v=>!options.includes(v)))input.classList.add("multi-visible");row.querySelectorAll("[data-multi-value]").forEach(b=>{b.checked=values.includes(b.dataset.multiValue);});}
function syncAllSegments(){layoutDynamicLabels();document.querySelectorAll("select").forEach(syncSegments);Object.entries(MULTI_OPTIONS).forEach(([id,options])=>syncMultiField(id,options));}
// Modal/import content is generated on demand; sync just after a render, without observing attribute updates.
const formObserver=new MutationObserver(records=>{if(records.some(r=>Array.from(r.addedNodes).some(n=>n.nodeType===1&&(n.matches?.("select,label,option")||n.querySelector?.("select,label")))))syncAllSegments();});
formObserver.observe(document.getElementById("v5ModalBody"),{childList:true,subtree:true});formObserver.observe(document.getElementById("importPreview"),{childList:true,subtree:true});
document.addEventListener("change",e=>{if(e.target.matches("select"))syncSegments(e.target);});

initV5();
load();
renderLibraryCategory();

if (db.activeTimer && !findTask(db.activeTimer.taskId)) db.activeTimer = null;
if (!homePool().some(t=>t.id===db.lastTaskId)) db.lastTaskId = homePool()[0]?.id || null;
resetTrail(db.lastTaskId);
if (db.lastTaskId) { markSeenInContext(db.lastTaskId); save(); }
renderAll(); showScreen("home");


const APP_BUILD_LABEL = "5.4.0";
document.getElementById("appVersion").textContent=APP_BUILD_LABEL;
function setAppUpdateStatus(text, summary = "已就绪") {
 const status=document.getElementById("appUpdateStatus"), summaryEl=document.getElementById("appUpdateSummary");
 if(status){status.textContent=text;status.hidden=!text;}if(summaryEl)summaryEl.textContent=summary;
}
function offlineSupported(){return window.isSecureContext && "serviceWorker" in navigator;}
async function getAppServiceWorkerRegistration(createIfMissing=false){if(!offlineSupported())return null;let r=await navigator.serviceWorker.getRegistration();if(!r&&createIfMissing)r=await navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});return r;}
function sendServiceWorkerMessage(worker,message,timeoutMs=20000){return new Promise((resolve,reject)=>{if(!worker)return reject(Error("离线服务尚未就绪"));const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();reject(Error("操作超时"));},timeoutMs);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();if(e.data?.ok)resolve(e.data);else reject(Error(e.data?.error||"操作失败"));};worker.postMessage(message,[channel.port2]);});}
async function readyWorker(registration){if(!registration)throw Error("不支持离线应用");const ready=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error("离线初始化超时")),16000))]);return ready.active||registration.active;}
async function inspectOffline(){const r=await getAppServiceWorkerRegistration(false);if(!r)return false;const worker=await readyWorker(r);const result=await sendServiceWorkerMessage(worker,{type:"SHELL_STATUS"},2500);return result.ready;}
async function checkAppUpdate(){const btn=document.getElementById("checkAppUpdateBtn");btn.disabled=true;const previous=document.getElementById("appUpdateSummary").textContent;setAppUpdateStatus("检查中",previous);try{const r=await getAppServiceWorkerRegistration(true);if(!r)throw Error("请通过 HTTPS 打开应用");await r.update().catch(()=>{});const worker=await readyWorker(r);const result=await sendServiceWorkerMessage(worker,{type:"REFRESH_APP_SHELL"},45000);setAppUpdateStatus(result.changed===false?"已是最新版":"已更新","已就绪");if(result.changed!==false){toast("更新完成");setTimeout(()=>location.reload(),250);}else toast("已是最新版");}catch(e){setAppUpdateStatus("更新失败",previous);toast("更新未完成，现有本地数据不变");}finally{btn.disabled=false;}}
async function initOfflineApp(){
 if(!offlineSupported()){setAppUpdateStatus("","未启用 · HTTPS");return;}
 try{let r=await getAppServiceWorkerRegistration(false);if(!r){setAppUpdateStatus("","首次缓存中");r=await getAppServiceWorkerRegistration(true);}const worker=await readyWorker(r);const result=await sendServiceWorkerMessage(worker,{type:"SHELL_STATUS"},3500);setAppUpdateStatus("",result.ready?"已就绪":"需联网缓存");}catch(e){setAppUpdateStatus("","待确认");}
 try{if(navigator.storage?.persist&&!(await navigator.storage.persisted()))document.getElementById("persistStorageBtn").hidden=false;}catch{}
}
document.getElementById("persistStorageBtn").onclick=async()=>{try{const ok=await navigator.storage.persist();if(ok)document.getElementById("persistStorageBtn").hidden=true;toast(ok?"已获得持久存储权限":"浏览器未授予权限，请保留备份");}catch{toast("当前浏览器不支持存储保护");}};
navigator.serviceWorker?.addEventListener("controllerchange",()=>{inspectOffline().then(ok=>{if(ok)setAppUpdateStatus("","已就绪");}).catch(()=>{});});
if(document.readyState==="complete")initOfflineApp();else window.addEventListener("load",initOfflineApp,{once:true});
