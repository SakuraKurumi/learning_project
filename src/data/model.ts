/** What the app keeps: meals, the profile with its goals, and the coach's conversation. */

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export interface Nutrients {
  kcal: number;
  /** Grams. */
  protein: number;
  carbs: number;
  fat: number;
}

export interface FoodItem extends Nutrients {
  name: string;
  /** As the model or the user wrote it: "2 eggs", "150 g". */
  quantity: string;
}

export type EntrySource = "text" | "photo" | "voice" | "manual";
export type Confidence = "low" | "medium" | "high";

export interface Entry {
  id: string;
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  /** Epoch ms, for ordering within the day. */
  time: number;
  mealType: MealType;
  title: string;
  items: FoodItem[];
  source: EntrySource;
  /** What the user typed or said. */
  input?: string;
  confidence?: Confidence;
  notes?: string;
  /** 这餐的照片：仓库链接（新数据）或老数据的本地图（还没迁移）。显示两种都认。 */
  photo?: Blob | string;
  /** 附加照片（第 2 张起）：一桌菜拍不下时用；主图走 photo，AI 只识别主图。 */
  photos?: (Blob | string)[];
  /** Epoch ms of the last edit, so the latest one wins when syncing. */
  updated?: number;
}

export const SEXES = ["female", "male"] as const;
export type Sex = (typeof SEXES)[number];

/** 离线模式（不登录）的运动打卡：结构与云端 sport_checkins 一致，只存本机。 */
export interface LocalSport {
  id: string;
  /** 离线模式固定 "local"。 */
  uid: string;
  sport: string;
  note: string;
  /** 归属日期 YYYY-MM-DD。 */
  dateKey: string;
  /** 打卡时刻（毫秒）。 */
  time: number;
  thumb: string | null;
  photo: string | null;
  photos: string[];
  createdAt: string;
}

export const ACTIVITIES = {
  sedentary: { label: "久坐", hint: "办公室工作，几乎不运动", factor: 1.2 },
  light: { label: "轻度活动", hint: "每周运动 1–3 天", factor: 1.375 },
  moderate: { label: "中度活动", hint: "每周运动 3–5 天", factor: 1.55 },
  active: { label: "高强度活动", hint: "每周高强度运动 6–7 天", factor: 1.725 },
  "very-active": { label: "极高强度", hint: "体力劳动或每天训练两次", factor: 1.9 },
} as const;
export type Activity = keyof typeof ACTIVITIES;

export const OBJECTIVES = {
  lose: "减脂",
  maintain: "维持体重",
  gain: "增肌/增重",
} as const;
export type Objective = keyof typeof OBJECTIVES;

/** 每周节奏档位，减脂与增肌对应不同的每周变化量（见 energy.ts 的 PACE_KG_WEEK）。 */
export const PACES = {
  slow: "温和",
  standard: "标准",
  fast: "较快",
} as const;
export type Pace = keyof typeof PACES;

/** 一条体重打卡：日期 + 当时的体重 kg。 */
export interface WeightEntry {
  date: string;
  kg: number;
}

export interface Profile {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activity: Activity;
  objective: Objective;
  /** 目标体重 kg，0 = 未设置。减脂/增肌时用于算进度和预计达成时间。 */
  targetWeightKg: number;
  /** 每周节奏：温和 / 标准 / 较快。 */
  pace: Pace;
  /** 体重打卡历史（按日期升序），最新一条即当前体重。 */
  weightLog?: WeightEntry[];
  /** Free text for the AI: training, diet, constraints. */
  notes: string;
}

export interface Goals extends Nutrients {
  /** Why these numbers, when the AI proposed them. */
  rationale?: string;
}

/** How an answer ended when it did not end on its own: stopped, cut at the length limit… */
export type AnswerEnd = "stopped" | "length" | "truncated" | "refusal" | "content-filter";

/** A web page the coach read to answer. */
export interface Source {
  url: string;
  title?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  time: number;
  end?: AnswerEnd;
  /** The pages a web search brought, when the coach searched. */
  sources?: Source[];
}

export const DEFAULT_PROFILE: Profile = {
  sex: "female",
  age: 30,
  heightCm: 168,
  weightKg: 65,
  activity: "light",
  objective: "maintain",
  targetWeightKg: 0,
  pace: "standard",
  weightLog: [],
  notes: "",
};

export const DEFAULT_GOALS: Goals = { kcal: 2000, protein: 110, carbs: 230, fat: 70 };

export function newId(): string {
  return crypto.randomUUID();
}
