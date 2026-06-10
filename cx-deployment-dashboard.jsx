import { useState, useMemo, useEffect, useRef } from "react";
import {
  Search, ChevronRight, Target, Star,
  ArrowUp, ArrowDown, Minus, RotateCcw, Info, Activity
} from "lucide-react";

/* ============================================================================
   DATA LAYER  — replace everything in this block with your Databricks feed.
   Shape per company:
     { id, name, industry, employees, phaseRanges, baseline:{metric:val},
       series:{ metric:[12 weekly values] } }
   Config (focus KPIs + targets) is per-company and lives in component state,
   persisted to window.storage when available so it survives reloads.
============================================================================ */

const FONT_UI = '"Inter","Segoe UI",system-ui,-apple-system,Roboto,sans-serif';
const FONT_MONO = '"SF Mono",ui-monospace,"JetBrains Mono",Menlo,Consolas,monospace';

const C = {
  bg: "#F5F6F8", panel: "#FFFFFF", ink: "#10151C", sub: "#5A6472", faint: "#8C95A2",
  line: "#E5E9EE", lineSoft: "#EEF1F4",
  teal: "#0E6E68", tealSoft: "#E5F1F0", tealInk: "#0A4E49", tealLine: "#BFE0DD",
  good: "#1E8A4B", goodSoft: "#E7F4EC",
  watch: "#B5760D", watchSoft: "#FAF0DE",
  off: "#C13B30", offSoft: "#FBE9E7",
  neutral: "#98A1AC", neutralSoft: "#F0F2F4",
};

// metric catalog. dir 'up' = higher is better, 'down' = lower is better.
const METRICS = [
  { key: "containment", label: "Containment", full: "Containment rate", unit: "%", dir: "up",
    base: [20, 34], mature: [42, 74], help: "Conversations resolved by the AI agent with no human escalation." },
  { key: "fcr", label: "FCR", full: "First contact resolution", unit: "%", dir: "up",
    base: [58, 72], mature: [70, 86], help: "Issues resolved on the first interaction." },
  { key: "csat", label: "CSAT", full: "Customer satisfaction", unit: "%", dir: "up",
    base: [78, 86], mature: [82, 93], help: "Percent of surveyed contacts rating the experience positively." },
  { key: "aht", label: "AHT", full: "Average handle time", unit: "s", dir: "down",
    base: [360, 520], mature: [235, 360], help: "Average time an agent spends handling a contact." },
  { key: "asa", label: "ASA", full: "Average speed of answer", unit: "s", dir: "down",
    base: [40, 95], mature: [18, 55], help: "Average wait before a contact is answered." },
  { key: "abandon", label: "Abandon", full: "Abandonment rate", unit: "%", dir: "down",
    base: [8, 17], mature: [3, 9], help: "Percent of contacts that drop before connecting." },
  { key: "transfer", label: "Transfer", full: "Transfer / escalation rate", unit: "%", dir: "down",
    base: [18, 31], mature: [9, 20], help: "Percent of contacts escalated or transferred." },
  { key: "cpc", label: "Cost/Contact", full: "Cost per contact", unit: "$", dir: "down",
    base: [5.5, 8.6], mature: [3.4, 6.0], help: "Fully-loaded cost to handle one contact." },
  { key: "nps", label: "NPS", full: "Net promoter score", unit: "", dir: "up",
    base: [18, 40], mature: [30, 58], help: "Likelihood-to-recommend score." },
  { key: "automation", label: "Automation", full: "Automation rate", unit: "%", dir: "up",
    base: [10, 25], mature: [35, 68], help: "Share of total volume handled by automation end-to-end." },
  { key: "sentiment", label: "Sentiment", full: "Average sentiment", unit: "", dir: "up",
    base: [52, 64], mature: [62, 80], help: "Mean conversation sentiment, 0–100." },
  { key: "qa", label: "QA / Compliance", full: "QA & compliance score", unit: "%", dir: "up",
    base: [86, 92], mature: [90, 97], help: "Quality / regulatory compliance audit score." },
  { key: "confidence", label: "AI Confidence", full: "Avg. AI confidence", unit: "%", dir: "up",
    base: [66, 79], mature: [82, 94], help: "Average model confidence on matched intents — higher means surer classification." },
  { key: "fallback", label: "Fallback", full: "Fallback intent rate", unit: "%", dir: "down",
    base: [18, 32], mature: [6, 16], help: "Share of turns routed to the no-match / fallback intent." },
];
const MK = Object.fromEntries(METRICS.map((m) => [m.key, m]));
const CORE = ["containment", "confidence", "fallback", "fcr", "csat", "aht", "transfer", "cpc"]; // shown as columns

