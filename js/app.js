const DB_KEY = "today_what_db_v4";
const UNDO_KEY = "today_what_undo_v4";
const AI_CONFIG_KEY = "today_what_ai_config_v1";
const AI_ANALYSIS_KEY = "today_what_ai_analysis_v1";
const ENERGY = ["没电", "有一点电", "挺精神"];
const SCOPE = ["小任务", "大任务", "工作"];
const MODES = ["once", "repeat"];
const DURATION_OPTIONS = ["全部", "10 分钟内", "10–30 分钟", "30–60 分钟", "1 小时以上"];
const CONTEXT_DURATION_OPTIONS = ["全部", "10 分钟内", "30 分钟内", "1 小时内"];

const emptyDb = () => ({
  version: 4,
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
  filters: { screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部", groupId: "全部", tags: [] },
  lastTaskId: null,
  seenByContext: {}
});

let db = emptyDb();
let undoStack = [];
let currentScreen = "home";
let libraryTab = "进行中";
let libraryFilters = { energy: "全部", screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部" };
let selectedGroupId = "all";
let editorTaskId = null;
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
  const type = ["image", "link", "text"].includes(r?.type) ? r.type : "link";
  const value = String(r?.value || r?.url || r?.content || "").trim();
  if (!value) return null;
  if ((type === "image" || type === "link") && !/^https?:\/\//i.test(value)) return null;
  return { id: safeId(r?.id) || uid("resource"), type, value, title: String(r?.title || "").trim() };
}
function lines(v) { return String(v || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean); }
function resourceHtml(task, compact = false) {
  const resources = Array.isArray(task?.resources) ? task.resources : [];
  const images = resources.filter(r => r.type === "image" && /^https?:\/\//i.test(r.value)).slice(0, compact ? 6 : 9);
  const links = resources.filter(r => r.type === "link" && /^https?:\/\//i.test(r.value)).slice(0, compact ? 4 : 6);
  const gallery = images.length ? `<div class="resource-gallery">${images.map((r,i) => `<a href="${esc(r.value)}" target="_blank" rel="noopener" title="${esc(r.title || `参考图 ${i+1}`)}"><img src="${esc(r.value)}" alt="${esc(r.title || `参考图 ${i+1}`)}" loading="lazy"></a>`).join("")}</div>` : "";
  const linkHtml = links.length ? `<div class="resource-links">${links.map((r,i) => `<a href="${esc(r.value)}" target="_blank" rel="noopener">${esc(r.title || `资料 ${i+1}`)}</a>`).join("")}</div>` : "";
  return gallery + linkHtml;
}

function normalizeTask(t) {
  const minutes = Math.max(1, Number(t?.minutes) || parseMinutes(t?.duration) || 15);
  const mode = MODES.includes(t?.mode) ? t.mode : "once";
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
    energy: ENERGY.includes(t?.energy) ? t.energy : "有一点电",
    scope: SCOPE.includes(t?.scope) ? t.scope : "小任务",
    duration: String(t?.duration || `${minutes} 分钟`),
    minutes,
    note: String(t?.note || "").trim(),
    image: safeImage(t?.image),
    resources,
    screen: list(t?.screen),
    place: list(t?.place),
    people: list(t?.people),
    kind: String(t?.kind || "其他").trim() || "其他",
    tags: list(t?.tags),
    weight: Math.min(3, Math.max(1, Number(t?.weight) || 1)),
    createdAt: t?.createdAt || now(),
    updatedAt: t?.updatedAt || now(),
    deletedAt: t?.deletedAt || null
  };
}


function normalizeTaskSignal(s) {
  if (!s || typeof s !== "object") return null;
  const type = ["opinion", "skip", "browse_back", "delete", "purge"].includes(s.type) ? s.type : "opinion";
  const snapshot = s.snapshot && typeof s.snapshot === "object" ? {
    title: String(s.snapshot.title || s.title || "").trim(),
    groupId: safeId(s.snapshot.groupId) || null,
    groupTitle: String(s.snapshot.groupTitle || "").trim(),
    kind: String(s.snapshot.kind || "").trim(),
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
    reflection: String(r.reflection || "").trim(),
    snapshot,
    at: r.at || now()
  };
}


function normalizeContextFilters(f) {
  const base = { screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部", groupId: "全部", tags: [] };
  const out = { ...base, ...(f || {}) };
  for (const k of ["screen", "place", "people", "duration", "kind", "groupId"]) out[k] = String(out[k] || "全部");
  out.tags = list(out.tags);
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
  const out = { ...base, ...(v || {}), version: 4 };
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

const AI_PROVIDER_DEFAULTS = {
  siliconflow: "https://api.siliconflow.cn/v1",
  openai: "https://api.openai.com/v1",
  custom: ""
};
const emptyAiSlot = () => ({ provider:"siliconflow", baseUrl:AI_PROVIDER_DEFAULTS.siliconflow, apiKey:"", model:"" });
const emptyAiConfig = () => ({ version:1, main:emptyAiSlot(), fast:emptyAiSlot() });
let aiConfig = emptyAiConfig();
let aiAnalysisState = null;
let aiAnalysisBusy = false;
function normalizeAiSlot(v) {
  const provider = ["siliconflow","openai","custom"].includes(v?.provider) ? v.provider : "custom";
  return { provider, baseUrl:String(v?.baseUrl || AI_PROVIDER_DEFAULTS[provider] || "").trim().replace(/\/+$/,""), apiKey:String(v?.apiKey || "").trim(), model:String(v?.model || "").trim() };
}
function normalizeAiConfig(v) { return { version:1, main:normalizeAiSlot(v?.main || emptyAiSlot()), fast:normalizeAiSlot(v?.fast || emptyAiSlot()) }; }
function loadAiConfig() { try { aiConfig=normalizeAiConfig(JSON.parse(storageGet(AI_CONFIG_KEY)||"null")||{}); } catch { aiConfig=emptyAiConfig(); } return aiConfig; }
function saveAiConfigLocal() { storageSet(AI_CONFIG_KEY, JSON.stringify(aiConfig)); renderAiStatus(); }
function aiSlotReady(slot) { const c=aiConfig[slot]; return !!(c?.baseUrl && c?.model); }
function aiRoleName(slot) { return slot === "fast" ? "副模型" : "主模型"; }
function aiEndpoint(c) { const base=String(c.baseUrl||"").trim().replace(/\/+$/,""); return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`; }
function aiContentFromResponse(data) {
  const content=data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(x=>typeof x==="string"?x:(x?.text||x?.content||"")).join("");
  if (typeof data?.output_text === "string") return data.output_text;
  return "";
}
async function aiChatWithConfig(c, messages, { jsonMode=false }={}) {
  if (!c?.baseUrl || !c?.model) throw new Error("请先配置 Base URL 和模型名");
  const headers={"Content-Type":"application/json"}; if(c.apiKey) headers.Authorization=`Bearer ${c.apiKey}`;
  const body={model:c.model,messages,stream:false}; if(jsonMode) body.response_format={type:"json_object"};
  const request=async payload=>{
    const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),30000);
    try {
      const res=await fetch(aiEndpoint(c),{method:"POST",headers,body:JSON.stringify(payload),signal:controller.signal,referrerPolicy:"no-referrer"});
      const raw=await res.text(); let data={}; try{data=JSON.parse(raw)}catch{}
      if(!res.ok){const msg=data?.error?.message||data?.message||raw.slice(0,240)||`HTTP ${res.status}`; const err=new Error(msg); err.status=res.status; throw err;}
      const text=aiContentFromResponse(data).trim(); if(!text) throw new Error("接口返回了空内容"); return text;
    } finally { clearTimeout(timer); }
  };
  try { return await request(body); }
  catch(err){ if(jsonMode && [400,404,422].includes(err?.status)){ const fallback={...body}; delete fallback.response_format; return await request(fallback); } throw err; }
}
async function aiChat(slot, messages, opts={}) { return aiChatWithConfig(aiConfig[slot], messages, opts); }
function parseJsonText(text) {
  const cleaned=String(text||"").trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/i,"");
  try{return JSON.parse(cleaned)}catch{}
  const a=cleaned.indexOf("{"), b=cleaned.lastIndexOf("}"); if(a>=0&&b>a) return JSON.parse(cleaned.slice(a,b+1));
  throw new Error("模型没有返回可解析的 JSON");
}
function aiProviderLabel(c) { return c?.provider === "siliconflow" ? "硅基流动" : c?.provider === "openai" ? "OpenAI" : "兼容 API"; }
function renderAiStatus() {
  const el=document.getElementById("aiStatusSummary"); if(el){ const m=aiSlotReady("main")?aiConfig.main.model:"未配置", f=aiSlotReady("fast")?aiConfig.fast.model:"未配置"; el.textContent=`主 ${m} · 副 ${f}`; }
}
function fillAiSlotForm(slot,c){
  document.getElementById(`${slot}Provider`).value=c.provider;
  document.getElementById(`${slot}BaseUrl`).value=c.baseUrl;
  document.getElementById(`${slot}ApiKey`).value=c.apiKey;
  document.getElementById(`${slot}Model`).value=c.model;
  document.getElementById(`${slot}TestStatus`).textContent=aiSlotReady(slot)?`${aiProviderLabel(c)} · 已填写`:"未配置";
}
function openAiConfig(){ fillAiSlotForm("main",aiConfig.main); fillAiSlotForm("fast",aiConfig.fast); document.getElementById("aiConfigModal").classList.add("show"); }
function closeAiConfig(){ document.getElementById("aiConfigModal").classList.remove("show"); }
function readAiSlotForm(slot){ return normalizeAiSlot({provider:document.getElementById(`${slot}Provider`).value,baseUrl:document.getElementById(`${slot}BaseUrl`).value,apiKey:document.getElementById(`${slot}ApiKey`).value,model:document.getElementById(`${slot}Model`).value}); }
function saveAiConfigFromForm(){ aiConfig=normalizeAiConfig({main:readAiSlotForm("main"),fast:readAiSlotForm("fast")}); saveAiConfigLocal(); closeAiConfig(); toast("AI 模型配置已保存"); }
function applyProviderPreset(slot){ const provider=document.getElementById(`${slot}Provider`).value; const input=document.getElementById(`${slot}BaseUrl`); const defaults=Object.values(AI_PROVIDER_DEFAULTS).filter(Boolean); if(!input.value.trim() || defaults.includes(input.value.trim().replace(/\/+$/,""))) input.value=AI_PROVIDER_DEFAULTS[provider]||""; }
async function testAiSlot(slot){
  const status=document.getElementById(`${slot}TestStatus`); const btn=document.getElementById(`${slot}TestBtn`); const c=readAiSlotForm(slot); status.textContent="测试中…"; btn.disabled=true;
  try{ const text=await aiChatWithConfig(c,[{role:"system",content:"只需确认连接。"},{role:"user",content:"请只回复 OK"}]); status.textContent=`✓ 已连接 · ${text.slice(0,30)}`; }
  catch(err){ status.textContent=`连接失败：${err.message||err}`; }
  finally{btn.disabled=false;}
}
function aiCatalog(){
  return {
    energy:["全部",...ENERGY], duration:CONTEXT_DURATION_OPTIONS,
    groups:activeGroups().map(g=>({id:g.id,title:g.title})), kinds:dynamicValues("kind"), tags:allKnownTags(),
    places:dynamicValues("place"), people:dynamicValues("people"), screens:dynamicValues("screen")
  };
}
function matchKnown(value, values){ if(!value || value==="全部") return "全部"; const raw=String(value).trim(); return values.find(x=>String(x).toLowerCase()===raw.toLowerCase()) || "全部"; }
function contextFromAiObject(obj){
  const catalog=aiCatalog();
  let gid=String(obj?.groupId||"").trim(); const gtitle=String(obj?.group||obj?.groupTitle||"").trim();
  if(!activeGroups().some(g=>g.id===gid) && gtitle) gid=activeGroups().find(g=>g.title===gtitle)?.id||"全部";
  if(!activeGroups().some(g=>g.id===gid)) gid="全部";
  const tags=list(obj?.tags).map(t=>catalog.tags.find(x=>x.toLowerCase()===String(t).toLowerCase())).filter(Boolean);
  return normalizeContextSpec({
    energy:matchKnown(obj?.energy,catalog.energy),
    filters:{
      duration:matchKnown(obj?.duration,catalog.duration), place:matchKnown(obj?.place,catalog.places), people:matchKnown(obj?.people,catalog.people), screen:matchKnown(obj?.screen,catalog.screens), kind:matchKnown(obj?.kind,catalog.kinds), groupId:gid, tags
    }
  });
}
function setAiContextBusy(busy,label=""){
  for(const id of ["aiParseContextBtn"]){const b=document.getElementById(id); if(b)b.disabled=busy;}
  const status=document.getElementById("aiContextStatus"); if(status){status.hidden=!label; status.textContent=label||"";}
}
async function aiParseContext(){
  if(!aiSlotReady("fast")) return toast("先在“我的 → AI 模型”配置副模型");
  const text=document.getElementById("aiContextInput").value.trim(); if(!text) return toast("先输入一句你现在的情况");
  const catalog=aiCatalog(); setAiContextBusy(true,"副模型正在理解…");
  const schema={energy:"全部 | 没电 | 有一点电 | 挺精神",duration:"全部 | 10 分钟内 | 30 分钟内 | 1 小时内",place:"全部或已有地点",people:"全部或已有人物",screen:"全部或已有屏幕",kind:"全部或已有类型",groupId:"全部或已有任务组 id",tags:["已有标签"]};
  const messages=[
    {role:"system",content:`你是 Today What 的筛选解析器。把用户自然语言转换成筛选 JSON。只输出 JSON，不解释。未明确的信息必须填“全部”或空数组；不要自行创造数据库中不存在的值。多个 tags 表示任一标签命中即可。可用值：${JSON.stringify(catalog)}。输出结构：${JSON.stringify(schema)}`},
    {role:"user",content:text}
  ];
  try{ const raw=await aiChat("fast",messages,{jsonMode:true}); contextDraft=contextFromAiObject(parseJsonText(raw)); renderContextModal(); setAiContextBusy(false,`已理解：${contextSummary(contextDraft,true)}`); }
  catch(err){ setAiContextBusy(false,`理解失败：${err.message||err}`); }
}
function nextTaskGenerationContext(id, recordId = null) {
  const record = recordId ? db.records.find(r => r.id === recordId) : db.records.find(r => r.taskId === id);
  const t = findTask(id);
  const snapshot = record?.snapshot || {};
  if (!t && !record) return null;
  return {
    task: t,
    record,
    taskId: t?.id || record?.taskId || id || "",
    taskTitle: t?.title || snapshot.title || record?.title || "已删除任务",
    groupTitle: t ? (findGroup(t.groupId)?.title || snapshot.groupTitle || "") : (snapshot.groupTitle || ""),
    content: t ? [t.content, t.note].filter(Boolean).join("\n") : "原任务已删除，可根据历史快照与感受继续生成",
    reflection: record?.reflection || "",
    snapshot
  };
}
function normalizeAiNextPayload(obj, ctx) {
  const out = obj && typeof obj === "object" ? clone(obj) : {};
  let tasks = out?.format === "today-what-db-v4" ? out?.data?.tasks : out?.tasks;
  if (!Array.isArray(tasks)) throw new Error("主模型没有返回 tasks 数组");
  tasks = tasks.slice(0, 6).map(raw => ({
    ...raw,
    sourceTaskId: raw?.sourceTaskId || ctx.taskId || null,
    sourceRecordId: raw?.sourceRecordId || ctx.record?.id || null
  }));
  if (out?.format === "today-what-db-v4") {
    out.data = { ...(out.data || {}), groups: Array.isArray(out.data?.groups) ? out.data.groups : [], tasks, records: [], taskSignals: [] };
    return out;
  }
  return { format:"today-what-db-v4", version:4, data:{ groups:Array.isArray(out.groups)?out.groups:[], tasks, records:[], taskSignals:[] } };
}
let aiNextBusy = false;
async function aiGenerateNextTasks(id, recordId = null) {
  if (aiNextBusy) return;
  if (!aiSlotReady("main")) return toast("先在“我的 → AI 模型”配置主模型");
  const ctx = nextTaskGenerationContext(id, recordId);
  if (!ctx) return toast("找不到任务或执行记录");
  aiNextBusy = true;
  toast("主模型正在生成下一步…");
  const currentGroup = ctx.groupTitle || "无";
  const system = `你是 Today What 的“下一步任务生成器”。你的工作不是推荐现有任务，而是根据用户刚完成的任务和本次感受，生成少量真正值得继续做的新任务。只输出 JSON，不解释。\n\n输出必须符合 today-what-db-v4：{\"format\":\"today-what-db-v4\",\"version\":4,\"data\":{\"groups\":[],\"tasks\":[],\"records\":[],\"taskSignals\":[]}}。\n每个任务只做一件事，默认生成 1–4 个，最多 6 个。任务字段可包含 title, group, groupType, mode, content, energy, scope, duration, minutes, screen, place, people, kind, note, resources, tags, weight。不要写 id/createdAt/updatedAt/deletedAt/completedAt。\n如果下一步仍属于原主题，优先使用原任务组；只有形成明确的新有限计划时才新建 finite 组。content 只放马上执行所需的最小信息。不要伪造图片 URL。`;
  const user = `刚完成的任务：${ctx.taskTitle}\n任务 ID：${ctx.taskId || "无"}\n所属组：${currentGroup}\n任务内容：${ctx.content || "无"}\n本次执行记录 ID：${ctx.record?.id || "无"}\n本次感受/发现：${ctx.reflection || "未填写"}\n\n请生成下一步任务。`;
  try {
    const raw = await aiChat("main", [{role:"system",content:system},{role:"user",content:user}], {jsonMode:true});
    const payload = normalizeAiNextPayload(parseJsonText(raw), ctx);
    showImportPreviewFromObject(payload, "ai");
  } catch (err) {
    toast(`生成失败：${err.message || err}`);
  } finally { aiNextBusy = false; }
}
function loadAiAnalysis() {
  try {
    const raw = JSON.parse(storageGet(AI_ANALYSIS_KEY) || "null");
    aiAnalysisState = raw && typeof raw === "object" ? raw : null;
  } catch { aiAnalysisState = null; }
  return aiAnalysisState;
}
function saveAiAnalysis() {
  if (aiAnalysisState) storageSet(AI_ANALYSIS_KEY, JSON.stringify(aiAnalysisState));
  else { try { localStorage.removeItem(AI_ANALYSIS_KEY); } catch { delete volatileStore[AI_ANALYSIS_KEY]; } }
  renderAiAnalysis();
}
function analysisCutoff(days) {
  if (!Number(days)) return null;
  const d = new Date(); d.setDate(d.getDate() - Number(days)); return d;
}
function inAnalysisPeriod(at, days) {
  if (!Number(days)) return true;
  const d = new Date(at); if (isNaN(d)) return false;
  return d >= analysisCutoff(days);
}
function topCounts(items, getter, limit=12) {
  const m = new Map();
  for (const item of items) {
    const vals = Array.isArray(getter(item)) ? getter(item) : [getter(item)];
    for (const raw of vals) { const v=String(raw||"").trim(); if(v) m.set(v,(m.get(v)||0)+1); }
  }
  return [...m.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"zh-CN")).slice(0,limit).map(([name,count])=>({name,count}));
}
function analysisDurationBucket(v) {
  const n = parseMinutes(v); if (!n) return "未知"; if (n<=10) return "≤10 分钟"; if(n<=30) return "11–30 分钟"; if(n<=60) return "31–60 分钟"; return ">60 分钟";
}
function buildAnalysisDataset(days=30) {
  days = Number(days)||0;
  const records=db.records.filter(x=>inAnalysisPeriod(x.at,days));
  const signals=db.taskSignals.filter(x=>inAnalysisPeriod(x.at,days));
  const contexts=db.contextUsage.filter(x=>inAnalysisPeriod(x.at,days));
  const deletions=db.deletionLog.filter(x=>inAnalysisPeriod(x.at,days));
  const opinions=signals.filter(x=>x.type==="opinion"&&x.note).slice(0,40).map(x=>({at:x.at,task:x.snapshot?.title||"",group:x.snapshot?.groupTitle||"",kind:x.snapshot?.kind||"",note:x.note}));
  const reflections=records.filter(x=>x.reflection).slice(0,40).map(x=>({at:x.at,task:x.snapshot?.title||x.title||"",group:x.snapshot?.groupTitle||"",kind:x.snapshot?.kind||"",reflection:x.reflection}));
  const signalCounts={opinion:0,skip:0,browse_back:0,delete:0,purge:0};
  for(const x of signals) signalCounts[x.type]=(signalCounts[x.type]||0)+1;
  const contextRows = contexts.map(x=>({
    energy:x.energy||"全部", duration:x.filters?.duration||"全部", place:x.filters?.place||"全部", people:x.filters?.people||"全部", screen:x.filters?.screen||"全部", kind:x.filters?.kind||"全部", group:x.filters?.groupId&&x.filters.groupId!=="全部"?(groupName(x.filters.groupId)||x.filters.groupId):"全部", tags:list(x.filters?.tags)
  }));
  const contextTop=topCounts(contextRows,x=>[x.energy,x.duration,x.place,x.people,x.screen,x.kind,x.group,...x.tags].filter(v=>v&&v!=="全部"),15);
  const comboMap=new Map();
  for(const x of contexts){const key=contextKeyFromSpec(x), label=contextSummary(x,true); const cur=comboMap.get(key)||{label,count:0,lastUsedAt:null}; cur.count++; if(!cur.lastUsedAt||String(x.at)>cur.lastUsedAt)cur.lastUsedAt=x.at; comboMap.set(key,cur);}
  const topCombos=[...comboMap.values()].sort((a,b)=>b.count-a.count||String(b.lastUsedAt||"").localeCompare(String(a.lastUsedAt||""))).slice(0,10);
  const active=db.tasks.filter(t=>isAvailableTask(t));
  const completedOnce=db.tasks.filter(t=>t.mode==="once"&&t.completedAt&&!t.deletedAt);
  const finiteGroups=activeGroups().filter(g=>g.type==="finite").map(g=>{
    const tasks=db.tasks.filter(t=>t.groupId===g.id&&!t.deletedAt&&t.mode==="once"); const done=tasks.filter(t=>t.completedAt).length;
    return {title:g.title,done,total:tasks.length,percent:tasks.length?Math.round(done/tasks.length*100):0};
  }).filter(x=>x.total).slice(0,20);
  return {
    format:"today-what-analysis-v1", generatedAt:now(), period:{days,label:days?`最近 ${days} 天`:"全部数据",from:days?analysisCutoff(days).toISOString():null,to:now()},
    totals:{records:records.length,reflections:reflections.length,signals:signals.length,opinions:opinions.length,contextUses:contexts.length,deletions:deletions.length,currentActiveTasks:active.length,completedOnceTasks:completedOnce.length},
    completion:{byKind:topCounts(records,x=>x.snapshot?.kind||"其他"),byGroup:topCounts(records,x=>x.snapshot?.groupTitle||"未分组"),byEnergy:topCounts(records,x=>x.snapshot?.energy||"未知"),byDuration:topCounts(records,x=>analysisDurationBucket(x.snapshot?.duration)),byTags:topCounts(records,x=>x.snapshot?.tags||[],15),topTasks:topCounts(records,x=>x.snapshot?.title||x.title||"",15)},
    behavior:{counts:signalCounts,skipByKind:topCounts(signals.filter(x=>x.type==="skip"),x=>x.snapshot?.kind||"其他"),deleteByKind:topCounts(signals.filter(x=>x.type==="delete"||x.type==="purge"),x=>x.snapshot?.kind||"其他"),opinionByKind:topCounts(signals.filter(x=>x.type==="opinion"),x=>x.snapshot?.kind||"其他")},
    qualitative:{recentOpinions:opinions,recentReflections:reflections},
    contexts:{topElements:contextTop,topCombinations:topCombos,presets:[...db.contextPresets].sort((a,b)=>(b.useCount||0)-(a.useCount||0)).slice(0,12).map(x=>({title:x.title,useCount:x.useCount||0,lastUsedAt:x.lastUsedAt||null,summary:contextSummary(x,true)}))},
    currentPool:{byKind:topCounts(active,x=>x.kind),byEnergy:topCounts(active,x=>x.energy),byTags:topCounts(active,x=>x.tags,15),finiteGroupProgress:finiteGroups},
    signalGuide:{strong:["用户主动写的任务想法","完成后的真实感受","实际完成记录"],medium:["主动删除/彻底删除"],weak:["左右划过/返回，只代表当次未选择，不能直接解释为不喜欢"]}
  };
}
function analysisDatasetSummary(data){
  return `${data.period.label} · 完成记录 ${data.totals.records} · 看法 ${data.totals.opinions} · 场景 ${data.totals.contextUses}`;
}
function normalizeAnalysisReport(obj){
  if(!obj||typeof obj!=="object") throw new Error("主模型没有返回分析对象");
  const arr=(v,max=8)=>Array.isArray(v)?v.slice(0,max).map(x=>typeof x==="string"?{title:x,evidence:"",meaning:""}:{title:String(x?.title||""),evidence:String(x?.evidence||x?.why||""),meaning:String(x?.meaning||x?.action||"")}).filter(x=>x.title):[];
  return {confidence:["低","中","高"].includes(obj.confidence)?obj.confidence:"中",summary:String(obj.summary||"").trim(),patterns:arr(obj.patterns),frictions:arr(obj.frictions),suggestions:arr(obj.suggestions),questions:Array.isArray(obj.questions)?obj.questions.slice(0,6).map(x=>String(x||"").trim()).filter(Boolean):[]};
}
function analysisReportPlainText(state=aiAnalysisState){
  if(!state?.report) return ""; const r=state.report; const lines=[`Today What AI 分析`,`${state.periodLabel||""} · ${state.generatedAt?formatDate(state.generatedAt):""} · ${state.model||""}`,`\n总结\n${r.summary||""}`];
  const add=(name,items)=>{if(!items?.length)return; lines.push(`\n${name}`); items.forEach((x,i)=>lines.push(`${i+1}. ${x.title}${x.evidence?`\n   依据：${x.evidence}`:""}${x.meaning?`\n   ${x.meaning}`:""}`));};
  add("观察到的模式",r.patterns); add("可能的阻力",r.frictions); add("可尝试的调整",r.suggestions); if(r.questions?.length){lines.push("\n以后可以继续观察");r.questions.forEach((x,i)=>lines.push(`${i+1}. ${x}`));} return lines.join("\n");
}
function renderAiAnalysis(){
  const el=document.getElementById("aiAnalysisReport"), summary=document.getElementById("aiAnalysisSummary"), copy=document.getElementById("copyAnalysisBtn"), clear=document.getElementById("clearAiAnalysisBtn"); if(!el)return;
  if(!aiAnalysisState?.report){summary.textContent="未分析";copy.hidden=true;clear.hidden=true;el.innerHTML='<div class="empty">还没有分析。</div>';return;}
  const r=aiAnalysisState.report; summary.textContent=`${aiAnalysisState.periodLabel||""} · ${r.confidence}置信度`; copy.hidden=false;clear.hidden=false;
  const section=(title,items)=>!items?.length?"":`<div class="analysis-section"><strong>${esc(title)}</strong>${items.map(x=>`<div class="analysis-item"><b>${esc(x.title)}</b>${x.evidence?`<p>依据：${esc(x.evidence)}</p>`:""}${x.meaning?`<p>${esc(x.meaning)}</p>`:""}</div>`).join("")}</div>`;
  el.innerHTML=`<div class="analysis-head"><strong>${esc(aiAnalysisState.periodLabel||"AI 分析")}</strong><small>${esc(aiAnalysisState.model||"")} · ${formatDate(aiAnalysisState.generatedAt)} · ${esc(r.confidence)}置信度</small></div><div class="analysis-summary">${esc(r.summary||"暂无总结")}</div>${section("观察到的模式",r.patterns)}${section("可能的阻力",r.frictions)}${section("可尝试的调整",r.suggestions)}${r.questions?.length?`<div class="analysis-section"><strong>以后可以继续观察</strong>${r.questions.map(x=>`<div class="analysis-question">• ${esc(x)}</div>`).join("")}</div>`:""}`;
}
async function runAiAnalysis(){
  if(aiAnalysisBusy)return; if(!aiSlotReady("main"))return toast("先在“我的 → AI 模型”配置主模型");
  const days=Number(document.getElementById("analysisPeriod")?.value||30), data=buildAnalysisDataset(days); aiAnalysisBusy=true;
  const btn=document.getElementById("runAiAnalysisBtn"); if(btn){btn.disabled=true;btn.textContent="分析中…";} const el=document.getElementById("aiAnalysisReport"); if(el)el.innerHTML='<div class="empty">主模型正在分析…</div>';
  const system=`你是 Today What 的个人行动数据分析器。你只分析用户提供的数据，不做心理、医学、人格诊断，不假装知道数据以外的原因。必须区分“数据事实”和“合理推断”。\n\n信号权重：用户主动写的任务想法、完成后的感受、实际完成记录是强信号；主动删除是中等信号；普通左右划过/返回只是弱信号，绝不能直接解释成“不喜欢”。数据太少时必须降低置信度。\n\n只输出 JSON，结构：{"confidence":"低|中|高","summary":"一段总体总结","patterns":[{"title":"模式","evidence":"具体数据依据","meaning":"谨慎解释"}],"frictions":[{"title":"阻力","evidence":"依据","meaning":"可能意味着什么"}],"suggestions":[{"title":"可尝试的调整","evidence":"为什么","meaning":"一个很小的行动"}],"questions":["以后值得继续观察的问题"]}。patterns/frictions/suggestions 各 0–6 条。不要给任务打人格标签，不要夸大弱证据。`;
  try{const raw=await aiChat("main",[{role:"system",content:system},{role:"user",content:`请分析这份 Today What 本地统计摘要：\n${JSON.stringify(data)}`}],{jsonMode:true}); const report=normalizeAnalysisReport(parseJsonText(raw)); aiAnalysisState={version:1,generatedAt:now(),periodDays:days,periodLabel:data.period.label,model:aiConfig.main.model,report,inputTotals:data.totals}; saveAiAnalysis(); toast("AI 分析完成");}
  catch(err){if(el)el.innerHTML=`<div class="analysis-error">分析失败：${esc(err.message||err)}</div>`;toast(`分析失败：${err.message||err}`);} finally{aiAnalysisBusy=false;if(btn){btn.disabled=false;btn.textContent="主模型 · 分析";}}
}
function exportAnalysisInput(){const days=Number(document.getElementById("analysisPeriod")?.value||30),data=buildAnalysisDataset(days);downloadJson(data,`今天干点啥_AI分析输入_${days||"全部"}_${dayKey()}.json`);toast("分析输入已导出");}
function copyAiAnalysis(){const text=analysisReportPlainText();if(!text)return toast("还没有分析报告");copyText(text,"分析报告已复制");}
function clearAiAnalysis(){aiAnalysisState=null;saveAiAnalysis();toast("分析报告已清除");}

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
    : `<strong>✓ 本地保存 · ${kb} KB</strong>`;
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
function saveUndo() { storageSet(UNDO_KEY, JSON.stringify(undoStack)); }
function load() {
  loadAiConfig();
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
function checkpoint(label) { undoStack.push({ label, at: now(), db: clone(db) }); undoStack = undoStack.slice(-12); saveUndo(); renderUndo(); }
function undo() {
  const item = undoStack.pop();
  if (!item) return toast("没有可撤销的操作");
  stopTimer(false);
  db = normalizeDb(item.db);
  save(); saveUndo();
  selectedGroupId = "all";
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
function sourceContextHtml(t) {
  if (!t) return "";
  const record = t.sourceRecordId ? findRecord(t.sourceRecordId) : null;
  const sourceTask = t.sourceTaskId ? findTask(t.sourceTaskId) : null;
  const title = sourceTask?.title || record?.title || "";
  if (!title && !record?.reflection) return "";
  const meta = record?.at ? formatDate(record.at) : "";
  if (!record?.reflection) return `<div class="source-context source-context-plain">↳ 来自：${esc(title || "一次执行")}${meta ? `<span>${esc(meta)}</span>` : ""}</div>`;
  return `<details class="source-context"><summary>↳ 来自：${esc(title || "一次执行")}${meta ? `<span>${esc(meta)}</span>` : ""}</summary><div class="source-reflection">${esc(record.reflection)}</div></details>`;
}
function usageKey(id) { return `${dayKey()}|${id}`; }
function usedMinutes(task) { if (!task) return 0; let n = Number(db.dailyMinutes[usageKey(task.id)] || 0); if (db.activeTimer?.taskId === task.id) n += (Date.now() - db.activeTimer.startedAt) / 60000; return Math.max(0, n); }
function limitFor(task) { if (task.scope === "工作") return Infinity; return task.scope === "大任务" ? 120 : 40; }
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
  const lim = limitFor(task);
  if (Number.isFinite(lim) && usedMinutes(task) >= lim) return toast("这个任务今天已经到停止点了");
  db.activeTimer = { taskId: task.id, startedAt: Date.now() };
  save(); renderHome();
}
function completeTask(id, { moveNext = false } = {}) {
  const t = findTask(id);
  if (!t || t.deletedAt || (t.mode === "once" && t.completedAt)) return;
  pendingCompletion = { taskId: id, moveNext };
  document.getElementById("completeModalTitle").textContent = t.mode === "once" ? "完成这个任务" : "记录这一次";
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
  const record = normalizeExecutionRecord({ id: uid("record"), taskId: t.id, groupId: t.groupId || null, title: t.title, mode: t.mode, reflection, snapshot: taskSnapshot(t), at: now() });
  db.records.unshift(record);
  if (db.lastTaskId === t.id && t.mode === "once") db.lastTaskId = null;
  closeCompletion();
  save();
  if (moveNext || !currentTask()) selectNextAvailable();
  renderAll();
  if (copyNext) aiGenerateNextTasks(t.id, record.id);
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
  const count = taskOpinionCount(t.id);
  document.getElementById("opinionHint").textContent = count ? `这个任务已经记过 ${count} 条看法。新记录会继续保留。` : "记录你现在对它的真实想法就行，不需要整理成正式笔记。";
  document.getElementById("opinionModal").classList.add("show");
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
  if (!note) return toast("写一句真实想法就可以");
  checkpoint("记录任务看法");
  pushTaskSignal(t, "opinion", note);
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
function durationMatch(m, v) { if (v === "全部") return true; if (v === "10 分钟内") return m <= 10; if (v === "30 分钟内") return m <= 30; if (v === "1 小时内") return m <= 60; if (v === "10–30 分钟") return m > 10 && m <= 30; if (v === "30–60 分钟") return m > 30 && m < 60; if (v === "1 小时以上") return m >= 60; return true; }
function taskMatches(t, f) { return (f.energy === undefined || f.energy === "全部" || t.energy === f.energy) && (f.screen === "全部" || t.screen.includes(f.screen)) && (f.place === "全部" || t.place.includes(f.place)) && (f.people === "全部" || t.people.includes(f.people)) && durationMatch(t.minutes, f.duration) && (f.kind === "全部" || t.kind === f.kind); }
function currentContextSpec() { return normalizeContextSpec({ energy: db.energy, filters: db.filters }); }
function contextKeyFromSpec(spec) {
  const x = normalizeContextSpec(spec);
  return JSON.stringify({ energy:x.energy, screen:x.filters.screen, place:x.filters.place, people:x.filters.people, duration:x.filters.duration, kind:x.filters.kind, groupId:x.filters.groupId, tags:[...x.filters.tags].sort() });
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
    && tagsOk;
}
function homePoolFor(spec) { return availableTasks().filter(t => contextTaskMatches(t, spec)); }
function homePool() { return homePoolFor(currentContextSpec()); }
function contextEmoji(energy) { return energy === "没电" ? "🫠" : energy === "挺精神" ? "✨" : energy === "有一点电" ? "🙂" : ""; }
function contextSummary(spec, compact = false) {
  const x = normalizeContextSpec(spec), f=x.filters, parts=[];
  if (x.energy !== "全部") parts.push(`${contextEmoji(x.energy)} ${x.energy}`.trim());
  if (f.groupId !== "全部") parts.push(groupName(f.groupId) || "任务组");
  if (f.kind !== "全部") parts.push(f.kind);
  if (f.tags.length) parts.push(f.tags.slice(0,2).join("/"));
  if (f.place !== "全部") parts.push(f.place);
  if (f.duration !== "全部") parts.push(f.duration);
  if (f.people !== "全部") parts.push(f.people);
  if (f.screen !== "全部") parts.push(f.screen);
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
  if (db.activeTimer) stopTimer();
  const x = normalizeContextSpec(spec); db.energy = x.energy; db.filters = normalizeContextFilters(x.filters); db.lastTaskId = null;
  if (record) recordContextUsage(x, source, presetId);
  save(); resetTrail(null); nextSlip(); renderContextDataSummary();
  if (close) closeContextModal();
}

function nextTask() {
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
  if (current && poolIds.has(current.id)) return current;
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
function startFromLibrary(id) { const t = findTask(id); if (!isAvailableTask(t)) return; db.lastTaskId = id; db.energy = t.energy; db.filters = { screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部" }; markSeenInContext(id); save(); resetTrail(id); showScreen("home"); }

function renderFilterRows(containerId, filters, includeEnergy = false, tasks = availableTasks()) {
  const meta = filterMeta(tasks); const rows = [];
  if (includeEnergy) rows.push(["energy", "精力", ["全部", ...ENERGY]]);
  rows.push(["screen", "屏幕", meta.screen], ["place", "地点", meta.place], ["people", "和谁", meta.people], ["duration", "时长", meta.duration], ["kind", "类型", meta.kind]);
  document.getElementById(containerId).innerHTML = rows.map(([key, label, opts]) => `<div class="filter-row"><div class="filter-label">${label}</div><div class="chips">${opts.map(v => `<button class="chip ${filters[key] === v ? "active" : ""}" data-filter-key="${key}" data-filter-value="${esc(v)}">${esc(v)}</button>`).join("")}</div></div>`).join("");
}
function contextDraftRowsHtml(spec) {
  const x = normalizeContextSpec(spec); const meta = filterMeta(availableTasks());
  const groupOptions = [{value:"全部",label:"全部"}, ...activeGroups().map(g=>({value:g.id,label:g.title}))];
  const rows = [
    ["energy", "精力", ["全部", ...ENERGY]],
    ["duration", "时间", CONTEXT_DURATION_OPTIONS],
    ["groupId", "任务组", groupOptions],
    ["kind", "类型", meta.kind],
    ["place", "地点", meta.place],
    ["people", "和谁", meta.people],
    ["screen", "屏幕", meta.screen]
  ];
  const main = rows.map(([key,label,opts]) => {
    const current = key === "energy" ? x.energy : x.filters[key];
    const normalized = opts.map(v => typeof v === "string" ? {value:v,label:v} : v);
    return `<div class="context-condition-row"><div class="context-condition-label">${label}</div><div class="chips">${normalized.map(v => `<button class="chip ${current === v.value ? "active" : ""}" data-context-key="${key}" data-context-value="${esc(v.value)}">${esc(v.label)}</button>`).join("")}</div></div>`;
  }).join("");
  return main + `<div class="context-condition-row"><div class="context-condition-label">标签（任一）</div><input class="context-tag-input" id="contextTagInput" value="${esc(x.filters.tags.join("，"))}" placeholder="例如：画画，运动，AI"></div>`;
}

function renderHomeContextBar() {
  const el = document.getElementById("homeContextSummary"); if (el) el.textContent = contextSummary(currentContextSpec());
}
function renderContextModal() {
  if (!contextDraft) contextDraft = clone(currentContextSpec());
  document.getElementById("contextConditionRows").innerHTML = contextDraftRowsHtml(contextDraft);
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
function openContextModal() { contextDraft = clone(currentContextSpec()); const input=document.getElementById("aiContextInput"); if(input) input.value=""; renderContextModal(); document.getElementById("contextModal").classList.add("show"); focusInputNow(input); }
function closeContextModal() { document.getElementById("contextModal").classList.remove("show"); contextDraft = null; }
function resetContextDraft() { contextDraft = normalizeContextSpec({ energy: "全部", filters: { screen:"全部", place:"全部", people:"全部", duration:"全部", kind:"全部", groupId:"全部", tags:[] } }); renderContextModal(); }
function saveContextPreset() {
  if (!contextDraft) contextDraft = clone(currentContextSpec());
  const duplicate = db.contextPresets.find(p => contextKeyFromSpec(p) === contextKeyFromSpec(contextDraft));
  const name = window.prompt("给这个场景起个名字", duplicate?.title || contextSummary(contextDraft,true).replace(/^[^ ]+ /,""));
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
  stopEl.textContent = Number.isFinite(limit) ? `今日 ${Math.floor(used)} / ${limit} 分钟` : "工作不设停止上限";
  const executeBtn = document.getElementById("executeBtn");
  if (executeBtn) executeBtn.textContent = db.activeTimer?.taskId === t.id ? "■ 停止计时" : "▶ 开始这个";
}

function renderHome() {
  const card = document.getElementById("taskCard");
  const t = currentTask(); const pool = homePool();
  renderHomeContextBar();
  document.getElementById("executeBtn").disabled = !t;
  document.getElementById("completeBtn").disabled = !t;
  document.getElementById("homeOpinionBtn").disabled = !t;
  ensureTrail(); renderSlipHint();
  if (!t) {
    card.innerHTML = `<div class="empty-home"><div><strong>${availableTasks().length ? "当前筛选没有任务" : "现在没有可做任务"}</strong><div class="subtle">${allActiveTasks().length ? "可以换个条件、去任务库重新打开任务，或者新增下一步。" : "新增任务，或者导入 GPT 生成的任务数据。"}</div><div class="empty-actions"><button class="btn primary" data-go="editor">新增任务</button><button class="btn" data-import>导入 JSON</button></div></div></div>`;
    document.getElementById("executeBtn").textContent = "开始这个";
    document.getElementById("completeBtn").textContent = "✓ 完成";
    document.getElementById("homeOpinionBtn").title = "记录想法";
    return;
  }
  const used = usedMinutes(t); const limit = limitFor(t); const running = db.activeTimer?.taskId === t.id;
  const stop = Number.isFinite(limit) ? `今日 ${Math.floor(used)} / ${limit} 分钟` : "工作不设停止上限";
  const img = safeImage(t.image); const group = findGroup(t.groupId); const sourceContext = sourceContextHtml(t);
  const context = [group?.title || "", t.duration].filter(Boolean).join(" · ");
  const opinionCount = taskOpinionCount(t.id);
  const showTimer = running || used >= 0.05;
  card.innerHTML = `<div class="task-card-body"><div class="task-top"><div class="task-context">${esc(context)}</div><div class="card-tools"><button class="card-text-btn" data-edit-home="${esc(t.id)}">编辑</button></div></div>${img ? `<div class="task-visual"><img src="${esc(img)}" alt="" loading="lazy"></div>` : ""}<div class="task-title">${esc(t.title)}</div>${t.content ? `<div class="task-content">${esc(t.content)}</div>` : ""}${resourceHtml(t)}${sourceContext}${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ""}</div>${showTimer ? `<div class="timer-box"><div class="timer-row"><div class="timer">${formatTimer(used)}</div><div class="stopline">${esc(stop)}</div></div></div>` : ""}`;
  document.getElementById("homeOpinionBtn").title = opinionCount ? `记录想法（已有 ${opinionCount} 条）` : "记录想法";
  document.getElementById("executeBtn").textContent = running ? "■ 停止计时" : "▶ 开始这个";
  document.getElementById("completeBtn").textContent = t.mode === "once" ? "✓ 完成任务" : "✓ 记一次完成";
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
  const el = document.getElementById("groupList");
  const groups = activeGroups();
  const allClass = selectedGroupId === "all" ? "active" : "";
  const items = [`<button class="group-card ${allClass}" data-group-filter="all"><strong>全部</strong><span>${allActiveTasks().length} 个任务</span></button>`];
  for (const g of groups) {
    const s = groupStats(g.id); const active = selectedGroupId === g.id ? "active" : "";
    const progress = g.type === "finite" ? (s.onceTotal ? `<div class="group-progress"><i style="width:${s.percent}%"></i></div><span>${s.done}/${s.onceTotal} · 剩 ${s.left}</span>` : `<span>暂无一次性任务</span>`) : `<span>${s.total} 个任务 · 开放收集</span>`;
    items.push(`<div class="group-card-wrap"><button class="group-card ${active}" data-group-filter="${esc(g.id)}"><strong>${esc(g.title)}</strong>${progress}</button><button class="group-edit" data-edit-group="${esc(g.id)}" title="编辑任务组">✎</button></div>`);
  }
  el.innerHTML = items.join("");
  renderGroupFocus();
}
function renderLibraryFilters() {
  let tasks = libraryTab === "已删除" ? deletedTasks() : allActiveTasks();
  const meta = filterMeta(tasks);
  for (const k of ["screen", "place", "people", "kind"]) if (libraryFilters[k] !== "全部" && !meta[k].includes(libraryFilters[k])) libraryFilters[k] = "全部";
  renderFilterRows("libraryFilterRows", libraryFilters, true, tasks);
  const active = Object.values(libraryFilters).filter(v => v !== "全部");
  document.getElementById("libraryFilterSummary").textContent = (active.length ? active.join(" · ") : "不限条件") + "⌄";
}
function libraryVisible() {
  const query = document.getElementById("taskSearch").value.trim().toLowerCase();
  let tasks;
  if (libraryTab === "已删除") tasks = deletedTasks();
  else if (libraryTab === "已完成") tasks = completedTasks();
  else tasks = availableTasks();
  if (selectedGroupId !== "all") tasks = tasks.filter(t => t.groupId === selectedGroupId);
  tasks = tasks.filter(t => taskMatches(t, libraryFilters));
  if (query) tasks = tasks.filter(t => [t.title, t.content, t.note, t.kind, groupName(t.groupId), sourceName(t.sourceTaskId), ...t.tags, ...t.screen, ...t.place, ...t.people].join(" ").toLowerCase().includes(query));
  return tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function renderLibrary() {
  renderCounts(); renderGroups(); renderLibraryFilters();
  const tasks = libraryVisible();
  document.getElementById("libraryMatchCount").textContent = `${tasks.length} 个任务`;
  document.getElementById("taskList").classList.toggle("manage-mode", manageMode);
  document.getElementById("manageBtn").textContent = manageMode ? "完成" : "管理";
  if (!tasks.length) { document.getElementById("taskList").innerHTML = `<div class="empty">${libraryTab === "已完成" ? "还没有完成的一次性任务。" : libraryTab === "已删除" ? "没有已删除任务。" : "这里没有符合条件的任务。"}</div>`; updateBulk(); return; }
  document.getElementById("taskList").innerHTML = tasks.map(t => {
    const deleted = !!t.deletedAt; const done = t.mode === "once" && !!t.completedAt; const img = safeImage(t.image); const group = findGroup(t.groupId); const sourceContext = sourceContextHtml(t);
    const detail = [t.screen.length ? ["屏幕", t.screen.join(" / ")] : null, t.place.length ? ["地点", t.place.join(" / ")] : null, t.people.length ? ["和谁", t.people.join(" / ")] : null, ["精力", t.energy], ["类型", t.kind], ["大小", t.scope], ["性质", t.mode === "once" ? "一次性" : "可重复"]].filter(Boolean);
    const conditions = `<details class="task-conditions"><summary>执行条件</summary><div class="condition-grid">${detail.map(x => `<div class="condition"><b>${x[0]}</b><span>${esc(x[1])}</span></div>`).join("")}</div>${t.tags.length ? `<div class="tagline">${t.tags.map(x => `<span class="tag">${esc(x)}</span>`).join("")}</div>` : ""}</details>`;
    const actions = deleted
      ? `<button class="btn" data-restore="${esc(t.id)}">恢复</button><button class="btn danger" data-purge="${esc(t.id)}">彻底删除</button>`
      : done
        ? `<button class="btn primary" data-reopen="${esc(t.id)}">重新打开</button><button class="btn" data-edit="${esc(t.id)}">编辑</button>`
        : `<button class="btn primary" data-start="${esc(t.id)}">做这个</button><button class="btn" data-complete="${esc(t.id)}">${t.mode === "once" ? "完成" : "记一次"}</button><button class="btn" data-opinion="${esc(t.id)}">记看法</button><button class="btn" data-edit="${esc(t.id)}">编辑</button>`;
    return `<details class="task-item ${deleted ? "deleted" : ""} ${done ? "done" : ""}"><summary><label class="select-wrap"><input type="checkbox" data-select-id="${esc(t.id)}" ${selectedIds.has(t.id) ? "checked" : ""}></label>${img ? `<span class="task-thumb"><img src="${esc(img)}" alt="" loading="lazy"></span>` : ""}<div class="task-summary-main"><div class="task-row-title">${done ? "✓ " : ""}${esc(t.title)}</div><div class="task-row-mini">${group ? `${esc(group.title)} · ` : ""}${esc(t.duration)}${t.kind && t.kind !== "其他" ? ` · ${esc(t.kind)}` : ""}</div></div><span class="chevron">⌄</span></summary><div class="task-detail">${img ? `<div class="task-visual compact"><img src="${esc(img)}" alt="" loading="lazy"></div>` : ""}${t.content ? `<div class="task-content compact-content">${esc(t.content)}</div>` : ""}${resourceHtml(t, true)}${sourceContext}${t.note ? `<div class="task-note">${esc(t.note)}</div>` : ""}${conditions}<div class="task-detail-actions">${actions}</div></div></details>`;
  }).join("");
  updateBulk();
}
function renderCounts() { document.getElementById("activeCount").textContent = availableTasks().length; document.getElementById("completedCount").textContent = completedTasks().length; document.getElementById("deletedCount").textContent = deletedTasks().length; }
function toggleManage() { manageMode = !manageMode; selectedIds.clear(); renderLibrary(); }
function updateBulk() { document.getElementById("bulkbar").classList.toggle("show", manageMode); document.getElementById("selectedCount").textContent = `已选 ${selectedIds.size} 项`; document.getElementById("bulkActionBtn").textContent = libraryTab === "已删除" ? "恢复" : "删除"; }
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
  const src = safeImage(editorImageData || document.getElementById("editImageUrl").value);
  if (!src) { box.classList.remove("show"); img.removeAttribute("src"); return; }
  img.src = src; box.classList.add("show"); img.onerror = () => box.classList.remove("show");
}
function openEditor(id = null) {
  editorTaskId = id; const t = id ? findTask(id) : null;
  document.getElementById("editorTitle").textContent = t ? "编辑任务" : "新增任务";
  document.getElementById("deleteEditBtn").hidden = !t;
  const aiBtn = document.getElementById("editorAiBtn");
  if (aiBtn) aiBtn.querySelector("span").textContent = t ? "用主模型生成下一步" : "用 GPT 批量生成任务";
  const resetBtn = document.getElementById("editorResetTimeBtn");
  if (resetBtn) resetBtn.hidden = !t || (db.activeTimer?.taskId !== t?.id && usedMinutes(t) < 0.05);
  editorImageData = ""; document.getElementById("editImageFile").value = "";
  renderGroupOptions(t?.groupId || ""); renderSourceOptions(t?.sourceTaskId || "", t?.id || null);
  document.getElementById("editTitle").value = t?.title || "";
  document.getElementById("editMode").value = t?.mode || "once";
  document.getElementById("editContent").value = t?.content || "";
  document.getElementById("editEnergy").value = t?.energy || db.energy;
  document.getElementById("editScope").value = t?.scope || "小任务";
  document.getElementById("editMinutes").value = t?.minutes || 15;
  document.getElementById("editDuration").value = t?.duration || "";
  document.getElementById("editScreen").value = (t?.screen || []).join(", ");
  document.getElementById("editPlace").value = (t?.place || []).join(", ");
  document.getElementById("editPeople").value = (t?.people || []).join(", ");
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
  const minutes = Math.max(1, Number(document.getElementById("editMinutes").value) || 15);
  return {
    title,
    mode: document.getElementById("editMode").value,
    groupId: document.getElementById("editGroup").value || null,
    sourceTaskId: document.getElementById("editSourceTask").value || null,
    content: document.getElementById("editContent").value.trim(),
    energy: document.getElementById("editEnergy").value,
    scope: document.getElementById("editScope").value,
    minutes,
    duration: document.getElementById("editDuration").value.trim() || `${minutes} 分钟`,
    screen: list(document.getElementById("editScreen").value),
    place: list(document.getElementById("editPlace").value),
    people: list(document.getElementById("editPeople").value),
    kind: document.getElementById("editKind").value.trim() || "其他",
    note: document.getElementById("editNote").value.trim(),
    image: editorImageData || safeImage(document.getElementById("editImageUrl").value),
    resources: [
      ...lines(document.getElementById("editImageUrls").value).filter(x => /^https?:\/\//i.test(x)).map(value => ({ type: "image", value })),
      ...lines(document.getElementById("editLinks").value).filter(x => /^https?:\/\//i.test(x)).map(value => ({ type: "link", value }))
    ],
    tags: list(document.getElementById("editTags").value),
    weight: 1
  };
}
function saveEditor() {
  const data = collectEditor(); if (!data) return;
  if (editorTaskId) {
    const t = findTask(editorTaskId); if (!t) return;
    checkpoint("编辑任务");
    const oldMode = t.mode;
    Object.assign(t, data, { updatedAt: now() });
    if (data.mode === "repeat") t.completedAt = null;
    if (oldMode === "repeat" && data.mode === "once") t.completedAt = null;
    save(); toast("已保存"); showScreen("library");
  } else {
    checkpoint("新增任务");
    const t = normalizeTask({ id: uid("task"), ...data, createdAt: now(), updatedAt: now() });
    db.tasks.push(t); db.lastTaskId = t.id; db.energy = t.energy; save(); resetTrail(t.id); toast("已加入任务库"); showScreen("home");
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
  document.getElementById("groupModal").classList.add("show");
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

function deleteTasks(ids) {
  const targets = ids.map(findTask).filter(t => t && !t.deletedAt); if (!targets.length) return;
  checkpoint(targets.length > 1 ? `删除 ${targets.length} 个任务` : "删除任务");
  if (db.activeTimer && ids.includes(db.activeTimer.taskId)) stopTimer(false);
  for (const t of targets) { pushTaskSignal(t, "delete", "", "soft-delete"); t.deletedAt = now(); t.updatedAt = now(); db.deletionLog.unshift({ id: uid("delete"), taskId: t.id, title: t.title, at: now(), action: "删除" }); }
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
  const el = document.getElementById("history"); document.getElementById("clearHistoryBtn").disabled = !db.records.length;
  if (!db.records.length) { el.innerHTML = '<div class="empty">还没有。</div>'; return; }
  const visible = db.records.slice(0, 60);
  el.innerHTML = visible.map(h => { const groupTitle = h.snapshot?.groupTitle || (h.groupId && groupName(h.groupId)) || ""; return `<div class="history-item"><strong>${esc(h.snapshot?.title || h.title)}</strong><small>${h.mode === "repeat" ? "完成一次" : "完成任务"}${groupTitle ? ` · ${esc(groupTitle)}` : ""} · ${formatDate(h.at)}</small>${h.reflection ? `<div class="history-reflection">${esc(h.reflection)}</div>` : ""}<div class="task-detail-actions"><button class="btn small" data-copy-record-next="${esc(h.id)}">从这次生成下一步</button></div></div>`; }).join("") + (db.records.length > visible.length ? `<div class="retention-note">这里只显示最近 ${visible.length} 条；完整 ${db.records.length} 条会继续保留在数据库和导出文件中。</div>` : "");
}
function renderDeletionLog() {
  const el = document.getElementById("deletionLog"); document.getElementById("clearDeletionLogBtn").disabled = !db.deletionLog.length;
  if (!db.deletionLog.length) { el.innerHTML = '<div class="empty">还没有删除记录。</div>'; return; }
  el.innerHTML = db.deletionLog.slice(0, 80).map(x => `<div class="delete-log-item"><div class="delete-log-copy"><strong>${esc(x.title)}</strong><small>${esc(x.action || "删除")} · ${formatDate(x.at)}</small></div><button class="tiny-action" data-delete-log="${esc(x.id)}">删记录</button></div>`).join("");
}
function renderSignalHistory() {
  const el = document.getElementById("taskSignals");
  const clear = document.getElementById("clearTaskSignalsBtn");
  if (!el || !clear) return;
  clear.disabled = !db.taskSignals.length;
  if (!db.taskSignals.length) { el.innerHTML = '<div class="empty">还没有。可以点首页“完成”旁的 💬。</div>'; return; }
  const label = { opinion: "记录看法", skip: "划到下一条", browse_back: "返回上一条", delete: "删除任务", purge: "彻底删除" };
  const visible = db.taskSignals.slice(0, 100);
  el.innerHTML = visible.map(x => {
    const title = x.snapshot?.title || x.taskId || "任务";
    const meta = [label[x.type] || x.type, x.snapshot?.groupTitle, formatDate(x.at)].filter(Boolean).join(" · ");
    return `<div class="signal-item ${x.type === "opinion" ? "opinion" : ""}"><strong>${esc(title)}</strong><small>${esc(meta)}</small>${x.note ? `<div class="signal-note">${esc(x.note)}</div>` : ""}</div>`;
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
function renderUndo() { const last = undoStack[undoStack.length - 1]; const btn = document.getElementById("undoBtn"), status = document.getElementById("undoStatus"); btn.disabled = !last; status.hidden = !last; status.textContent = last ? `${last.label} · ${formatDate(last.at)}` : ""; }

function exportDb() {
  const payload = { format: "today-what-db-v4", version: 4, exportedAt: now(), data: { groups: db.groups, tasks: db.tasks, records: db.records, taskSignals: db.taskSignals, contextPresets: db.contextPresets, contextUsage: db.contextUsage, deletionLog: db.deletionLog, dailyMinutes: db.dailyMinutes } };
  downloadJson(payload, `今天干点啥_v4_${dayKey()}.json`); toast("数据库已导出");
}
function downloadJson(obj, name) { const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 800); }

function parseImport(obj) {
  if (obj?.format !== "today-what-db-v4" && !Array.isArray(obj?.tasks)) throw new Error("请使用 today-what-db-v4 JSON");
  const rawGroups = obj?.format === "today-what-db-v4" ? (obj.data?.groups || []) : (obj.groups || []);
  const rawTasks = obj?.format === "today-what-db-v4" ? (obj.data?.tasks || []) : (obj.tasks || []);
  const records = obj?.format === "today-what-db-v4" ? (obj.data?.records || []) : (obj.records || []);
  const taskSignals = obj?.format === "today-what-db-v4" ? (obj.data?.taskSignals || []) : (obj.taskSignals || []);
  const contextPresets = obj?.format === "today-what-db-v4" ? (obj.data?.contextPresets || []) : (obj.contextPresets || []);
  const contextUsage = obj?.format === "today-what-db-v4" ? (obj.data?.contextUsage || []) : (obj.contextUsage || []);
  const deletionLog = obj?.format === "today-what-db-v4" ? (obj.data?.deletionLog || []) : (obj.deletionLog || []);
  const dailyMinutes = obj?.format === "today-what-db-v4" ? (obj.data?.dailyMinutes || {}) : (obj.dailyMinutes || {});
  const groups = rawGroups.map(normalizeGroup).filter(g => g.title);
  const byTitle = new Map(groups.map(g => [g.title, g]));
  for (const rt of rawTasks) {
    const title = String(rt?.group || rt?.groupTitle || "").trim();
    if (title && !byTitle.has(title)) { const g = normalizeGroup({ title, type: rt?.groupType === "open" ? "open" : "finite" }); groups.push(g); byTitle.set(title, g); }
  }
  const tasks = rawTasks.map(rt => {
    const copy = { ...rt };
    const title = String(copy.group || copy.groupTitle || "").trim();
    if (!copy.groupId && title && byTitle.has(title)) copy.groupId = byTitle.get(title).id;
    return normalizeTask(copy);
  }).filter(t => t.title);
  return { groups, tasks, records: Array.isArray(records) ? records.map(normalizeExecutionRecord).filter(Boolean) : [], taskSignals: Array.isArray(taskSignals) ? taskSignals.map(normalizeTaskSignal).filter(Boolean) : [], contextPresets: Array.isArray(contextPresets) ? contextPresets.map(normalizeContextPreset).filter(x=>x.title) : [], contextUsage: Array.isArray(contextUsage) ? contextUsage.map(normalizeContextUsage).filter(Boolean) : [], deletionLog: Array.isArray(deletionLog) ? deletionLog : [], dailyMinutes: dailyMinutes && typeof dailyMinutes === "object" ? dailyMinutes : {} };
}
function openImport() { pickImportFile(); }
function pickImportFile() { const input = document.getElementById("importFile"); input.value = ""; input.click(); }
function closeImport() { document.getElementById("importModal").classList.remove("show"); pendingImport = null; pendingImportSource = "file"; }
function showImportPreviewFromObject(obj, source = "file") {
  try {
    const parsed = parseImport(obj); pendingImport = parsed; pendingImportSource = source;
    const deleted = parsed.tasks.filter(t => t.deletedAt).length; const once = parsed.tasks.filter(t => t.mode === "once").length; const repeat = parsed.tasks.filter(t => t.mode === "repeat").length;
    const isAi = source === "ai";
    document.getElementById("importModalTitle").textContent = isAi ? "主模型生成预览" : "导入预览";
    document.getElementById("importModalDesc").textContent = isAi ? "确认后把这些下一步加入任务库。" : "文件已经读取。确认数量后再合并或覆盖；不会先跳到设置页。";
    document.getElementById("importPreview").innerHTML = `${isAi ? "生成" : "读取"}成功：<b>${parsed.groups.length}</b> 个任务组、<b>${parsed.tasks.length}</b> 个任务（一次性 ${once} / 可重复 ${repeat} / 已删除 ${deleted}）${isAi ? "。" : `、<b>${parsed.records.length}</b> 条执行记录、<b>${parsed.taskSignals.length}</b> 条任务看法/行为记录、<b>${parsed.contextPresets.length}</b> 个场景预设、<b>${parsed.contextUsage.length}</b> 条场景使用记录。`}`;
    const replaceBtn = document.getElementById("replaceImportBtn"), mergeBtn = document.getElementById("mergeImportBtn"), anotherBtn = document.getElementById("pickAnotherImportBtn");
    replaceBtn.hidden = isAi; mergeBtn.textContent = isAi ? "加入任务库" : "合并导入"; anotherBtn.hidden = isAi;
    document.getElementById("importCommitActions").hidden = false;
    document.getElementById("importModal").classList.add("show");
  } catch (e) { pendingImport = null; pendingImportSource = "file"; document.getElementById("importCommitActions").hidden = true; document.getElementById("importPreview").textContent = `读取失败：${e.message}`; document.getElementById("importModal").classList.add("show"); }
}
function previewImport() {
  const text = document.getElementById("importText").value.trim();
  if (!text) return showImportPreviewFromObject({}, "file");
  try { showImportPreviewFromObject(JSON.parse(text), "file"); } catch (e) { pendingImport = null; document.getElementById("importCommitActions").hidden = true; document.getElementById("importPreview").textContent = `读取失败：${e.message}`; document.getElementById("importModal").classList.add("show"); }
}
function commitImport(mode) {
  if (!pendingImport) return;
  checkpoint(mode === "replace" ? "覆盖导入数据库" : "合并导入数据库"); if (db.activeTimer) stopTimer(false);
  if (mode === "replace") {
    const fresh = emptyDb(); fresh.groups = pendingImport.groups; fresh.tasks = pendingImport.tasks; fresh.records = pendingImport.records; fresh.taskSignals = pendingImport.taskSignals; fresh.contextPresets = pendingImport.contextPresets; fresh.contextUsage = pendingImport.contextUsage; fresh.deletionLog = pendingImport.deletionLog; fresh.dailyMinutes = pendingImport.dailyMinutes || {}; db = normalizeDb(fresh);
  } else {
    const groupIdMap = new Map(); const existingGroupsByTitle = new Map(activeGroups().map(g => [g.title, g])); const byGroupId = new Map(db.groups.map(g => [g.id, g]));
    for (const incoming of pendingImport.groups) {
      const sameTitle = existingGroupsByTitle.get(incoming.title);
      if (sameTitle) groupIdMap.set(incoming.id, sameTitle.id);
      else { byGroupId.set(incoming.id, incoming); groupIdMap.set(incoming.id, incoming.id); existingGroupsByTitle.set(incoming.title, incoming); }
    }
    db.groups = [...byGroupId.values()];
    const byId = new Map(db.tasks.map(t => [t.id, t]));
    for (const incomingRaw of pendingImport.tasks) {
      const incoming = { ...incomingRaw, groupId: groupIdMap.get(incomingRaw.groupId) || incomingRaw.groupId || null };
      if (!byId.has(incoming.id)) byId.set(incoming.id, incoming); else byId.set(incoming.id, incoming);
    }
    db.tasks = [...byId.values()];
    const recordIds = new Set(db.records.map(x => x.id));
    for (const r of pendingImport.records) { const item = { ...r, id: r.id || uid("record"), groupId: groupIdMap.get(r.groupId) || r.groupId || null }; if (!recordIds.has(item.id)) { db.records.push(item); recordIds.add(item.id); } }
    const signalIds = new Set(db.taskSignals.map(x => x.id));
    for (const s of pendingImport.taskSignals) { const item = normalizeTaskSignal(s); if (item && !signalIds.has(item.id)) { db.taskSignals.push(item); signalIds.add(item.id); } }
    const presetIds = new Set(db.contextPresets.map(x => x.id));
    for (const p of pendingImport.contextPresets) { const item = normalizeContextPreset(p); if (!presetIds.has(item.id)) { db.contextPresets.push(item); presetIds.add(item.id); } }
    const usageIds = new Set(db.contextUsage.map(x => x.id));
    for (const u of pendingImport.contextUsage) { const item = normalizeContextUsage(u); if (item && !usageIds.has(item.id)) { db.contextUsage.push(item); usageIds.add(item.id); } }
    const logIds = new Set(db.deletionLog.map(x => x.id));
    for (const x of pendingImport.deletionLog) { const item = { ...x, id: x.id || uid("delete") }; if (!logIds.has(item.id)) { db.deletionLog.push(item); logIds.add(item.id); } }
    db.records.sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))); db.taskSignals.sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))); db.contextUsage.sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))); db.deletionLog.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    for (const [k, v] of Object.entries(pendingImport.dailyMinutes || {})) db.dailyMinutes[k] = Math.max(Number(db.dailyMinutes[k] || 0), Number(v || 0));
    db = normalizeDb(db);
  }
  db.lastTaskId = null; selectedGroupId = "all"; save(); closeImport(); resetTrail(null); ensureCurrentCandidate(); renderAll(); showScreen("library"); toast(mode === "replace" ? "已覆盖导入" : "已合并导入");
}
function clearDb() { confirmBox("清空数据库", "会清空全部任务、任务组、完成记录、任务看法/行为记录、场景预设/使用记录和删除记录。操作后仍可撤销。", () => { checkpoint("清空数据库"); if (db.activeTimer) stopTimer(false); db = emptyDb(); selectedGroupId = "all"; save(); resetTrail(null); renderAll(); showScreen("home"); toast("数据库已清空"); }); }

function copyText(text, message = "已复制") { navigator.clipboard?.writeText(text).then(() => toast(message)).catch(() => window.prompt("复制这段内容：", text)); }
function copyPrompt() {
  const prompt = `你是“今天干点啥”任务内容设计师。我要把你生成的结果直接导入我的 App。\n\n请根据我接下来提供的主题，生成一个 today-what-db-v4 JSON。不要解释；如果不能直接生成文件，就只输出一个 JSON 代码块。\n\n核心原则：App 管“可执行任务”，不是完整知识库。每个任务只放让我马上开始所需的最小信息。\n\n顶层格式：\n{\n  "format": "today-what-db-v4",\n  "version": 4,\n  "data": { "groups": [], "tasks": [], "records": [], "taskSignals": [] }\n}\n\ngroups 每项：{ "title": "组名", "type": "finite | open", "description": "一句话说明" }\n\ntasks 每项：\n{\n  "title": "一句能直接行动的任务名",\n  "group": "所属组名，没有就空字符串",\n  "mode": "once | repeat",\n  "content": "马上执行所需的最小说明/步骤/定义/例子",\n  "energy": "没电 | 有一点电 | 挺精神",\n  "scope": "小任务 | 大任务 | 工作",\n  "duration": "例如 10–20 分钟",\n  "minutes": 15,\n  "screen": [], "place": [], "people": [],\n  "kind": "简短类型",\n  "note": "真正有用的提醒，没有就空字符串",\n  "image": "可选封面图 URL，没有就空字符串",\n  "resources": [\n    {"type":"image","value":"https://可靠图片直链","title":"参考图"},\n    {"type":"link","value":"https://资料链接","title":"资料"}\n  ],\n  "tags": ["2–4 个短标签"],\n  "weight": 1\n}\n\n规则：\n1. 学知识点/动作/具体步骤通常 once；跑步、散步、练习等 repeat。\n2. finite 组的 once 任务自动计算完成数/总数/剩余数。\n3. content 只放完成当前任务必须的信息。\n4. 如果用户需要参考图，可以给 resources 多张稳定、可访问的网络图片 URL；不确定就不要伪造 URL。\n5. 不要写 id、createdAt、updatedAt、deletedAt、completedAt，App 自动补。\n6. 一个任务只做一件事。\n7. 用户说生成 5 个，就生成 5 个可单独完成的任务。\n8. 只生成主题需要的内容，不扩张范围。\n\n现在先问我：要生成什么主题、希望几个任务、这是有限计划还是开放主题？`;
  copyText(prompt, "任务组提示词已复制，可粘贴到 GPT");
}
function copyNextPrompt(id, recordId = null) {
  const record = recordId ? db.records.find(r => r.id === recordId) : db.records.find(r => r.taskId === id);
  const t = findTask(id);
  const snapshot = record?.snapshot || {};
  if (!t && !record) return toast("找不到任务或执行记录");
  const taskTitle = t?.title || snapshot.title || record?.title || "已删除任务";
  const taskId = t?.id || record?.taskId || id || "";
  const groupTitle = t ? (findGroup(t.groupId)?.title || snapshot.groupTitle || "无") : (snapshot.groupTitle || "无");
  const sourceContext = t ? [t.content, t.note].filter(Boolean).join("\n") : "原任务已删除，可根据这次历史快照与感受继续生成";
  const reflection = record?.reflection || "";
  const prompt = `你是“今天干点啥”的下一步任务生成器。

当前任务：
- 任务：${taskTitle}
- 任务 ID：${taskId || "无"}
- 所属组：${groupTitle}
- 当前内容：${sourceContext || "无"}
- 这次执行记录 ID：${record?.id || "无"}
- 这次感受/发现：${reflection || "未填写"}

请生成少量真正值得继续做的下一步任务。直接返回可导入的 today-what-db-v4 JSON，不要解释。

每个新任务设置：
"sourceTaskId": "${taskId}"${record?.id ? `,
"sourceRecordId": "${record.id}"` : ""}

如果下一步仍属于原主题，group 写 "${groupTitle === "无" ? "" : groupTitle}"；如果形成新的明确计划，再新建 finite 组。content 只放马上执行所需的最小信息；动作/绘画类可以在 resources 中附可靠图片 URL。`;
  copyText(prompt, reflection ? "已复制带本次感受的下一步提示词" : "下一步提示词已复制");
}
function confirmBox(title, text, action) { confirmAction = action; document.getElementById("confirmTitle").textContent = title; document.getElementById("confirmText").textContent = text; document.getElementById("confirmModal").classList.add("show"); }
function closeConfirm() { confirmAction = null; document.getElementById("confirmModal").classList.remove("show"); }
function toast(message, actionLabel, action) { const box = document.getElementById("toast"), text = document.getElementById("toastText"), button = document.getElementById("toastAction"); clearTimeout(toastTimer); text.textContent = message; if (actionLabel && action) { button.hidden = false; button.textContent = actionLabel; button.onclick = () => { box.classList.remove("show"); action(); }; } else button.hidden = true; box.classList.add("show"); toastTimer = setTimeout(() => box.classList.remove("show"), 2600); }
function showScreen(name) {
  currentScreen = name;
  document.querySelectorAll(".screen").forEach(x => x.classList.toggle("active", x.dataset.screen === name));
  document.querySelectorAll("[data-nav]").forEach(x => x.classList.toggle("active", x.dataset.nav === name));
  if (name === "home") { ensureCurrentCandidate(); renderHome(); }
  if (name === "library") renderLibrary();
  if (name === "me") { renderSignalHistory(); renderHistory(); renderDeletionLog(); renderUndo(); renderStorageStatus(); renderContextDataSummary(); renderAiAnalysis(); }
  renderCounts();
  const screen = document.querySelector(`.screen[data-screen="${name}"]`); if (screen) screen.scrollTop = 0;
}
function renderAll() { renderHome(); renderLibrary(); renderHistory(); renderSignalHistory(); renderDeletionLog(); renderUndo(); renderStorageStatus(); renderContextDataSummary(); renderAiStatus(); renderAiAnalysis(); renderCounts(); }

// 全局交互
document.addEventListener("click", e => {
  const nav = e.target.closest("[data-nav]"); if (nav) { nav.dataset.nav === "editor" ? openEditor() : showScreen(nav.dataset.nav); return; }
  const go = e.target.closest("[data-go]"); if (go) { go.dataset.go === "editor" ? openEditor() : showScreen(go.dataset.go); return; }
  const imp = e.target.closest("[data-import]"); if (imp) { pickImportFile(); return; }
  const recNext = e.target.closest("[data-copy-record-next]"); if (recNext) { const r = db.records.find(x => x.id === recNext.dataset.copyRecordNext); if (r) aiGenerateNextTasks(r.taskId, r.id); return; }
  const opinion = e.target.closest("[data-opinion]"); if (opinion) { openTaskOpinion(opinion.dataset.opinion); return; }
  const clearGroup = e.target.closest("[data-clear-group-filter]"); if (clearGroup) { selectedGroupId = "all"; selectedIds.clear(); renderLibrary(); return; }
  const ck = e.target.closest("[data-context-key]"); if (ck) { if (!contextDraft) contextDraft = clone(currentContextSpec()); const key = ck.dataset.contextKey, value = ck.dataset.contextValue; if (key === "energy") contextDraft.energy = value; else contextDraft.filters[key] = value; renderContextModal(); return; }
  const cp = e.target.closest("[data-context-preset]"); if (cp) { const preset = db.contextPresets.find(x => x.id === cp.dataset.contextPreset); if (preset) applyContextSpec(preset, { source:"preset", presetId:preset.id }); return; }
  const ca = e.target.closest("[data-context-auto]"); if (ca) { const auto = contextAggregate().find(x => x.key === ca.dataset.contextAuto); if (auto) applyContextSpec(auto, { source:"manual" }); return; }
  const cdel = e.target.closest("[data-delete-context-preset]"); if (cdel) { e.stopPropagation(); deleteContextPreset(cdel.dataset.deleteContextPreset); return; }
  const lf = e.target.closest("#libraryFilterRows [data-filter-key]"); if (lf) { libraryFilters[lf.dataset.filterKey] = lf.dataset.filterValue; selectedIds.clear(); renderLibrary(); return; }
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
  const next = e.target.closest("[data-copy-next]"); if (next) { aiGenerateNextTasks(next.dataset.copyNext); return; }
  const log = e.target.closest("[data-delete-log]"); if (log) { deleteLog(log.dataset.deleteLog); return; }
  const summary = e.target.closest(".task-item summary"); if (summary && manageMode && !e.target.closest(".select-wrap")) e.preventDefault();
});
document.addEventListener("input", e => { if (e.target?.id === "contextTagInput") { if (!contextDraft) contextDraft = clone(currentContextSpec()); contextDraft.filters.tags = list(e.target.value); document.getElementById("contextMatchCount").textContent = `${homePoolFor(contextDraft).length} 个任务`; } });
document.addEventListener("change", e => { const box = e.target.closest("[data-select-id]"); if (box) { box.checked ? selectedIds.add(box.dataset.selectId) : selectedIds.delete(box.dataset.selectId); updateBulk(); } });

document.getElementById("homeContextButton").onclick = openContextModal;
document.getElementById("closeContextBtn").onclick = closeContextModal;
document.getElementById("savePresetBtn").onclick = saveContextPreset;
document.getElementById("resetContextBtn").onclick = resetContextDraft;
document.getElementById("applyContextBtn").onclick = () => applyContextSpec(contextDraft || currentContextSpec(), { source:"manual" });
document.getElementById("aiParseContextBtn").onclick = aiParseContext;
document.getElementById("libraryFilterToggle").onclick = () => document.getElementById("libraryFilterPanel").classList.toggle("open");
document.getElementById("resetLibraryFilters").onclick = () => { libraryFilters = { energy: "全部", screen: "全部", place: "全部", people: "全部", duration: "全部", kind: "全部" }; selectedIds.clear(); renderLibrary(); };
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
document.getElementById("editorAiBtn").onclick = () => editorTaskId ? aiGenerateNextTasks(editorTaskId) : copyPrompt();
document.getElementById("editorResetTimeBtn").onclick = () => { if (editorTaskId) resetTaskToday(editorTaskId); };
document.getElementById("cancelEditBtn").onclick = () => showScreen(editorTaskId ? "library" : "home");
document.getElementById("deleteEditBtn").onclick = () => { if (editorTaskId) { const id = editorTaskId; editorTaskId = null; deleteTasks([id]); showScreen("library"); } };
document.getElementById("clearHistoryBtn").onclick = clearHistory;
document.getElementById("clearTaskSignalsBtn").onclick = clearTaskSignals;
document.getElementById("clearDeletionLogBtn").onclick = clearDeletionLog;
document.getElementById("openImportBtn").onclick = pickImportFile;
document.getElementById("exportDbBtn").onclick = exportDb;
document.getElementById("openAiSettingsBtn").onclick = openAiConfig;
document.getElementById("closeAiConfigBtn").onclick = closeAiConfig;
document.getElementById("cancelAiConfigBtn").onclick = closeAiConfig;
document.getElementById("saveAiConfigBtn").onclick = saveAiConfigFromForm;
document.getElementById("mainProvider").onchange = () => applyProviderPreset("main");
document.getElementById("fastProvider").onchange = () => applyProviderPreset("fast");
document.getElementById("mainTestBtn").onclick = () => testAiSlot("main");
document.getElementById("fastTestBtn").onclick = () => testAiSlot("fast");
document.getElementById("openContextBtn").onclick = openContextModal;
document.getElementById("exportContextBtn").onclick = exportContextAnalytics;
document.getElementById("clearContextUsageBtn").onclick = clearContextUsage;
document.getElementById("runAiAnalysisBtn").onclick = runAiAnalysis;
document.getElementById("exportAnalysisInputBtn").onclick = exportAnalysisInput;
document.getElementById("copyAnalysisBtn").onclick = copyAiAnalysis;
document.getElementById("clearAiAnalysisBtn").onclick = clearAiAnalysis;
document.getElementById("undoBtn").onclick = undo;
document.getElementById("clearDbBtn").onclick = clearDb;
document.getElementById("cancelImportBtn").onclick = closeImport;
document.getElementById("mergeImportBtn").onclick = () => commitImport("merge");
document.getElementById("replaceImportBtn").onclick = () => commitImport("replace");
document.getElementById("importFile").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { document.getElementById("importText").value = await f.text(); previewImport(); } catch { toast("文件读取失败"); } };
document.getElementById("pickAnotherImportBtn").onclick = pickImportFile;
document.getElementById("cancelCompleteBtn").onclick = closeCompletion;
document.getElementById("confirmCompleteBtn").onclick = () => finalizeCompletion(false);
document.getElementById("completeAndNextBtn").onclick = () => finalizeCompletion(true);
document.getElementById("cancelOpinionBtn").onclick = closeTaskOpinion;
document.getElementById("saveOpinionBtn").onclick = saveTaskOpinion;
document.getElementById("confirmCancelBtn").onclick = closeConfirm;
document.getElementById("confirmOkBtn").onclick = () => { const fn = confirmAction; closeConfirm(); if (fn) fn(); };
document.querySelectorAll("[data-library-tab]").forEach(b => b.onclick = () => { libraryTab = b.dataset.libraryTab; document.querySelectorAll("[data-library-tab]").forEach(x => x.classList.toggle("active", x === b)); selectedIds.clear(); renderLibrary(); });

let swipeX = null, swipeY = null;
document.getElementById("taskStage").addEventListener("pointerdown", e => { if (e.target.closest("button")) return; swipeX = e.clientX; swipeY = e.clientY; });
document.getElementById("taskStage").addEventListener("pointerup", e => { if (swipeX === null) return; const dx = e.clientX - swipeX, dy = e.clientY - swipeY; swipeX = swipeY = null; if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) dx < 0 ? userNextSlip("swipe-left") : userPrevSlip("swipe-right"); });
document.addEventListener("keydown", e => { if (currentScreen !== "home" || document.querySelector(".modal-backdrop.show")) return; const target = e.target; if (["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName) || target?.isContentEditable) return; if (e.key === "ArrowRight") { e.preventDefault(); userNextSlip("keyboard-right"); } else if (e.key === "ArrowLeft") { e.preventDefault(); userPrevSlip("keyboard-left"); } });
setInterval(updateHomeTimer, 1000);

load();
loadAiAnalysis();
if (!storageGet("life_menu_swipe_hint_seen")) { setTimeout(() => toast("左右滑动可以换一条"), 500); storageSet("life_menu_swipe_hint_seen", "1"); }
if (db.activeTimer && !findTask(db.activeTimer.taskId)) db.activeTimer = null;
if (!db.lastTaskId) db.lastTaskId = homePool()[0]?.id || null;
resetTrail(db.lastTaskId);
if (db.lastTaskId) { markSeenInContext(db.lastTaskId); save(); }
renderAll(); showScreen("home");

if (/^https?:$/.test(location.protocol) && "serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Service Worker 注册失败：", error)));
}
