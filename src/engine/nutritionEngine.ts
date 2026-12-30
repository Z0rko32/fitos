import type {
  MealItem,
  MealLog,
  NutritionGoalMode,
  WeightLog,
} from '../types/fitness';

const GOAL_OFFSETS_KCAL: Record<NutritionGoalMode, number> = {
  recomp: -200,
  cut: -400,
  maintain: 0,
  bulk: 200,
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function parseIsoDayMs(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export interface CalculatedTargets {
  goalMode: NutritionGoalMode;
  targetKcal: number;
  targetProtein: number;
  targetFat: number;
  targetCarbs: number;
  estimatedTdee: number;
}

export function calculateInitialRecompTargets(
  bodyWeightKg: number,
  heightCm = 181,
  age = 20,
  goalMode: NutritionGoalMode = 'recomp',
): CalculatedTargets {
  const safeWeight = Math.max(40, Math.min(220, bodyWeightKg || 76));
  // Mifflin-St Jeor (male) * moderate activity (3x gym/week)
  const bmr = 10 * safeWeight + 6.25 * heightCm - 5 * age + 5;
  const estimatedTdee = Math.round(bmr * 1.55);
  const floorKcal = Math.round(safeWeight * 24);
  const targetKcal = Math.max(floorKcal, estimatedTdee + GOAL_OFFSETS_KCAL[goalMode]);

  const targetProtein = Math.round(safeWeight * 2.1);
  const targetFat = Math.round(safeWeight * 0.95);
  const remainingKcal = targetKcal - targetProtein * 4 - targetFat * 9;
  const targetCarbs = Math.max(80, Math.round(remainingKcal / 4));

  return {
    goalMode,
    targetKcal,
    targetProtein,
    targetFat,
    targetCarbs,
    estimatedTdee,
  };
}

export function computeTrendWeight(weightLogs: WeightLog[]): number | undefined {
  if (weightLogs.length === 0) return undefined;
  const sorted = [...weightLogs]
    .filter((w) => Number.isFinite(w.weightKg) && w.weightKg > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return undefined;

  const alpha = 0.25;
  let ema = sorted[0].weightKg;
  for (let i = 1; i < sorted.length; i++) {
    ema = alpha * sorted[i].weightKg + (1 - alpha) * ema;
  }
  return round1(ema);
}

export function computeTrendSeries(
  weightLogs: WeightLog[],
): { date: string; weightKg: number; trendKg: number }[] {
  const sorted = [...weightLogs]
    .filter((w) => Number.isFinite(w.weightKg) && w.weightKg > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const alpha = 0.25;
  let ema = sorted[0]?.weightKg ?? 0;
  return sorted.map((entry, idx) => {
    ema = idx === 0 ? entry.weightKg : alpha * entry.weightKg + (1 - alpha) * ema;
    return {
      date: entry.date,
      weightKg: round1(entry.weightKg),
      trendKg: round1(ema),
    };
  });
}

export interface AdaptiveTdeeInput {
  weightLogs: WeightLog[];
  mealLogs: MealLog[];
  currentTargetKcal: number;
  bodyWeightKg: number;
  goalMode: NutritionGoalMode;
}

export interface AdaptiveTdeeResult {
  ready: boolean;
  daysNeeded: number;
  weightCount: number;
  nutritionDays: number;
  trendWeightKg?: number;
  weeklyDeltaKg?: number;
  avgDailyKcal?: number;
  estimatedTdee?: number;
  recommendedKcal?: number;
  reason: string;
}

export function calculateAdaptiveTDEE(input: AdaptiveTdeeInput): AdaptiveTdeeResult {
  const series = computeTrendSeries(input.weightLogs);
  const weightCount = series.length;

  const kcalByDate = new Map<string, number>();
  for (const meal of input.mealLogs) {
    kcalByDate.set(meal.date, (kcalByDate.get(meal.date) ?? 0) + meal.totalKcal);
  }
  const nutritionDates = [...kcalByDate.keys()].sort();
  const nutritionDays = nutritionDates.length;

  if (weightCount < 4) {
    return {
      ready: false,
      daysNeeded: Math.max(0, 4 - weightCount),
      weightCount,
      nutritionDays,
      trendWeightKg: series[series.length - 1]?.trendKg,
      reason: `Нужно минимум 4 взвешивания (сейчас ${weightCount})`,
    };
  }

  const firstWeight = series[0];
  const lastWeight = series[series.length - 1];
  const spanDays = Math.max(
    1,
    Math.round((parseIsoDayMs(lastWeight.date) - parseIsoDayMs(firstWeight.date)) / 86_400_000),
  );

  if (spanDays < 7) {
    return {
      ready: false,
      daysNeeded: 7 - spanDays,
      weightCount,
      nutritionDays,
      trendWeightKg: lastWeight.trendKg,
      reason: `Нужен интервал ≥ 7 дней между взвешиваниями (сейчас ${spanDays} дн.)`,
    };
  }

  const windowKcalValues: number[] = [];
  for (const [date, kcal] of kcalByDate.entries()) {
    if (date >= firstWeight.date && date <= lastWeight.date && kcal > 400) {
      windowKcalValues.push(kcal);
    }
  }

  if (windowKcalValues.length < 5) {
    return {
      ready: false,
      daysNeeded: 5 - windowKcalValues.length,
      weightCount,
      nutritionDays: windowKcalValues.length,
      trendWeightKg: lastWeight.trendKg,
      reason: `Нужно ≥ 5 дней с логом еды в периоде взвешиваний (сейчас ${windowKcalValues.length})`,
    };
  }

  const avgDailyKcal =
    windowKcalValues.reduce((sum, v) => sum + v, 0) / windowKcalValues.length;
  const weightDeltaKg = lastWeight.trendKg - firstWeight.trendKg;
  const weeklyDeltaKg = (weightDeltaKg / spanDays) * 7;

  const baseline = calculateInitialRecompTargets(
    input.bodyWeightKg,
    181,
    20,
    input.goalMode,
  ).estimatedTdee;

  const rawTdee = avgDailyKcal - (weeklyDeltaKg * 7700) / 7;
  const clampedTdee = Math.round(
    Math.max(baseline - 450, Math.min(baseline + 450, rawTdee)),
  );

  const desiredKcal = clampedTdee + GOAL_OFFSETS_KCAL[input.goalMode];
  const floorKcal = Math.round(Math.max(40, input.bodyWeightKg) * 24);
  const deltaFromCurrent = Math.max(
    -150,
    Math.min(150, desiredKcal - input.currentTargetKcal),
  );
  const recommendedKcal = Math.max(
    floorKcal,
    Math.round(input.currentTargetKcal + deltaFromCurrent),
  );

  return {
    ready: true,
    daysNeeded: 0,
    weightCount,
    nutritionDays: windowKcalValues.length,
    trendWeightKg: lastWeight.trendKg,
    weeklyDeltaKg: round1(weeklyDeltaKg),
    avgDailyKcal: Math.round(avgDailyKcal),
    estimatedTdee: clampedTdee,
    recommendedKcal,
    reason: 'Готово к еженедельному пересчёту по тренду веса',
  };
}

export function scaleMealItemByGrams(item: MealItem, newGrams: number): MealItem {
  const safeGrams = clampNonNegative(Math.round(newGrams));
  if (item.per100g) {
    const factor = safeGrams / 100;
    return {
      ...item,
      grams: safeGrams,
      kcal: Math.round(item.per100g.kcal * factor),
      protein: round1(item.per100g.protein * factor),
      fat: round1(item.per100g.fat * factor),
      carbs: round1(item.per100g.carbs * factor),
    };
  }

  const ratio = item.grams > 0 ? safeGrams / item.grams : 0;
  return {
    ...item,
    grams: safeGrams,
    kcal: Math.round(item.kcal * ratio),
    protein: round1(item.protein * ratio),
    fat: round1(item.fat * ratio),
    carbs: round1(item.carbs * ratio),
  };
}

export function sumMealMacros(items: MealItem[]): {
  totalKcal: number;
  totalProtein: number;
  totalFat: number;
  totalCarbs: number;
} {
  let totalKcal = 0;
  let totalProtein = 0;
  let totalFat = 0;
  let totalCarbs = 0;
  for (const item of items) {
    totalKcal += clampNonNegative(item.kcal);
    totalProtein += clampNonNegative(item.protein);
    totalFat += clampNonNegative(item.fat);
    totalCarbs += clampNonNegative(item.carbs);
  }
  return {
    totalKcal: Math.round(totalKcal),
    totalProtein: round1(totalProtein),
    totalFat: round1(totalFat),
    totalCarbs: round1(totalCarbs),
  };
}