const INDUSTRIES = ["Financial services", "Healthcare", "Education", "Retail", "Mixed"];

// default focus KPIs by industry (editable per client)
const DEFAULT_FOCUS = {
  "Financial services": ["containment", "fcr", "qa", "aht", "transfer", "csat", "confidence", "fallback"],
  Healthcare: ["fcr", "csat", "asa", "abandon", "transfer", "sentiment", "confidence", "fallback"],
  Education: ["containment", "csat", "aht", "abandon", "automation", "confidence", "fallback"],
  Retail: ["containment", "aht", "cpc", "csat", "automation", "confidence", "fallback"],
  Mixed: ["containment", "fcr", "csat", "aht", "cpc", "confidence", "fallback"],
};

const WEEKS = 12;
const PHASES = [
  { key: "testing", label: "Testing", weeks: [0, 1, 2, 3] },
  { key: "launch", label: "Launch", weeks: [4, 5] },
  { key: "postlaunch", label: "Post-launch", weeks: [6, 7, 8, 9, 10, 11] },
];
// progress of the rollout, week by week (0 = baseline, 1 = matured)
const PROGRESS = [0.05, 0.12, 0.2, 0.3, 0.42, 0.5, 0.62, 0.72, 0.82, 0.9, 0.96, 1.0];

function tierOf(emp) {
  if (emp < 250) return "SMB";
  if (emp < 2500) return "Mid-Market";
  return "Enterprise";
}

// ---- deterministic pseudo-random so the demo data never reshuffles ----
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const lerp = (a, b, t) => a + (b - a) * t;

// obviously-fake clients spanning industries / sizes / how-well-it's-going
const PROFILES = [
  { id: "vault",   name: "Vault & Verge Bank",       industry: "Financial services", employees: 4200, quality: 0.97 },
  { id: "north",   name: "Northwind Federal CU",     industry: "Financial services", employees: 620,  quality: 0.90 },
  { id: "sandbox", name: "Sandbox Savings & Loan",   industry: "Financial services", employees: 180,  quality: 0.82, lag: 0.35 },
  { id: "helios",  name: "Helios Health Partners",   industry: "Healthcare",         employees: 9100, quality: 0.93 },
  { id: "caduceus",name: "Caduceus Care Network",    industry: "Healthcare",         employees: 540,  quality: 0.86 },
  { id: "bright",  name: "Brightpath University",    industry: "Education",          employees: 3300, quality: 0.93 },
  { id: "lumen",   name: "Lumen Learning Co.",       industry: "Education",          employees: 140,  quality: 0.83 },
  { id: "pixel",   name: "Pixel & Parcel Retail",    industry: "Retail",             employees: 6800, quality: 0.96 },
  { id: "tumble",  name: "Tumbleweed Outfitters",    industry: "Retail",             employees: 210,  quality: 0.84 },
  { id: "omni",    name: "Omni Helix Solutions",     industry: "Mixed",              employees: 2600, quality: 0.90 },
];

// metrics that get worse during launch turbulence then recover
const LAUNCH_WOBBLE = { csat: -3.5, aht: 26, abandon: 2.4, transfer: 2.0 };

function buildCompany(p) {
  const r = rng(p.id.split("").reduce((s, c) => s + c.charCodeAt(0), 7) * 2654435761 >>> 0);
  const baseline = {}, mature = {}, series = {};
  for (const m of METRICS) {
    const b = lerp(m.base[0], m.base[1], r());
    const goodPull = 0.4 + 0.6 * p.quality; // better deployments land closer to the good end
    let mat = m.dir === "up"
      ? lerp(m.mature[0], m.mature[1], goodPull) + (r() - 0.5) * (m.mature[1] - m.mature[0]) * 0.18
      : m.mature[1] - (m.mature[1] - m.mature[0]) * goodPull + (r() - 0.5) * (m.mature[1] - m.mature[0]) * 0.18;
    // a lagging deployment barely moves off baseline -> sits below benchmark on several KPIs
    if (p.lag != null) mat = b + (mat - b) * p.lag + (r() - 0.5) * (m.mature[1] - m.mature[0]) * 0.12;
    baseline[m.key] = b;
    mature[m.key] = mat;
    const arr = [];
    for (let w = 0; w < WEEKS; w++) {
      let v = lerp(b, mat, PROGRESS[w]);
      if ((w === 4 || w === 5) && LAUNCH_WOBBLE[m.key]) v += LAUNCH_WOBBLE[m.key] * (w === 4 ? 1 : 0.55);
      v += (r() - 0.5) * (m.base[1] - m.base[0]) * 0.05;
      arr.push(Math.max(0, v));
    }
    series[m.key] = arr;
  }
  return { ...p, tier: tierOf(p.employees), baseline, series };
}
const COMPANIES = PROFILES.map(buildCompany);

