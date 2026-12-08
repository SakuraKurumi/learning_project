/** Your profile, and daily goals proposed by the AI or set by hand. */
import { useEffect, useMemo, useState } from "react";
import { suggestGoals } from "../ai/goals";
import { dayKey, weekStart } from "../data/dates";
import { NOT_STORED } from "../data/db";
import { baselineGoals, maintenanceKcal, objectiveKcalDelta, PACE_KG_WEEK } from "../data/energy";
import {
  ACTIVITIES,
  type Activity,
  type Goals as GoalsT,
  OBJECTIVES,
  type Objective,
  PACES,
  type Pace,
  type Profile,
  SEXES,
  type Sex,
  type WeightEntry,
} from "../data/model";
import { kcalFromMacros, weekSummary } from "../data/stats";
import { Button, Icon, Notice, PageTitle } from "./kit";
import { CalendarButton } from "./DateNav";
import { useApp } from "./state";

/** 数字输入框：默认空白（灰色示例占位），聚焦自动全选，失焦校验钳制范围——杜绝前导 0。 */
const LABEL_CLS = "text-[13px] text-gray-400";
function NumberField({
  label,
  value,
  unit,
  onChange,
  min = 0,
  max,
  placeholder,
}: {
  label: string;
  value: number;
  unit: string;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  // null = 未在编辑，显示外部值；编辑中的草稿用字符串存，杜绝前导 0
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value > 0 ? String(value) : "");

  return (
    <label className="grid gap-1.5">
      <span className={LABEL_CLS}>{label}</span>
      <div className="relative">
        <input
          className={`no-spin num h-11 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-300 focus:border-green-500 dark:border-white/10 dark:bg-[#17171a] dark:text-stone-100 dark:hover:border-white/20 dark:focus:border-green-500 ${shown === "" ? "text-stone-400 dark:text-stone-500" : ""} pr-10`}
          type="text"
          inputMode="decimal"
          value={shown}
          placeholder={placeholder ?? "0"}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d.]/g, "");
            setRaw(v);
            const n = Number(v);
            // 输入值在合法范围内才同步给上层（避免打字过程中误提交越界值）
            if (v !== "" && !Number.isNaN(n) && n >= min && (max === undefined || n <= max)) {
              onChange(n);
            }
          }}
          onBlur={() => {
            if (raw === null) return;
            const n = Number(raw);
            if (raw !== "" && !Number.isNaN(n) && n >= min && (max === undefined || n <= max)) {
              onChange(n);
              setRaw(String(n));
            } else {
              // 空或越界：放弃草稿，回显上一个有效值
              setRaw(null);
            }
          }}
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-stone-400">
          {unit}
        </span>
      </div>
    </label>
  );
}

