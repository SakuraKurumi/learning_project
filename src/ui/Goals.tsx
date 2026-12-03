/** Your profile, and daily goals proposed by the AI or set by hand. */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { suggestGoals } from "../ai/goals";
import { dayKey, weekStart } from "../data/dates";
import { NOT_STORED } from "../data/db";
import { baselineGoals, maintenanceKcal } from "../data/energy";
import {
  ACTIVITIES,
  type Activity,
  type Goals as GoalsT,
  OBJECTIVES,
  type Objective,
  type Profile,
  SEXES,
  type Sex,
} from "../data/model";
import { kcalFromMacros, weekSummary } from "../data/stats";
import { Button, Icon, type IconName, Notice, PageTitle } from "./kit";
import { useApp } from "./state";

/* 统一控件样式（深浅色都对齐规范：44px 高、12px 圆角、聚焦绿边）。 */
const FIELD_CLS =
  "h-11 w-full rounded-xl border border-stone-200 bg-white px-3 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-300 focus:border-green-500 dark:border-white/10 dark:bg-[#17171a] dark:text-stone-100 dark:hover:border-white/20 dark:focus:border-green-500";
const LABEL_CLS = "text-[13px] text-gray-400";
const CARD_CLS =
  "rounded-[14px] border border-stone-200/80 bg-white p-4 transition-colors duration-150 hover:border-stone-300 dark:border-white/10 dark:bg-[#1e1e22] dark:hover:border-white/20";