// ---- industry × size benchmark quartile breakpoints (ascending p25<p50<p75) ----
const TIER_FACTOR = { SMB: 0.96, "Mid-Market": 1.0, Enterprise: 1.04 };
const BENCH = {};
for (const ind of INDUSTRIES) {
  BENCH[ind] = {};
  for (const tier of ["SMB", "Mid-Market", "Enterprise"]) {
    BENCH[ind][tier] = {};
    const br = rng((ind.length * 131 + tier.length * 17 + 99) >>> 0);
    for (const m of METRICS) {
      const mid = (((m.base[0] + m.base[1]) / 2) + ((m.mature[0] + m.mature[1]) / 2)) / 2;
      let med = mid * (m.dir === "up" ? TIER_FACTOR[tier] : 2 - TIER_FACTOR[tier]);
      med *= 0.97 + br() * 0.06;
      const spread = med * 0.16;
      BENCH[ind][tier][m.key] = { p25: med - spread, p50: med, p75: med + spread };
    }
  }
}

/* ===================== math helpers ===================== */
function windowWeeks(tf) {
  if (tf === "all") return [...Array(WEEKS).keys()];
  if (tf === "last4") return [8, 9, 10, 11];
  const ph = PHASES.find((p) => p.key === tf);
  return ph ? ph.weeks : [...Array(WEEKS).keys()];
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function currentValue(co, key, weeks) { return mean(weeks.map((w) => co.series[key][w])); }

function attainment(cur, target, dir) {
  if (target == null || isNaN(target) || target === 0) return null;
  return dir === "up" ? cur / target : target / cur;
}
function statusOf(cur, target, dir) {
  const a = attainment(cur, target, dir);
  if (a == null) return "none";
  if (a >= 1) return "good";
  if (a >= 0.9) return "watch";
  return "off";
}
function liftPct(base, cur, dir) {
  if (!base) return 0;
  return dir === "up" ? ((cur - base) / base) * 100 : ((base - cur) / base) * 100;
}
function quartile(val, bm, dir) {
  if (dir === "up") {
    if (val >= bm.p75) return 1;
    if (val >= bm.p50) return 2;
    if (val >= bm.p25) return 3;
    return 4;
  } else {
    if (val <= bm.p25) return 1;
    if (val <= bm.p50) return 2;
    if (val <= bm.p75) return 3;
    return 4;
  }
}
const aboveBenchmark = (val, bm, dir) => (dir === "up" ? val >= bm.p50 : val <= bm.p50);

function fmt(val, unit) {
  if (val == null || isNaN(val)) return "—";
  if (unit === "$") return "$" + val.toFixed(2);
  if (unit === "s") {
    if (val >= 60) return Math.floor(val / 60) + "m " + Math.round(val % 60) + "s";
    return Math.round(val) + "s";
  }
  if (unit === "%") return val.toFixed(1) + "%";
  return Math.round(val).toString();
}

const STATUS_COLOR = {
  good: { fg: C.good, bg: C.goodSoft }, watch: { fg: C.watch, bg: C.watchSoft },
  off: { fg: C.off, bg: C.offSoft }, none: { fg: C.neutral, bg: "transparent" },
};
const QCOLOR = { 1: C.good, 2: "#5AA45F", 3: C.watch, 4: C.off };

/* ===================== tiny SVG sparkline ===================== */
function Sparkline({ values, color }) {
  if (!values || values.length < 2) return null;
  const w = 110, h = 26, pad = 2;
  const mn = Math.min(...values), mx = Math.max(...values), rng = mx - mn || 1;
  const pts = values.map((v, i) => [
    pad + (i / (values.length - 1)) * (w - 2 * pad),
    pad + (1 - (v - mn) / rng) * (h - 2 * pad),
  ]);
  const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} style={{ display: "block" }}>
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.2" fill={color} />
    </svg>
  );
}