export function Goals() {
  const { profile: saved, goals: savedGoals, entries, settings, saveProfile } = useApp();
  const [profile, setProfile] = useState<Profile>(saved);
  const [goals, setGoals] = useState<GoalsT>(savedGoals);
  const [busy, setBusy] = useState<"ai" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** 「使用基础公式值」点下后的反馈，避免数值没变化时看起来像没反应。 */
  const [applied, setApplied] = useState<string | null>(null);
  const [weightSaved, setWeightSaved] = useState<number | null>(null);

  useEffect(() => setProfile(saved), [saved]);
  useEffect(() => setGoals(savedGoals), [savedGoals]);

  const baseline = useMemo(() => baselineGoals(profile), [profile]);
  // BMI = 体重 kg ÷ 身高 m²，按中国成人标准 WS/T 428 分级
  const bmi = profile.heightCm > 0 ? profile.weightKg / (profile.heightCm / 100) ** 2 : 0;
  const bmiCat =
    bmi < 18.5
      ? { label: "偏瘦", cls: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-400" }
      : bmi < 24
        ? {
            label: "正常",
            cls: "bg-green-50 text-green-700 dark:bg-green-950/60 dark:text-green-400",
          }
        : bmi < 28
          ? {
              label: "超重",
              cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400",
            }
          : {
              label: "肥胖",
              cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400",
            };
  const macroKcal = Math.round(kcalFromMacros(goals));
  const dirty =
    JSON.stringify(profile) !== JSON.stringify(saved) ||
    JSON.stringify(goals) !== JSON.stringify(savedGoals);
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setProfile({ ...profile, [k]: v });
  // 减脂/增肌的具体目标：节奏 → 热量差 → 进度与预计达成时间
  const paceRate = PACE_KG_WEEK[profile.objective][profile.pace];
  const paceDelta = objectiveKcalDelta(profile);
  const unclampedKcal = Math.round(maintenanceKcal(profile) + paceDelta);
  const clampedByFloor =
    profile.objective !== "maintain" && Math.abs(baseline.kcal - unclampedKcal) > 5;
  const hasTarget = profile.objective !== "maintain" && profile.targetWeightKg > 0;
  const targetDiff = hasTarget ? profile.weightKg - profile.targetWeightKg : 0;
  const weeksToTarget =
    hasTarget && Math.abs(targetDiff) > 0.05 ? Math.abs(targetDiff) / Math.abs(paceRate) : 0;
  const etaText =
    weeksToTarget > 0
      ? (() => {
          const d = new Date(Date.now() + weeksToTarget * 7 * 86400000);
          return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
        })()
      : null;
  const targetBmi =
    hasTarget && profile.heightCm > 0 ? profile.targetWeightKg / (profile.heightCm / 100) ** 2 : 0;
  const fmtRate = (r: number) => (r > 0 ? "+" : "") + r;

  async function askAi() {
    if (!settings) return;
    setBusy("ai");
    setError(null);
    try {
      const week = weekSummary(entries, weekStart(dayKey()), savedGoals);
      setGoals(await suggestGoals({ settings }, profile, baseline, week));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setSaveError(null);
    try {
      await saveProfile(profile, goals);
      setSavedAt(Date.now());
    } catch {
      setSaveError(NOT_STORED);
    } finally {
      setBusy(null);
    }
  }

  /** 基础公式值：不经过 AI，按 Mifflin–St Jeor + 活动系数直接算出推荐，填进「每日目标」。 */
  function useBaseline() {
    setGoals(baseline);
    setApplied(
      `已按基础公式填入 ${baseline.kcal} 千卡、蛋白 ${baseline.protein}g、碳水 ${baseline.carbs}g、脂肪 ${baseline.fat}g，确认后点「保存」生效。`,
    );
    document.getElementById("goal-numbers")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <>
      <PageTitle
        title="目标设置"
        subtitle="填写你的基本情况，AI 会为你推荐每日热量和营养目标，你也可以随时手动微调。"
      />

      <section className="card grid gap-4">
        <h2 className="font-semibold">个人资料</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="grid gap-1.5">
            <span className={LABEL_CLS}>性别</span>
            <div className="relative">
              <select
                className="h-11 w-full appearance-none rounded-xl border border-stone-200 bg-white px-3 pr-9 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-300 focus:border-green-500 dark:border-white/10 dark:bg-[#17171a] dark:text-stone-100 dark:hover:border-white/20 dark:focus:border-green-500"
                value={profile.sex}
                onChange={(e) => set("sex", e.target.value as Sex)}
              >
                {SEXES.map((s) => (
                  <option key={s} value={s}>
                    {s === "female" ? "女" : "男"}
                  </option>
                ))}
              </select>
              <Icon
                name="down"
                className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400"
              />
            </div>
          </label>
          <NumberField
            label="年龄"
            placeholder="30"
            unit="岁"
            value={profile.age}
            min={14}
            max={110}
            onChange={(n) => set("age", n)}
          />
          <NumberField
            label="身高"
            placeholder="170"
            unit="cm"
            value={profile.heightCm}
            min={100}
            max={250}
            onChange={(n) => set("heightCm", n)}
          />
          <NumberField
            label="体重"
            placeholder="65"
            unit="kg"
            value={profile.weightKg}
            min={30}
            max={350}
            onChange={(n) => set("weightKg", n)}
          />
        </div>
        <div className="border-t border-stone-100 pt-3.5 dark:border-stone-800">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="text-xs text-stone-400">BMI</span>
            <span className="num text-2xl leading-none font-bold tracking-tight text-rose-500">
              {bmi.toFixed(1)}
            </span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${bmiCat.cls}`}>
              {bmiCat.label}
            </span>
          </div>
          <p className="mt-2 text-[11px] text-stone-400">中国成人标准：18.5~23.9 为正常</p>
          {hasTarget ? (
            <p className="mt-1.5 text-[11px] text-stone-400">
              目标{" "}
              <span className="num font-medium text-stone-600 dark:text-stone-300">
                {profile.targetWeightKg}
              </span>{" "}
              kg
              {Math.abs(targetDiff) >= 0.1
                ? ` · 距目标还差 ${Math.abs(targetDiff).toFixed(1)} kg`
                : " · 已达到目标体重"}
              {etaText ? ` · 预计 ${etaText} 达成` : ""}
            </p>
          ) : null}
        </div>
        <div>
          <span className="label">日常活动量</span>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(ACTIVITIES) as Activity[]).map((a) => (
              <button
                key={a}
                type="button"
                className="chip"
                aria-pressed={profile.activity === a}
                title={ACTIVITIES[a].hint}
                onClick={() => set("activity", a)}
              >
                {ACTIVITIES[a].label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-stone-500">{ACTIVITIES[profile.activity].hint}</p>
        </div>
        <div>
          <span className="label">当前目标</span>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(OBJECTIVES) as Objective[]).map((o) => (
              <button
                key={o}
                type="button"
                className="chip"
                aria-pressed={profile.objective === o}
                onClick={() => set("objective", o)}
              >
                {OBJECTIVES[o]}
              </button>
            ))}
          </div>
          {profile.objective !== "maintain" ? (
            <div className="mt-3 grid gap-3 rounded-xl border border-stone-100 bg-stone-50/60 p-3 dark:border-white/10 dark:bg-white/5">
              <NumberField
                label="目标体重"
                placeholder="55"
                unit="kg"
                value={profile.targetWeightKg}
                min={30}
                max={350}
                onChange={(n) => set("targetWeightKg", n)}
              />
              <div>
                <span className={LABEL_CLS}>每周节奏</span>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {(Object.keys(PACES) as Pace[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="chip"
                      aria-pressed={profile.pace === k}
                      title={`${fmtRate(PACE_KG_WEEK[profile.objective][k])} kg/周`}
                      onClick={() => set("pace", k)}
                    >
                      {PACES[k]}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                {hasTarget
                  ? weeksToTarget > 0
                    ? `按 ${fmtRate(paceRate)} kg/周，从 ${profile.weightKg}kg 到 ${profile.targetWeightKg}kg 约需 ${Math.ceil(weeksToTarget)} 周，预计 ${etaText} 达成。`
                    : "目标体重和当前一致，可以直接保存。"
                  : `按 ${fmtRate(paceRate)} kg/周计算热量差；填写目标体重后可看到进度和预计达成时间。`}
              </p>
              {clampedByFloor ? (
                <Notice tone="warn">
                  这个节奏算出 {unclampedKcal} 千卡，低于安全底线，已按 {baseline.kcal} 千卡兜底。
                </Notice>
              ) : null}
              {targetBmi > 0 && targetBmi < 18.5 ? (
                <Notice tone="warn">
                  目标体重对应 BMI {targetBmi.toFixed(1)}，低于 18.5
                  的健康下限，建议咨询医生或调整目标。
                </Notice>
              ) : null}
            </div>
          ) : null}
        </div>
        <label>
          <span className="label">补充给 AI 的说明</span>
          <textarea
            className="input min-h-20"
            placeholder="例如：“每周力量训练 4 次”、“不吃香菜和内脏”、“想在夏天前慢慢减掉 5 公斤”…"
            value={profile.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </label>
        <p className="text-sm text-stone-600 dark:text-stone-300">
          每日维持热量估算：{" "}
          <strong className="num">{Math.round(maintenanceKcal(profile))} 千卡</strong>
          （Mifflin–St Jeor 公式）。对应当前目标的基础推荐：{" "}
          <span className="num">{baseline.kcal} 千卡</span>。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            icon="spark"
            busy={busy === "ai"}
            disabled={!settings}
            onClick={() => void askAi()}
          >
            让 AI 推荐目标
          </Button>
          <Button variant="secondary" onClick={useBaseline}>
            使用基础公式值
          </Button>
        </div>
        {!settings ? (
          <Notice tone="warn">请先在“设置”中连接 AI 模型，才能获取 AI 目标推荐。</Notice>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </section>

      <WeightCheckIn
        weightLog={profile.weightLog ?? []}
        currentKg={profile.weightKg}
        targetKg={profile.targetWeightKg}
        onRecord={(date, kg) => {
          const log = [
            ...(profile.weightLog ?? []).filter((w) => w.date !== date),
            { date, kg },
          ].sort((a, b) => a.date.localeCompare(b.date));
          // 当前体重 = 按日期最新的一条（补记旧日期不会拉低/抬高当前体重）
          const latestKg = log[log.length - 1]?.kg ?? profile.weightKg;
          const updated = { ...profile, weightKg: latestKg, weightLog: log };
          setProfile(updated);
          void saveProfile(updated, goals).then(() => {
            setWeightSaved(Date.now());
          });
        }}
        savedAt={weightSaved}
      />

      <section id="goal-numbers" className="card mt-4 grid gap-4">
        <h2 className="font-semibold">每日目标</h2>
        {applied ? <Notice>{applied}</Notice> : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <NumberField
            label="热量"
            placeholder="2000"
            unit="千卡"
            value={goals.kcal}
            onChange={(n) => setGoals({ ...goals, kcal: n })}
          />
          <NumberField
            label="蛋白质"
            placeholder="110"
            unit="g"
            value={goals.protein}
            onChange={(n) => setGoals({ ...goals, protein: n })}
          />
          <NumberField
            label="碳水化合物"
            placeholder="250"
            unit="g"
            value={goals.carbs}
            onChange={(n) => setGoals({ ...goals, carbs: n })}
          />
          <NumberField
            label="脂肪"
            placeholder="70"
            unit="g"
            value={goals.fat}
            onChange={(n) => setGoals({ ...goals, fat: n })}
          />
        </div>
        {Math.abs(macroKcal - goals.kcal) > goals.kcal * 0.08 ? (
          <Notice tone="warn">
            三大营养素折算总热量约为 <span className="num">{macroKcal}</span> 千卡，与目标热量{" "}
            {goals.kcal} 千卡有偏差。
          </Notice>
        ) : null}
        {goals.rationale ? <Notice>{goals.rationale}</Notice> : null}
        <div className="flex items-center gap-3">
          <Button busy={busy === "save"} disabled={!dirty} onClick={() => void save()}>
            保存
          </Button>
          {savedAt && !dirty ? (
            <span className="text-sm text-brand-700 dark:text-brand-400">已保存。</span>
          ) : null}
        </div>
        {saveError ? <Notice tone="error">{saveError}</Notice> : null}
      </section>
    </>
  );
}

/** 体重打卡：默认记今天，日历可选过去日期补记（自动同步当前体重）+ 趋势线 + 目标虚线。 */
function WeightCheckIn({
  weightLog,
  currentKg,
  targetKg,
  onRecord,
  savedAt,
}: {
  weightLog: WeightEntry[];
  currentKg: number;
  targetKg: number;
  onRecord: (date: string, kg: number) => void;
  savedAt: number | null;
}) {
  const [date, setDate] = useState(dayKey());
  const [pending, setPending] = useState(0);
  const today = dayKey();
  const dateEntry = weightLog.find((w) => w.date === date);
  const ascending = [...weightLog].sort((a, b) => a.date.localeCompare(b.date));
  const latest = ascending[ascending.length - 1];
  const diff = targetKg > 0 && latest ? Math.abs(currentKg - targetKg).toFixed(1) : null;

  return (
    <section className="card mt-4 grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">体重打卡</h2>
        {savedAt && !pending ? (
          <span className="text-sm text-brand-700 dark:text-brand-400">已记录。</span>
        ) : null}
      </div>
      <div className="grid grid-cols-[auto_1fr] items-end gap-3">
        <div className="grid gap-1.5">
          <span className="text-[13px] text-gray-400">日期</span>
          <CalendarButton
            date={date}
            max={today}
            className="h-11 px-4 text-sm"
            onPick={(v) => {
              setDate(v);
              setPending(0);
            }}
          />
        </div>
        <NumberField
          label="体重（kg）"
          placeholder={currentKg > 0 ? String(currentKg) : "65"}
          unit="kg"
          value={dateEntry?.kg ?? 0}
          min={30}
          max={300}
          onChange={setPending}
        />
      </div>
      <Button
        className="w-full"
        disabled={!pending}
        onClick={() => {
          onRecord(date, pending);
          setPending(0);
        }}
      >
        {date === today
          ? "记录今日体重"
          : `补记 ${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日 体重`}
      </Button>
      <WeightChart log={ascending} target={targetKg} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {latest ? (
          <>
            <span>
              最新 <b className="num">{latest.kg}</b> kg（{latest.date}）
            </span>
            {diff ? (
              <span className="text-stone-500 dark:text-stone-400">
                · 距目标 <b className="num">{diff}</b> kg
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-xs text-stone-400">
            还没有体重记录，输入今天的体重开始打卡（同时更新你的当前体重）。
          </span>
        )}
      </div>
    </section>
  );
}

/** 体重趋势折线（纯 SVG）：最多画最近 30 个打卡点，设了目标体重时画红色虚线。 */
/** 体重趋势折线（SVG XY 坐标轴）：Y 轴刻度网格 + X 轴首末日期，最多画最近 30 个打卡点。 */

/** 体重趋势折线（SVG XY 坐标轴）：点可点击查看数值气泡，默认显示最新一点。 */
function WeightChart({ log, target }: { log: WeightEntry[]; target: number }) {
  const pts = log.slice(-30);
  const [active, setActive] = useState<number | null>(null);
  if (pts.length < 2) return null;
  // 默认气泡落在最新一点上
  const cur = active === null || active >= pts.length ? pts.length - 1 : active;
  const W = 360;
  const H = 185;
  const L = 40;
  const R = 12;
  const T = 26;
  const B = 32;
  const values = [...pts.map((p) => p.kg), ...(target > 0 ? [target] : [])];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.5, max - min);
  const plotW = W - L - R;
  const plotH = H - T - B;
  const x = (i: number) => L + (i * plotW) / (pts.length - 1);
  const y = (kg: number) => T + (1 - (kg - min) / span) * plotH;
  const line = pts.map((p, i) => `${x(i)},${y(p.kg)}`).join(" ");
  const ticks = [max, (min + max) / 2, min].map((v) => v.toFixed(1));
  const tickKg = [max, (min + max) / 2, min];
  const fmtDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const bubbleX = Math.min(Math.max(x(cur), L + 46), W - R - 46);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="体重趋势图">
      {/* 横向网格线 + Y 轴刻度（顶/中/底） */}
      {tickKg.map((kg, i) => (
        <g key={i}>
          <line
            x1={L}
            x2={W - R}
            y1={y(kg)}
            y2={y(kg)}
            className="stroke-stone-300/60 dark:stroke-stone-600/40"
            strokeWidth="1"
          />
          <text x={L - 7} y={y(kg) + 4.5} textAnchor="end" className="fill-stone-400 text-[12px]">
            {ticks[i]}
          </text>
        </g>
      ))}
      {/* XY 坐标轴 */}
      <line
        x1={L}
        x2={L}
        y1={T - 10}
        y2={H - B}
        className="stroke-stone-400 dark:stroke-stone-500"
        strokeWidth="1.5"
      />
      <line
        x1={L - 6}
        x2={W - R}
        y1={H - B}
        y2={H - B}
        className="stroke-stone-400 dark:stroke-stone-500"
        strokeWidth="1.5"
      />
      {/* 目标虚线 */}
      {target > 0 ? (
        <line
          x1={L}
          x2={W - R}
          y1={y(target)}
          y2={y(target)}
          strokeDasharray="6 4"
          className="stroke-rose-400"
          strokeWidth="1.5"
        />
      ) : null}
      {/* 主折线 + 数据点（透明大热区便于点选） */}
      <polyline
        points={line}
        fill="none"
        className="stroke-brand-600 dark:stroke-brand-400"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {pts.map((p, i) => (
        <g key={p.date}>
          <circle
            cx={x(i)}
            cy={y(p.kg)}
            r="14"
            className={`${i === cur ? "fill-brand-600/25" : "fill-transparent"} cursor-pointer`}
            onClick={() => setActive(i)}
          />
          <circle
            cx={x(i)}
            cy={y(p.kg)}
            r={i === cur ? 5 : 3.5}
            className={`${i === cur ? "fill-white stroke-brand-600 dark:stroke-brand-400" : "fill-brand-600 dark:fill-brand-400"}`}
            strokeWidth={i === cur ? 2 : 0}
            pointerEvents="none"
          />
        </g>
      ))}
      {/* 数值气泡：默认最新一点，点其他点切换 */}
      <g pointerEvents="none">
        <rect
          x={bubbleX - 47}
          y={y(pts[cur]!.kg) - 30}
          width={94}
          height={22}
          rx={7}
          className="fill-stone-800 stroke-stone-600/60 dark:fill-stone-700 dark:stroke-white/20"
          strokeWidth="1"
        />
        <text
          x={bubbleX}
          y={y(pts[cur]!.kg) - 15}
          textAnchor="middle"
          className="fill-white text-[12px] font-medium"
        >
          {pts[cur]!.kg.toFixed(1)} kg · {fmtDate(pts[cur]!.date)}
        </text>
      </g>
      {/* X 轴日期：首/末 */}
      <text x={L} y={H - B + 18} className="fill-stone-400 text-[12px]">
        {fmtDate(pts[0]?.date ?? "")}
      </text>
      <text x={W - R} y={H - B + 18} textAnchor="end" className="fill-stone-400 text-[12px]">
        {fmtDate(pts[pts.length - 1]?.date ?? "")}
      </text>
      {/* 目标值标签（贴虚线上方） */}
      {target > 0 ? (
        <text
          x={W - R}
          y={y(target) - 6}
          textAnchor="end"
          className="fill-rose-400 text-[12px] font-medium"
        >
          目标 {target} kg
        </text>
      ) : null}
    </svg>
  );
}
