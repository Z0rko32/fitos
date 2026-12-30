import { describe, expect, it } from 'vitest';
import {
  calculateAdaptiveTDEE,
  calculateInitialRecompTargets,
  computeTrendWeight,
  scaleMealItemByGrams,
  sumMealMacros,
} from './nutritionEngine';
import type { MealLog, WeightLog } from '../types/fitness';

describe('calculateInitialRecompTargets', () => {
  it('computes sensible recomp macros for 76 kg, 181 cm, 20 y.o.', () => {
    const res = calculateInitialRecompTargets(76, 181, 20, 'recomp');
    expect(res.goalMode).toBe('recomp');
    expect(res.estimatedTdee).toBeGreaterThan(2500);
    expect(res.targetKcal).toBe(res.estimatedTdee - 200);
    expect(res.targetProtein).toBe(Math.round(76 * 2.1));
    expect(res.targetFat).toBe(Math.round(76 * 0.95));
    expect(res.targetCarbs).toBeGreaterThan(150);
  });

  it('keeps bulk target higher than recomp and cut lower', () => {
    const cut = calculateInitialRecompTargets(76, 181, 20, 'cut');
    const recomp = calculateInitialRecompTargets(76, 181, 20, 'recomp');
    const bulk = calculateInitialRecompTargets(76, 181, 20, 'bulk');
    expect(cut.targetKcal).toBeLessThan(recomp.targetKcal);
    expect(recomp.targetKcal).toBeLessThan(bulk.targetKcal);
  });
});

describe('computeTrendWeight', () => {
  it('returns undefined when empty and smooths spikes via EMA', () => {
    expect(computeTrendWeight([])).toBeUndefined();
    const trend = computeTrendWeight([
      { date: '2026-12-01', weightKg: 76, createdAt: '' },
      { date: '2026-12-02', weightKg: 76, createdAt: '' },
      { date: '2026-12-03', weightKg: 78, createdAt: '' }, // water spike
    ]);
    expect(trend).toBe(76.5);
  });
});

describe('calculateAdaptiveTDEE', () => {
  it('returns not ready when fewer than 4 weight entries exist', () => {
    const res = calculateAdaptiveTDEE({
      weightLogs: [{ date: '2026-12-01', weightKg: 76, createdAt: '' }],
      mealLogs: [],
      currentTargetKcal: 2600,
      bodyWeightKg: 76,
      goalMode: 'recomp',
    });
    expect(res.ready).toBe(false);
    expect(res.daysNeeded).toBe(3);
  });

  it('computes adaptive TDEE and caps weekly adjustment step to +-150 kcal', () => {
    const weightLogs: WeightLog[] = [
      { date: '2026-12-01', weightKg: 76.0, createdAt: '' },
      { date: '2026-12-04', weightKg: 75.8, createdAt: '' },
      { date: '2026-12-07', weightKg: 75.6, createdAt: '' },
      { date: '2026-12-11', weightKg: 75.3, createdAt: '' },
    ];
    const makeMeal = (date: string, kcal: number): MealLog => ({
      date,
      createdAt: `${date}T12:00:00Z`,
      title: 'День',
      source: 'manual',
      items: [],
      totalKcal: kcal,
      totalProtein: 160,
      totalFat: 70,
      totalCarbs: 280,
    });
    const mealLogs = [
      makeMeal('2026-12-01', 2500),
      makeMeal('2026-12-02', 2500),
      makeMeal('2026-12-03', 2500),
      makeMeal('2026-12-04', 2500),
      makeMeal('2026-12-05', 2500),
      makeMeal('2026-12-08', 2500),
    ];

    const res = calculateAdaptiveTDEE({
      weightLogs,
      mealLogs,
      currentTargetKcal: 2300,
      bodyWeightKg: 76,
      goalMode: 'recomp',
    });
    expect(res.ready).toBe(true);
    expect(res.estimatedTdee).toBeGreaterThan(2500);
    expect(res.recommendedKcal).toBeDefined();
    expect(Math.abs((res.recommendedKcal ?? 0) - 2300)).toBeLessThanOrEqual(150);
  });
});

describe('scaleMealItemByGrams & sumMealMacros', () => {
  it('recalculates macros accurately when grams change', () => {
    const scaled = scaleMealItemByGrams(
      {
        name: 'Творог',
        grams: 100,
        kcal: 100,
        protein: 16,
        fat: 2,
        carbs: 3,
        per100g: { kcal: 100, protein: 16, fat: 2, carbs: 3 },
      },
      250,
    );
    expect(scaled.grams).toBe(250);
    expect(scaled.kcal).toBe(250);
    expect(scaled.protein).toBe(40);
    expect(scaled.fat).toBe(5);
    expect(scaled.carbs).toBe(7.5);
  });

  it('sums macro totals cleanly', () => {
    const sum = sumMealMacros([
      { name: 'A', grams: 100, kcal: 200, protein: 10.2, fat: 5.5, carbs: 25 },
      { name: 'B', grams: 50, kcal: 150, protein: 12.3, fat: 2.1, carbs: 10.4 },
    ]);
    expect(sum).toEqual({
      totalKcal: 350,
      totalProtein: 22.5,
      totalFat: 7.6,
      totalCarbs: 35.4,
    });
  });
});