/* ===================== persistence (graceful) ===================== */
const STORE_KEY = "ccaas-deploy-configs-v1";
async function loadConfigs() {
  try {
    if (typeof window === "undefined" || !window.storage) return null;
    const r = await window.storage.get(STORE_KEY);
    return r && r.value ? JSON.parse(r.value) : null;
  } catch { return null; }
}
async function saveConfigs(cfg) {
  try {
    if (typeof window === "undefined" || !window.storage) return;
    await window.storage.set(STORE_KEY, JSON.stringify(cfg));
  } catch { /* in-memory only */ }
}

function defaultConfigs() {
  const out = {};
  for (const co of COMPANIES) {
    const focus = DEFAULT_FOCUS[co.industry] || ["containment", "fcr", "csat", "aht"];
    const targets = {};
    const bm = BENCH[co.industry][co.tier];
    for (const m of METRICS) {
      // default target = meet/beat the industry + size median (editable per client)
      const t = bm[m.key].p50;
      targets[m.key] = m.unit === "$" ? +t.toFixed(2) : Math.round(t);
    }
    out[co.id] = { focus, targets };
  }
  return out;
}

/* ===================== small UI atoms ===================== */
function Pill({ children, fg, bg, title }) {
  return (
    <span title={title} style={{
      display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 7px",
      borderRadius: 5, fontSize: 11, fontWeight: 600, color: fg, background: bg,
      fontFamily: FONT_UI, whiteSpace: "nowrap",
    }}>{children}</span>
  );
}
function Seg({ options, value, onChange }) {
  return (
    <div style={{ display: "inline-flex", background: C.neutralSoft, borderRadius: 8, padding: 2, border: `1px solid ${C.line}` }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} onClick={() => onChange(o.value)} style={{
            border: "none", cursor: "pointer", padding: "5px 11px", borderRadius: 6, fontSize: 12.5,
            fontWeight: active ? 700 : 500, fontFamily: FONT_UI,
            color: active ? C.panel : C.sub, background: active ? C.teal : "transparent",
            transition: "all .12s",
          }}>{o.label}</button>
        );
      })}
    </div>
  );
}

