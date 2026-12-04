/**
 * The baseline the AI's goals are anchored on: resting energy by
 * Mifflin–St Jeor, times the activity factor, moved by the weekly pace
 * chosen for the objective (1 kg ≈ 7700 kcal), with protein by body
 * weight, fat by share of calories and carbs for the rest.
 */
import { ACTIVITIES, type Goals, type Objective, type Pace, type Profile } from "./model";

/** 每周体重变化 kg（减脂为负），1 kg ≈ 7700 千卡 → 每天差额 = rate × 1100。 */
export const PACE_KG_WEEK: Record<Objective, Record<Pace, number>> = {
  lose: { slow: -0.25, standard: -0.5, fast: -1 },
  maintain: { slow: 0, standard: 0, fast: 0 },
  gain: { slow: 0.125, standard: 0.25, fast: 0.5 },
};
const KCAL_PER_KG_PER_DAY = 7700 / 7;
const PROTEIN_PER_KG: Record<Objective, number> = { lose: 2, maintain: 1.6, gain: 1.8 };
const FAT_SHARE = 0.28;
/** Below this a goal needs medical follow-up, so the baseline never goes lower. */
const KCAL_FLOOR: Record<Profile["sex"], number> = { female: 1200, male: 1500 };

export function restingKcal(p: Pick<Profile, "sex" | "age" | "heightCm" | "weightKg">): number {
  const base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age;
  return base + (p.sex === "male" ? 5 : -161);
}

export function maintenanceKcal(p: Profile): number {
  return restingKcal(p) * ACTIVITIES[p.activity].factor;
}

/** 按所选节奏折算的每日热量差：减脂为负、增肌为正、维持为 0。 */
export function objectiveKcalDelta(p: Pick<Profile, "objective" | "pace">): number {
  return Math.round(PACE_KG_WEEK[p.objective][p.pace] * KCAL_PER_KG_PER_DAY);
}

export function baselineGoals(p: Profile): Goals {
  const kcal = Math.max(KCAL_FLOOR[p.sex], maintenanceKcal(p) + objectiveKcalDelta(p));
  const protein = p.weightKg * PROTEIN_PER_KG[p.objective];
  const fat = (kcal * FAT_SHARE) / 9;
  const carbs = Math.max(0, (kcal - protein * 4 - fat * 9) / 4);
  return {
    kcal: Math.round(kcal / 10) * 10,
    protein: Math.round(protein),
    carbs: Math.round(carbs),
    fat: Math.round(fat),
  };
}
