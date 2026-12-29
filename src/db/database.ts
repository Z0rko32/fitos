import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  DailyRoutineLog,
  ProgramPreset,
  WorkoutSession,
} from '../types/fitness';
import { DEFAULT_SUPPLEMENTS, UPPER_LOWER_FULL_55 } from '../data/programs';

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

export class FitOSDatabase extends Dexie {
  sessions!: Table<WorkoutSession, number>;
  routines!: Table<DailyRoutineLog, string>;
  settings!: Table<AppSettings, string>;
  customPrograms!: Table<ProgramPreset, string>;

  constructor() {
    super('FitOSDB');
    this.version(1).stores({
      sessions: '++id, date, programId, dayId, mesocycleNumber',
      routines: 'date',
      settings: 'id',
      customPrograms: 'id',
    });
  }
}

export const db = new FitOSDatabase();

export async function initDefaultSettings(): Promise<AppSettings> {
  const existing = await db.settings.get('singleton');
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
      await db.settings.put(merged);
      return merged;
    }
    return existing;
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function exportAllDataJson(): Promise<string> {
  const [sessions, routines, settings, customPrograms] = await Promise.all([
    db.sessions.toArray(),
    db.routines.toArray(),
    db.settings.toArray(),
    db.customPrograms.toArray(),
  ]);
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      version: 1,
      sessions,
      routines,
      settings,
      customPrograms,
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
  };

  await db.transaction(
    'rw',
    [db.sessions, db.routines, db.settings, db.customPrograms],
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
    },
  );
}