/* ===================== detail / config panel ===================== */
function DetailPanel({ co, cfg, weeks, onToggleFocus, onTarget, onReset }) {
  const bmCohort = BENCH[co.industry][co.tier];
  return (
    <div style={{ background: C.bg, borderTop: `2px solid ${C.teal}`, padding: "16px 18px 20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontFamily: FONT_UI, fontWeight: 700, fontSize: 14, color: C.ink }}>
            {co.name} — KPI configuration & detail
          </div>
          <div style={{ fontFamily: FONT_UI, fontSize: 12, color: C.sub, marginTop: 2 }}>
            Star the KPIs this client is steering toward, and set their target. Only starred KPIs drive the status colors and the benchmark standing.
          </div>
        </div>
        <button onClick={() => onReset(co.id)} style={{
          display: "inline-flex", alignItems: "center", gap: 5, border: `1px solid ${C.line}`,
          background: C.panel, color: C.sub, borderRadius: 7, padding: "5px 9px", fontSize: 12,
          fontFamily: FONT_UI, cursor: "pointer",
        }}><RotateCcw size={13} /> Reset to {co.industry} defaults</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(248px,1fr))", gap: 10 }}>
        {METRICS.map((m) => {
          const cur = currentValue(co, m.key, weeks);
          const base = co.baseline[m.key];
          const focused = cfg.focus.includes(m.key);
          const target = cfg.targets[m.key];
          const st = focused ? statusOf(cur, target, m.dir) : "none";
          const q = quartile(cur, bmCohort[m.key], m.dir);
          const lift = liftPct(base, cur, m.dir);
          const sc = STATUS_COLOR[st];
          return (
            <div key={m.key} style={{
              background: C.panel, border: `1px solid ${focused ? C.tealLine : C.line}`,
              borderRadius: 10, padding: "10px 11px 11px",
              boxShadow: focused ? "0 1px 0 rgba(14,110,104,.06)" : "none",
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontFamily: FONT_UI, fontSize: 12.5, fontWeight: 600, color: C.ink }}>{m.full}</span>
                  <span style={{ fontFamily: FONT_UI, fontSize: 11, color: C.faint, marginTop: 1 }}>
                    {m.dir === "up" ? "Higher is better" : "Lower is better"}
                  </span>
                </div>
                <button onClick={() => onToggleFocus(co.id, m.key)} title={focused ? "Remove from focus" : "Add to focus"} style={{
                  border: "none", background: "transparent", cursor: "pointer", padding: 2,
                }}>
                  <Star size={17} fill={focused ? C.teal : "none"} color={focused ? C.teal : C.faint} />
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
                <span style={{ fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 22, fontWeight: 600, color: sc.fg === C.neutral ? C.ink : sc.fg }}>
                  {fmt(cur, m.unit)}
                </span>
                <LiftTag lift={lift} />
              </div>
              <div style={{ fontFamily: FONT_UI, fontSize: 11, color: C.sub, marginTop: 1 }}>
                baseline {fmt(base, m.unit)} → now
              </div>

              <div style={{ margin: "9px 0 8px" }}>
                <Sparkline values={weeks.map((w) => co.series[m.key][w])} color={focused ? C.teal : C.neutral} />
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontFamily: FONT_UI, fontSize: 11.5, color: C.sub }}>
                  <Target size={13} color={C.teal} /> Target
                  <input
                    type="number"
                    value={target ?? ""}
                    onChange={(e) => onTarget(co.id, m.key, e.target.value === "" ? null : +e.target.value)}
                    style={{
                      width: 64, border: `1px solid ${C.line}`, borderRadius: 6, padding: "3px 6px",
                      fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 12.5, color: C.ink, textAlign: "right",
                    }}
                  />
                  <span style={{ color: C.faint }}>{m.unit}</span>
                </label>
                <Pill fg={QCOLOR[q]} bg={C.neutralSoft} title={`Quartile within ${co.industry} · ${co.tier}`}>Q{q}</Pill>
              </div>

              {focused && (
                <div style={{ marginTop: 8, height: 4, borderRadius: 3, background: C.neutralSoft, overflow: "hidden" }}>
                  <div style={{
                    width: `${Math.min(100, Math.max(6, (attainment(cur, target, m.dir) || 0) * 100))}%`,
                    height: "100%", background: sc.fg,
                  }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LiftTag({ lift }) {
  const improving = lift >= 0;
  const flat = Math.abs(lift) < 0.5;
  const color = flat ? C.neutral : improving ? C.good : C.off;
  const Icon = flat ? Minus : improving ? ArrowUp : ArrowDown;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 2, color, fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 12, fontWeight: 600 }}>
      <Icon size={12} />{Math.abs(lift).toFixed(1)}%
    </span>
  );
}

/* ===================== KPI cell in main table ===================== */
function KpiCell({ co, mkey, weeks, focused, target }) {
  const m = MK[mkey];
  const cur = currentValue(co, mkey, weeks);
  const st = focused ? statusOf(cur, target, m.dir) : "none";
  const sc = STATUS_COLOR[st];
  const lift = liftPct(co.baseline[mkey], cur, m.dir);
  return (
    <td style={{
      padding: "8px 8px", textAlign: "right", borderBottom: `1px solid ${C.lineSoft}`,
      background: focused && st !== "none" ? sc.bg : "transparent",
      borderLeft: focused ? `2px solid ${sc.fg}` : "2px solid transparent",
    }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
        <span style={{
          fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 13.5,
          fontWeight: focused ? 700 : 500, color: focused ? sc.fg : C.faint,
        }}>{fmt(cur, m.unit)}</span>
        <span style={{
          fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 10.5,
          color: focused ? (lift >= 0 ? C.good : C.off) : C.faint, opacity: focused ? 1 : 0.6,
        }}>{lift >= 0 ? "▲" : "▼"}{Math.abs(lift).toFixed(0)}%</span>
      </div>
    </td>
  );
}

/* ===================== company row ===================== */
function CompanyRow({ co, cfg, weeks, expanded, onExpand }) {
  const bmCohort = BENCH[co.industry][co.tier];
  const focusKeys = cfg.focus;

  // benchmark standing across the client's focus KPIs
  let qSum = 0, above = 0, met = 0;
  for (const k of focusKeys) {
    const cur = currentValue(co, k, weeks);
    qSum += quartile(cur, bmCohort[k], MK[k].dir);
    if (aboveBenchmark(cur, bmCohort[k], MK[k].dir)) above++;
    if (statusOf(cur, cfg.targets[k], MK[k].dir) === "good") met++;
  }
  const overallQ = focusKeys.length ? Math.round(qSum / focusKeys.length) : 4;
  const metRatio = focusKeys.length ? met / focusKeys.length : 0;
  const healthColor = metRatio >= 0.75 ? C.good : metRatio >= 0.45 ? C.watch : C.off;

  return (
    <>
      <tr
        onClick={() => onExpand(expanded ? null : co.id)}
        style={{ cursor: "pointer", background: expanded ? C.tealSoft : C.panel }}
        onMouseEnter={(e) => { if (!expanded) e.currentTarget.style.background = "#FAFBFC"; }}
        onMouseLeave={(e) => { if (!expanded) e.currentTarget.style.background = C.panel; }}
      >
        {/* sticky company column */}
        <td style={{
          position: "sticky", left: 0, zIndex: 1, padding: "9px 10px",
          background: expanded ? C.tealSoft : "inherit",
          borderBottom: `1px solid ${C.lineSoft}`, borderRight: `1px solid ${C.line}`, minWidth: 168,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ChevronRight size={15} color={C.faint} style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform .15s", flexShrink: 0 }} />
            <div>
              <div style={{ fontFamily: FONT_UI, fontWeight: 600, fontSize: 13, color: C.ink }}>{co.name}</div>
              <div style={{ fontFamily: FONT_UI, fontSize: 11, color: C.faint }}>{focusKeys.length} focus KPIs</div>
            </div>
          </div>
        </td>

        <td style={cellMeta}><Pill fg={C.tealInk} bg={C.tealSoft}>{co.industry}</Pill></td>
        <td style={cellMeta}>
          <div style={{ fontFamily: FONT_UI, fontSize: 12.5, color: C.ink, fontWeight: 600 }}>{co.tier}</div>
          <div style={{ fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 11, color: C.faint }}>{co.employees.toLocaleString()} emp</div>
        </td>

        {CORE.map((k) => (
          <KpiCell key={k} co={co} mkey={k} weeks={weeks}
            focused={focusKeys.includes(k)} target={cfg.targets[k]} />
        ))}

        {/* benchmark standing */}
        <td style={{ ...cellMeta, textAlign: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <Pill fg={C.panel} bg={QCOLOR[overallQ]}>Q{overallQ}</Pill>
            <span style={{ fontFamily: FONT_UI, fontSize: 10.5, color: above >= focusKeys.length / 2 ? C.good : C.off, fontWeight: 600 }}>
              {above >= focusKeys.length / 2 ? "↑ above" : "↓ below"} · {above}/{focusKeys.length}
            </span>
          </div>
        </td>

        {/* deployment health */}
        <td style={{ ...cellMeta, textAlign: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <span style={{ fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 13.5, fontWeight: 700, color: healthColor }}>
              {met}/{focusKeys.length}
            </span>
            <div style={{ width: 46, height: 4, borderRadius: 3, background: C.neutralSoft, overflow: "hidden" }}>
              <div style={{ width: `${metRatio * 100}%`, height: "100%", background: healthColor }} />
            </div>
          </div>
        </td>
      </tr>

      {expanded && (
        <tr>
          <td colSpan={3 + CORE.length + 2} style={{ padding: 0 }}>
            <DetailPanelWrapper coId={co.id} weeks={weeks} />
          </td>
        </tr>
      )}
    </>
  );
}

const cellMeta = { padding: "9px 9px", borderBottom: `1px solid ${C.lineSoft}`, verticalAlign: "middle" };

// wrapper lets DetailPanel pull live config/handlers from context-ish props via window event bus alt:
// simpler — we hoist handlers through a module-level ref set by App.
let PANEL_BRIDGE = null;
function DetailPanelWrapper({ coId, weeks }) {
  const co = COMPANIES.find((c) => c.id === coId);
  const b = PANEL_BRIDGE;
  if (!b) return null;
  return (
    <DetailPanel
      co={co} cfg={b.configs[coId]} weeks={weeks}
      onToggleFocus={b.toggleFocus} onTarget={b.setTarget} onReset={b.resetCompany}
    />
  );
}

/* ===================== app ===================== */
export default function App() {
  const [configs, setConfigs] = useState(defaultConfigs);
  const [timeframe, setTimeframe] = useState("all");
  const [industry, setIndustry] = useState("All");
  const [tier, setTier] = useState("All");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(null);
  const loaded = useRef(false);

  useEffect(() => {
    (async () => {
      const saved = await loadConfigs();
      if (saved) setConfigs((prev) => ({ ...prev, ...saved }));
      loaded.current = true;
    })();
  }, []);
  useEffect(() => { if (loaded.current) saveConfigs(configs); }, [configs]);

  const toggleFocus = (id, key) => setConfigs((c) => {
    const f = c[id].focus;
    const next = f.includes(key) ? f.filter((k) => k !== key) : [...f, key];
    return { ...c, [id]: { ...c[id], focus: next } };
  });
  const setTarget = (id, key, val) =>
    setConfigs((c) => ({ ...c, [id]: { ...c[id], targets: { ...c[id].targets, [key]: val } } }));
  const resetCompany = (id) => {
    const d = defaultConfigs()[id];
    setConfigs((c) => ({ ...c, [id]: d }));
  };
  PANEL_BRIDGE = { configs, toggleFocus, setTarget, resetCompany };

  const weeks = useMemo(() => windowWeeks(timeframe), [timeframe]);

  const rows = useMemo(() => COMPANIES.filter((co) =>
    (industry === "All" || co.industry === industry) &&
    (tier === "All" || co.tier === tier) &&
    (query === "" || co.name.toLowerCase().includes(query.toLowerCase()))
  ), [industry, tier, query]);

  // summary
  const summary = useMemo(() => {
    let metTotal = 0, focusTotal = 0, dist = { good: 0, watch: 0, off: 0 };
    for (const co of rows) {
      const cfg = configs[co.id];
      for (const k of cfg.focus) {
        focusTotal++;
        const st = statusOf(currentValue(co, k, weeks), cfg.targets[k], MK[k].dir);
        if (st === "good") { metTotal++; dist.good++; }
        else if (st === "watch") dist.watch++;
        else dist.off++;
      }
    }
    return { metTotal, focusTotal, dist, pct: focusTotal ? Math.round((metTotal / focusTotal) * 100) : 0 };
  }, [rows, configs, weeks]);

  const tfOptions = [
    { value: "all", label: "All 12 wks" },
    { value: "last4", label: "Last 4 wks" },
    { value: "testing", label: "Testing" },
    { value: "launch", label: "Launch" },
    { value: "postlaunch", label: "Post-launch" },
  ];

  return (
    <div style={{ fontFamily: FONT_UI, background: C.bg, minHeight: "100vh", color: C.ink, padding: "18px 16px 40px" }}>
      <div style={{ maxWidth: 1600, margin: "0 auto" }}>

        {/* header */}
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: C.teal, fontWeight: 700 }}>
              <Activity size={14} /> AI deployment telemetry
            </div>
            <h1 style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 800, letterSpacing: "-.02em", color: C.ink }}>
              Client CX & Containment Console
            </h1>
            <p style={{ margin: "3px 0 0", fontSize: 13, color: C.sub, maxWidth: 620 }}>
              Track contact-center KPIs across the rollout — testing, launch, and steady state — against each client&apos;s own targets and their industry / size benchmarks.
            </p>
          </div>
          <Legend />
        </div>

        {/* filters */}
        <div style={{
          background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: "11px 13px",
          display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", marginBottom: 12,
        }}>
          <FilterGroup label="Timeframe / phase">
            <Seg options={tfOptions} value={timeframe} onChange={setTimeframe} />
          </FilterGroup>
          <FilterGroup label="Industry">
            <select value={industry} onChange={(e) => setIndustry(e.target.value)} style={selectStyle}>
              <option>All</option>
              {INDUSTRIES.map((i) => <option key={i}>{i}</option>)}
            </select>
          </FilterGroup>
          <FilterGroup label="Company size">
            <select value={tier} onChange={(e) => setTier(e.target.value)} style={selectStyle}>
              {["All", "SMB", "Mid-Market", "Enterprise"].map((t) => <option key={t}>{t}</option>)}
            </select>
          </FilterGroup>
          <FilterGroup label="Search">
            <div style={{ position: "relative" }}>
              <Search size={14} color={C.faint} style={{ position: "absolute", left: 8, top: 8 }} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="client name"
                style={{ ...selectStyle, paddingLeft: 27, width: 150 }} />
            </div>
          </FilterGroup>

          <div style={{ marginLeft: "auto", display: "flex", gap: 18, alignItems: "center" }}>
            <Stat value={rows.length} label="clients" />
            <Stat value={summary.pct + "%"} label="focus KPIs on target" color={summary.pct >= 60 ? C.good : summary.pct >= 40 ? C.watch : C.off} />
            <DistBar dist={summary.dist} total={summary.focusTotal} />
          </div>
        </div>

        {/* table */}
        <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 1180 }}>
              <thead>
                <tr style={{ background: "#FBFCFD" }}>
                  <th style={{ ...thStyle, position: "sticky", left: 0, zIndex: 2, background: "#FBFCFD", borderRight: `1px solid ${C.line}`, textAlign: "left", minWidth: 168 }}>Client</th>
                  <th style={{ ...thStyle, textAlign: "left" }}>Industry</th>
                  <th style={{ ...thStyle, textAlign: "left" }}>Size</th>
                  {CORE.map((k) => (
                    <th key={k} style={{ ...thStyle, textAlign: "right" }} title={MK[k].help}>
                      {MK[k].label}<br />
                      <span style={{ fontWeight: 400, color: C.faint, fontSize: 10 }}>{MK[k].dir === "up" ? "↑ better" : "↓ better"}</span>
                    </th>
                  ))}
                  <th style={{ ...thStyle, textAlign: "center" }} title="Quartile and above/below median vs same industry + size cohort, across this client's focus KPIs">Benchmark</th>
                  <th style={{ ...thStyle, textAlign: "center" }} title="Focus KPIs currently meeting their target">Health</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((co) => (
                  <CompanyRow key={co.id} co={co} cfg={configs[co.id]} weeks={weeks}
                    expanded={expanded === co.id} onExpand={setExpanded} />
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={3 + CORE.length + 2} style={{ padding: 28, textAlign: "center", color: C.faint, fontSize: 13 }}>
                    No clients match these filters. Clear the search or widen the industry / size filter.
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <p style={{ fontSize: 11.5, color: C.faint, marginTop: 10, display: "flex", alignItems: "center", gap: 6 }}>
          <Info size={13} /> Demo runs on synthetic data with placeholder client names. Wire the <code style={{ fontFamily: FONT_MONO }}>COMPANIES</code> array to your Databricks feed; configuration (focus KPIs + targets) persists locally per client.
        </p>
      </div>
    </div>
  );
}

/* ===================== header bits ===================== */
function FilterGroup({ label, children }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 10.5, letterSpacing: ".06em", textTransform: "uppercase", color: C.faint, fontWeight: 700 }}>{label}</span>
      {children}
    </div>
  );
}
const selectStyle = {
  border: `1px solid ${C.line}`, borderRadius: 8, padding: "6px 9px", fontSize: 12.5,
  fontFamily: FONT_UI, color: C.ink, background: C.panel, outline: "none",
};
const thStyle = {
  padding: "8px 8px", fontSize: 10.5, letterSpacing: ".02em", color: C.sub, fontWeight: 700,
  borderBottom: `1px solid ${C.line}`, textTransform: "uppercase", fontFamily: FONT_UI, lineHeight: 1.25, whiteSpace: "nowrap",
};
function Stat({ value, label, color }) {
  return (
    <div style={{ textAlign: "right" }}>
      <div style={{ fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums", fontSize: 18, fontWeight: 700, color: color || C.ink, lineHeight: 1 }}>{value}</div>
      <div style={{ fontSize: 10.5, color: C.faint, marginTop: 2 }}>{label}</div>
    </div>
  );
}
function DistBar({ dist, total }) {
  if (!total) return null;
  const seg = (n, c) => <div style={{ width: `${(n / total) * 100}%`, height: "100%", background: c }} />;
  return (
    <div style={{ width: 130 }}>
      <div style={{ display: "flex", height: 8, borderRadius: 5, overflow: "hidden", border: `1px solid ${C.line}` }}>
        {seg(dist.good, C.good)}{seg(dist.watch, C.watch)}{seg(dist.off, C.off)}
      </div>
      <div style={{ fontSize: 10, color: C.faint, marginTop: 3, fontFamily: FONT_MONO, fontVariantNumeric: "tabular-nums" }}>
        {dist.good} on · {dist.watch} watch · {dist.off} off
      </div>
    </div>
  );
}
function Legend() {
  const items = [
    [C.good, "On / above target"], [C.watch, "Within 10%"], [C.off, "Off target"], [C.neutral, "Not a focus KPI"],
  ];
  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
      {items.map(([c, t]) => (
        <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: C.sub }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, background: c }} /> {t}
        </span>
      ))}
    </div>
  );
}
