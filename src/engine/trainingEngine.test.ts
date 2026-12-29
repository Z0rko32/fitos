import { describe, expect, it } from 'vitest';
import {
  estimateE1RM,
  estimateStrengthKcal,
  evaluateProgression,
  getEveningRoutineForDay,
  getTargetRirForWeek,
  rotateMesocycleProgram,
} from './trainingEngine';
import { UPPER_LOWER_FULL_55 } from '../data/programs';
import type { WorkoutSession } from '../types/fitness';

describe('getTargetRirForWeek', () => {
  it('prescribes RIR 2/2/1 in week 1', () => {
    expect(getTargetRirForWeek(1, 0, 3).rir).toBe(2);
    expect(getTargetRirForWeek(1, 1, 3).rir).toBe(2);
    expect(getTargetRirForWeek(1, 2, 3).rir).toBe(1);
  });

  it('reaches failure (RIR 0) on last set in week 3 and 5', () => {
    expect(getTargetRirForWeek(3, 2, 3).rir).toBe(0);
    expect(getTargetRirForWeek(3, 2, 3).label).toBe('ОТКАЗ');
    expect(getTargetRirForWeek(5, 0, 3).rir).toBe(1);
    expect(getTargetRirForWeek(5, 2, 3).rir).toBe(0);
  });

  it('prescribes deload on week 6', () => {
    const dl = getTargetRirForWeek(6, 0, 3);
    expect(dl.isDeload).toBe(true);
    expect(dl.rir).toBe(4);
    expect(dl.recommendedSets).toBe(2);
    expect(dl.weightMultiplier).toBe(0.55);
  });
});

describe('evaluateProgression', () => {
  it('signals add_weight when top rep bound is reached', () => {
    const res = evaluateProgression(
      { repMax: 12 },
      [
        { setNumber: 1, weightKg: 60, reps: 10, rirTarget: 2, completed: true },
        { setNumber: 2, weightKg: 60, reps: 12, rirTarget: 0, completed: true },
      ],
      false,
      false,
    );
    expect(res.status).toBe('add_weight');
  });

  it('respects 55 kg knee cap on leg extension', () => {
    const res = evaluateProgression(
      { repMax: 12, maxWeightKg: 55 },
      [{ setNumber: 1, weightKg: 55, reps: 12, rirTarget: 0, completed: true }],
      false,
      false,
    );
    expect(res.status).toBe('cap_reached');
    expect(res.message).toContain('55');
  });

  it('flags pain and deload properly', () => {
    expect(evaluateProgression({ repMax: 12 }, [], true, false).status).toBe('pain_flag');
    expect(evaluateProgression({ repMax: 12 }, [], false, true).status).toBe('deload');
  });

  it('holds weight when rep target is not yet reached', () => {
    const res = evaluateProgression(
      { repMax: 12 },
      [{ setNumber: 1, weightKg: 50, reps: 9, rirTarget: 0, completed: true }],
      false,
      false,
    );
    expect(res.status).toBe('hold');
  });
});

describe('estimateE1RM & estimateStrengthKcal', () => {
  it('calculates Epley e1RM rounded to 0.5 kg', () => {
    expect(estimateE1RM(72, 3)).toBe(79);
    expect(estimateE1RM(100, 1)).toBe(100);
    expect(estimateE1RM(0, 10)).toBe(0);
  });

  it('calculates conservative strength kcal', () => {
    const kcal = estimateStrengthKcal(5000, 50, 76);
    expect(kcal).toBe(118);
  });
});

describe('getEveningRoutineForDay', () => {
  it('forbids grip work the day before a back workout', () => {
    const d = getEveningRoutineForDay({
      todayTrainsBack: false,
      tomorrowTrainsBack: true,
      lastEveningType: 'roller',
    });
    expect(d.type).toBe('forbidden');
    expect(d.sets).toBe(0);
  });

  it('gives full rest on a back workout day', () => {
    const d = getEveningRoutineForDay({
      todayTrainsBack: true,
      tomorrowTrainsBack: false,
      lastEveningType: 'roller',
    });
    expect(d.type).toBe('rest');
  });

  it('alternates hang and roller on normal days', () => {
    expect(
      getEveningRoutineForDay({
        todayTrainsBack: false,
        tomorrowTrainsBack: false,
        lastEveningType: 'roller',
      }).type,
    ).toBe('hang');
    expect(
      getEveningRoutineForDay({
        todayTrainsBack: false,
        tomorrowTrainsBack: false,
        lastEveningType: 'hang',
      }).type,
    ).toBe('roller');
  });
});

describe('rotateMesocycleProgram', () => {
  it('swaps pain-flagged exercise to its safe alternative', () => {
    const targetId = UPPER_LOWER_FULL_55.days[1].exercises[3].id; // ul2_leg_extension
    const expectedAltId = UPPER_LOWER_FULL_55.days[1].exercises[3].alternatives[0].id;
    const mockSessions: WorkoutSession[] = [
      {
        date: '2026-12-20',
        startedAt: '2026-12-20T10:00:00Z',
        finishedAt: '2026-12-20T10:45:00Z',
        durationMinutes: 45,
        programId: UPPER_LOWER_FULL_55.id,
        dayId: 'ul_day2',
        dayName: 'День 2',
        mesocycleNumber: 1,
        weekNumber: 4,
        isDeload: false,
        trainsBack: false,
        exercises: [],
        totalVolumeKg: 2000,
        estimatedKcal: 120,
        personalRecords: 0,
        feedback: {
          pump: 2,
          recovery: 2,
          kneeStatus: 'mild',
          scarStatus: 'ok',
          painExerciseIds: [targetId],
        },
      },
    ];

    const rotated = rotateMesocycleProgram(UPPER_LOWER_FULL_55, mockSessions);
    expect(rotated.days[1].exercises[3].id).toBe(expectedAltId);
  });

  it('swaps stalled exercise after 3 non-improving sessions', () => {
    const targetId = UPPER_LOWER_FULL_55.days[0].exercises[0].id;
    const expectedAltId = UPPER_LOWER_FULL_55.days[0].exercises[0].alternatives[0].id;

    const makeSession = (date: string): WorkoutSession => ({
      date,
      startedAt: `${date}T10:00:00Z`,
      finishedAt: `${date}T10:45:00Z`,
      durationMinutes: 45,
      programId: UPPER_LOWER_FULL_55.id,
      dayId: 'ul_day1',
      dayName: 'День 1',
      mesocycleNumber: 1,
      weekNumber: 3,
      isDeload: false,
      trainsBack: true,
      exercises: [
        {
          exerciseId: targetId,
          exerciseName: 'Жим в тренажёре',
          muscleGroup: 'Грудь',
          repMin: 8,
          repMax: 12,
          sets: [{ setNumber: 1, weightKg: 60, reps: 10, rirTarget: 0, completed: true }],
        },
      ],
      totalVolumeKg: 600,
      estimatedKcal: 90,
      personalRecords: 0,
    });

    const rotated = rotateMesocycleProgram(UPPER_LOWER_FULL_55, [
      makeSession('2026-12-01'),
      makeSession('2026-12-08'),
      makeSession('2026-12-15'),
    ]);
    expect(rotated.days[0].exercises[0].id).toBe(expectedAltId);
  });
});
