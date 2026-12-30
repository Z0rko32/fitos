import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOOD_TEMPLATES,
  FitOSDatabase,
  initNutritionDefaults,
} from './database';

describe('FitOSDatabase v1 -> v2 migration', () => {
  it('preserves Release 1 data and seeds Release 2 defaults idempotently', async () => {
    const dbName = `FitOSTest_${Date.now()}`;

    // 1. Create a v1 database with Release 1 records
    const v1 = new Dexie(dbName);
    v1.version(1).stores({
      sessions: '++id, date, programId, dayId, mesocycleNumber',
      routines: 'date',
      settings: 'id',
      customPrograms: 'id',
    });
    await v1.open();
    await v1.table('sessions').add({
      date: '2026-12-26',
      startedAt: '2026-12-26T10:00:00Z',
      finishedAt: '2026-12-26T10:50:00Z',
      durationMinutes: 50,
      programId: 'upper_lower_full_55',
      dayId: 'ul_day1',
      dayName: 'День 1: Верх',
      mesocycleNumber: 1,
      weekNumber: 1,
      isDeload: false,
      trainsBack: true,
      exercises: [],
      totalVolumeKg: 4200,
      estimatedKcal: 120,
      personalRecords: 1,
    });
    v1.close();

    // 2. Open via FitOSDatabase (upgrades to v2)
    const v2 = new FitOSDatabase(dbName);
    await v2.open();

    const migratedSessions = await v2.sessions.toArray();
    expect(migratedSessions).toHaveLength(1);
    expect(migratedSessions[0].totalVolumeKg).toBe(4200);

    // 3. Seed Release 2 nutrition defaults twice (idempotent)
    await initNutritionDefaults(v2, 76);
    await initNutritionDefaults(v2, 76);

    const templates = await v2.foodCache.toArray();
    expect(templates).toHaveLength(DEFAULT_FOOD_TEMPLATES.length);
    expect(templates.map((t) => t.id)).toContain('tpl_5_eggs');
    expect(templates.map((t) => t.id)).toContain('tpl_tvorog_teos');
    expect(templates.map((t) => t.id)).toContain('tpl_protein_milk');

    const targets = await v2.nutritionTargets.toArray();
    expect(targets).toHaveLength(1);
    expect(targets[0].goalMode).toBe('recomp');

    await v2.delete();
  });
});