function GroupCard({
  icon,
  title,
  children,
}: {
  icon: IconName;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={`${CARD_CLS} grid gap-3`}>
      <h2 className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
        <Icon name={icon} className="size-4" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function NumberField({
  label,
  value,
  unit,
  onChange,
  min = 0,
  max,
}: {
  label: string;
  value: number;
  unit: string;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="grid gap-1.5">
      <span className={LABEL_CLS}>{label}</span>
      <div className="relative">
        <input
          className={`no-spin num ${FIELD_CLS} pr-10`}
          type="number"
          inputMode="decimal"
          min={min}
          {...(max !== undefined ? { max } : {})}
          value={value}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-stone-400">
          {unit}
        </span>
      </div>
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className={LABEL_CLS}>{label}</span>
      <div className="relative">
        <select
          className={`${FIELD_CLS} appearance-none pr-9`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Icon
          name="down"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400"
        />
      </div>
    </label>
  );
}

/** 单选 chip：选中 = 绿描边 + 半透明绿底 + 对勾；未选中 = 深灰底灰字。 */
function Chip({
  selected,
  title,
  onClick,
  children,
}: {
  selected: boolean;
  title?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={title}
      onClick={onClick}
      className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors duration-150 ${
        selected
          ? "border-green-500 bg-green-500/15 text-green-600 dark:text-green-400"
          : "border-transparent bg-stone-100 text-stone-500 hover:text-stone-800 dark:bg-[#26262b] dark:text-stone-400 dark:hover:text-stone-200"
      }`}
    >
      {selected ? <Icon name="check" className="size-3.5" /> : null}
      {children}
    </button>
  );
}

/** 目标卡片式单选：选中 = 绿描边 + 左侧对勾圆标。 */
function ObjectiveCard({
  selected,
  label,
  onClick,
}: {
  selected: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`relative w-full rounded-xl border p-3 pr-3 pl-10 text-left text-sm font-medium transition-colors duration-150 ${
        selected
          ? "border-green-500 bg-green-500/10 text-stone-900 ring-1 ring-green-500 dark:text-stone-100"
          : "border-stone-200 bg-stone-50 text-stone-500 hover:border-stone-300 dark:border-white/10 dark:bg-[#26262b] dark:text-stone-400 dark:hover:border-white/25"
      }`}
    >
      <span
        className={`absolute top-1/2 left-3 grid size-5 -translate-y-1/2 place-items-center rounded-full ${
          selected
            ? "bg-green-500 text-stone-950"
            : "border border-stone-300 dark:border-white/20"
        }`}
      >
        {selected ? <Icon name="check" className="size-3.5" /> : null}
      </span>
      {label}
    </button>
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
  const [notesFocus, setNotesFocus] = useState(false);

  useEffect(() => setProfile(saved), [saved]);
  useEffect(() => setGoals(savedGoals), [savedGoals]);

  const baseline = useMemo(() => baselineGoals(profile), [profile]);
  const macroKcal = Math.round(kcalFromMacros(goals));
  const dirty =
    JSON.stringify(profile) !== JSON.stringify(saved) ||
    JSON.stringify(goals) !== JSON.stringify(savedGoals);
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setProfile({ ...profile, [k]: v });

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

  const notesFloated = notesFocus || profile.notes.length > 0;

  return (
    <>
      <PageTitle title="目标设置" subtitle="填写基本情况，AI 会推荐每日热量和营养目标。" />

      <div className="grid gap-4">
        <GroupCard icon="user" title="个人资料">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label="性别"
              value={profile.sex}
              options={SEXES.map((s) => ({ value: s, label: s === "female" ? "女" : "男" }))}
              onChange={(v) => set("sex", v as Sex)}
            />
            <NumberField
              label="年龄"
              unit="岁"
              value={profile.age}
              min={14}
              max={110}
              onChange={(n) => set("age", n)}
            />
            <NumberField
              label="身高"
              unit="cm"
              value={profile.heightCm}
              min={100}
              max={250}
              onChange={(n) => set("heightCm", n)}
            />
            <NumberField
              label="体重"
              unit="kg"
              value={profile.weightKg}
              min={30}
              max={350}
              onChange={(n) => set("weightKg", n)}
            />
          </div>
        </GroupCard>

        <GroupCard icon="activity" title="日常活动量">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(ACTIVITIES) as Activity[]).map((a) => (
              <Chip
                key={a}
                selected={profile.activity === a}
                title={ACTIVITIES[a].hint}
                onClick={() => set("activity", a)}
              >
                {ACTIVITIES[a].label}
              </Chip>
            ))}
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {ACTIVITIES[profile.activity].hint}
          </p>
        </GroupCard>

        <GroupCard icon="target" title="当前目标">
          <div className="grid gap-2">
            {(Object.keys(OBJECTIVES) as Objective[]).map((o) => (
              <ObjectiveCard
                key={o}
                selected={profile.objective === o}
                label={OBJECTIVES[o]}
                onClick={() => set("objective", o)}
              />
            ))}
          </div>
        </GroupCard>

        <GroupCard icon="chat" title="补充说明">
          <div className="grid gap-1.5">
            <div className="relative">
              <textarea
                id="ai-notes"
                className="peer h-24 w-full resize-none rounded-xl border border-stone-200 bg-white px-3 pt-7 pb-2 text-sm text-stone-900 outline-none transition-colors duration-150 hover:border-stone-300 focus:border-green-500 dark:border-white/10 dark:bg-[#17171a] dark:text-stone-100 dark:hover:border-white/20 dark:focus:border-green-500"
                placeholder=" "
                maxLength={200}
                value={profile.notes}
                onChange={(e) => set("notes", e.target.value)}
                onFocus={() => setNotesFocus(true)}
                onBlur={() => setNotesFocus(false)}
              />
              <label
                htmlFor="ai-notes"
                className={`pointer-events-none absolute left-3 text-stone-400 transition-all ${
                  notesFloated ? "top-2 text-xs" : "top-3.5 text-sm"
                }`}
              >
                补充给 AI 的说明（选填）
              </label>
              <span className="pointer-events-none absolute right-3 bottom-2 text-[11px] text-stone-500">
                {profile.notes.length}/200
              </span>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              例如：每周力量训练 4 次、不吃香菜和内脏、想在夏天前慢慢减掉 5 公斤…
            </p>
          </div>
        </GroupCard>

        {/* 结果卡：维持热量 + 基础推荐 */}
        <section className={CARD_CLS}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="num text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
              {Math.round(maintenanceKcal(profile))}
            </span>
            <span className="text-sm text-stone-400">
              千卡 · 每日维持热量（Mifflin–St Jeor 公式）
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            对应当前目标的基础推荐：<span className="num">{baseline.kcal}</span> 千卡
          </p>
        </section>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            variant="success"
            icon="spark"
            busy={busy === "ai"}
            disabled={!settings}
            onClick={() => void askAi()}
          >
            让 AI 推荐目标
          </Button>
          <Button variant="success-outline" onClick={() => setGoals(baseline)}>
            使用基础公式值
          </Button>
        </div>
        {!settings ? (
          <Notice tone="warn">请先在“设置”中连接 AI 模型，才能获取 AI 目标推荐。</Notice>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}

        <GroupCard icon="target" title="每日目标">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField
              label="热量"
              unit="千卡"
              value={goals.kcal}
              onChange={(n) => setGoals({ ...goals, kcal: n })}
            />
            <NumberField
              label="蛋白质"
              unit="g"
              value={goals.protein}
              onChange={(n) => setGoals({ ...goals, protein: n })}
            />
            <NumberField
              label="碳水化合物"
              unit="g"
              value={goals.carbs}
              onChange={(n) => setGoals({ ...goals, carbs: n })}
            />
            <NumberField
              label="脂肪"
              unit="g"
              value={goals.fat}
              onChange={(n) => setGoals({ ...goals, fat: n })}
            />
          </div>
          {Math.abs(macroKcal - goals.kcal) > goals.kcal * 0.08 ? (
            <Notice tone="warn">
              三大营养素折算总热量约为 <span className="num">{macroKcal}</span>{" "}
              千卡，与目标热量 {goals.kcal} 千卡有偏差。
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
        </GroupCard>
      </div>
    </>
  );
}
