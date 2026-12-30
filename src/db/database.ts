import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  DailyRoutineLog,
  FoodCacheItem,
  MealLog,
  NutritionTarget,
  ProgramPreset,
  WeightLog,
  WorkoutSession,
} from '../types/fitness';
import { DEFAULT_SUPPLEMENTS, UPPER_LOWER_FULL_55 } from '../data/programs';
import { calculateInitialRecompTargets } from '../engine/nutritionEngine';
import { getTodayIsoDate } from '../engine/trainingEngine';

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  activeProgramId: UPPER_LOWER_FULL_55.id,
  mesocycleNumber: 1,
  currentWeek: 1,
  bodyWeightKg: 76,
  targetWeightMinKg: 75,
  targetWeightMaxKg: 80,
  targetBodyFatPct: '12–13%',
  enabledRoutines: {
    vacuum: false,
    gyroball: true,
    forearms: true,
  },
  supplements: DEFAULT_SUPPLEMENTS,
  hideFinishedOptionalSupps: {},
  lastEveningRoutineType: 'roller',
  lastWorkoutDayIndex: -1,
  restTimerDefaultSec: 120,
  soundEnabled: true,
  vibrationEnabled: true,
};

export const DEFAULT_FOOD_TEMPLATES: FoodCacheItem[] = [
  {
    id: 'tpl_5_eggs',
    name: '5 яиц (варёные/жареные)',
    defaultGrams: 280,
    kcalPer100g: 155,
    proteinPer100g: 12.8,
    fatPer100g: 10.7,
    carbsPer100g: 1.1,
    isTemplate: true,
    updatedAt: '2026-12-30T00:00:00.000Z',
  },
  {
    id: 'tpl_tvorog_teos',
    name: 'Творог 200 г + Teos + сироп + клубника',
    defaultGrams: 340,
    kcalPer100g: 93,
    proteinPer100g: 12.4,
    fatPer100g: 1.8,
    carbsPer100g: 6.5,
    isTemplate: true,
    updatedAt: '2026-12-30T00:00:00.000Z',
  },
  {
    id: 'tpl_protein_milk',
    name: 'Протеин + молоко 250 мл',
    defaultGrams: 280,
    kcalPer100g: 88,
    proteinPer100g: 11.4,
    fatPer100g: 2.1,
    carbsPer100g: 5.4,
    isTemplate: true,
    updatedAt: '2026-12-30T00:00:00.000Z',
  },
];

export class FitOSDatabase extends Dexie {
  sessions!: Table<WorkoutSession, number>;
  routines!: Table<DailyRoutineLog, string>;
  settings!: Table<AppSettings, string>;
  customPrograms!: Table<ProgramPreset, string>;
  mealLogs!: Table<MealLog, number>;
  foodCache!: Table<FoodCacheItem, string>;
  nutritionTargets!: Table<NutritionTarget, string>;
  weightLogs!: Table<WeightLog, string>;

  constructor(name = 'FitOSDB') {
    super(name);
    // Keep v1 schema exact and unchanged for seamless upgrade from Release 1
    this.version(1).stores({
      sessions: '++id, date, programId, dayId, mesocycleNumber',
      routines: 'date',
      settings: 'id',
      customPrograms: 'id',
    });

    this.version(2).stores({
      sessions: '++id, date, programId, dayId, mesocycleNumber',
      routines: 'date',
      settings: 'id',
      customPrograms: 'id',
      mealLogs: '++id, date, createdAt, source',
      foodCache: 'id, barcode, name, isTemplate',
      nutritionTargets: 'date',
      weightLogs: 'date',
    });
  }
}

export const db = new FitOSDatabase();

export async function initDefaultSettings(database: FitOSDatabase = db): Promise<AppSettings> {
  const existing = await database.settings.get('singleton');
  if (existing) {
    const needsBackfill = !existing.enabledRoutines || !Array.isArray(existing.supplements);
    if (needsBackfill) {
      const merged: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...existing,
        enabledRoutines: existing.enabledRoutines ?? DEFAULT_SETTINGS.enabledRoutines,
        supplements:
          Array.isArray(existing.supplements) && existing.supplements.length > 0
            ? existing.supplements
            : DEFAULT_SUPPLEMENTS,
      };
      await database.settings.put(merged);
      return merged;
    }
    return existing;
  }
  await database.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function initNutritionDefaults(
  database: FitOSDatabase = db,
  bodyWeightKg = DEFAULT_SETTINGS.bodyWeightKg,
): Promise<void> {
  const existingTemplates = await database.foodCache
    .bulkGet(DEFAULT_FOOD_TEMPLATES.map((t) => t.id));
  const missing = DEFAULT_FOOD_TEMPLATES.filter((_, idx) => !existingTemplates[idx]);
  if (missing.length > 0) {
    await database.foodCache.bulkPut(missing);
  }

  const targetCount = await database.nutritionTargets.count();
  if (targetCount === 0) {
    const today = getTodayIsoDate();
    const initial = calculateInitialRecompTargets(bodyWeightKg, 181, 20, 'recomp');
    await database.nutritionTargets.put({
      date: today,
      ...initial,
      trendWeightKg: bodyWeightKg,
    });
  }
}

export async function exportAllDataJson(): Promise<string> {
  const [
    sessions,
    routines,
    settings,
    customPrograms,
    mealLogs,
    foodCache,
    nutritionTargets,
    weightLogs,
  ] = await Promise.all([
    db.sessions.toArray(),
    db.routines.toArray(),
    db.settings.toArray(),
    db.customPrograms.toArray(),
    db.mealLogs.toArray(),
    db.foodCache.toArray(),
    db.nutritionTargets.toArray(),
    db.weightLogs.toArray(),
  ]);
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      version: 2,
      sessions,
      routines,
      settings,
      customPrograms,
      mealLogs,
      foodCache,
      nutritionTargets,
      weightLogs,
    },
    null,
    2,
  );
}

export async function importAllDataJson(jsonString: string): Promise<void> {
  const data = JSON.parse(jsonString) as {
    sessions?: WorkoutSession[];
    routines?: DailyRoutineLog[];
    settings?: AppSettings[];
    customPrograms?: ProgramPreset[];
    mealLogs?: MealLog[];
    foodCache?: FoodCacheItem[];
    nutritionTargets?: NutritionTarget[];
    weightLogs?: WeightLog[];
  };

  await db.transaction(
    'rw',
    [
      db.sessions,
      db.routines,
      db.settings,
      db.customPrograms,
      db.mealLogs,
      db.foodCache,
      db.nutritionTargets,
      db.weightLogs,
    ],
    async () => {
      if (Array.isArray(data.sessions)) {
        await db.sessions.clear();
        await db.sessions.bulkPut(data.sessions);
      }
      if (Array.isArray(data.routines)) {
        await db.routines.clear();
        await db.routines.bulkPut(data.routines);
      }
      if (Array.isArray(data.settings) && data.settings.length > 0) {
        await db.settings.put({ ...DEFAULT_SETTINGS, ...data.settings[0], id: 'singleton' });
      }
      if (Array.isArray(data.customPrograms)) {
        await db.customPrograms.clear();
        await db.customPrograms.bulkPut(data.customPrograms);
      }
      if (Array.isArray(data.mealLogs)) {
        await db.mealLogs.clear();
        await db.mealLogs.bulkPut(data.mealLogs);
      }
      if (Array.isArray(data.foodCache)) {
        await db.foodCache.clear();
        await db.foodCache.bulkPut(data.foodCache);
      }
      if (Array.isArray(data.nutritionTargets)) {
        await db.nutritionTargets.clear();
        await db.nutritionTargets.bulkPut(data.nutritionTargets);
      }
      if (Array.isArray(data.weightLogs)) {
        await db.weightLogs.clear();
        await db.weightLogs.bulkPut(data.weightLogs);
      }
    },
  );
}
