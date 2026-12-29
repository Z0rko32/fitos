import type {
  EveningRoutineType,
  ExerciseTemplate,
  ProgramPreset,
  ProgressionResult,
  RirPrescription,
  SetLog,
  WorkoutSession,
} from '../types/fitness';

export function getTargetRirForWeek(
  weekNumber: number,
  setIndex: number,
  totalSets: number,
): RirPrescription {
  const clampedWeek = Math.max(1, Math.min(6, weekNumber));
  const isLast = setIndex >= totalSets - 1;
  const isFirst = setIndex === 0;

  if (clampedWeek === 6) {
    return {
      rir: 4,
      label: 'RIR 4',
      phase: 'Разгрузка (Deload)',
      isDeload: true,
      recommendedSets: 2,
      weightMultiplier: 0.55,
    };
  }

  let rir = 2;
  let phase = 'Втягивание';

  if (clampedWeek === 1) {
    phase = 'Втягивание';
    rir = isLast ? 1 : 2;
  } else if (clampedWeek === 2) {
    phase = 'Набор темпа';
    rir = isFirst ? 2 : 1;
  } else if (clampedWeek === 3) {
    phase = 'Первая волна отказа';
    rir = isFirst ? 2 : isLast ? 0 : 1;
  } else {
    phase = 'Пик мезоцикла';
    rir = isLast ? 0 : 1;
  }

  return {
    rir,
    label: rir === 0 ? 'ОТКАЗ' : `RIR ${rir}`,
    phase,
    isDeload: false,
    recommendedSets: totalSets,
    weightMultiplier: 1,
  };
}

export function evaluateProgression(
  exercise: Pick<ExerciseTemplate, 'repMax' | 'maxWeightKg'>,
  loggedSets: SetLog[],
  isPainFlagged: boolean,
  isDeload: boolean,
): ProgressionResult {
  if (isPainFlagged) {
    return {
      status: 'pain_flag',
      message: 'Отмечен дискомфорт/боль — в следующем цикле заменим упражнение',
    };
  }

  if (isDeload) {
    return {
      status: 'deload',
      message: 'Неделя разгрузки: ~55% веса, 2 подхода без отказа',
    };
  }

  const completed = loggedSets.filter((s) => s.completed);
  if (completed.length === 0) {
    return { status: 'hold', message: 'Заполни рабочие подходы' };
  }

  const topSet = completed[completed.length - 1];
  const hitUpperBound = topSet.reps >= exercise.repMax;

  if (hitUpperBound) {
    if (exercise.maxWeightKg !== undefined && topSet.weightKg >= exercise.maxWeightKg) {
      return {
        status: 'cap_reached',
        message: `Лимит ${exercise.maxWeightKg} кг для колена — усложняй паузой/темпом`,
      };
    }
    return {
      status: 'add_weight',
      message: 'Верхняя планка пробита — на следующей тренировке добавь вес',
    };
  }

  return {
    status: 'hold',
    message: `Держи вес, цель — довести последний подход до ${exercise.repMax} повт.`,
  };
}

export function estimateE1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightKg * 2) / 2;
  const raw = weightKg * (1 + reps / 30);
  return Math.round(raw * 2) / 2;
}

export function estimateStrengthKcal(
  totalVolumeKg: number,
  durationMinutes: number,
  bodyWeightKg = 76,
): number {
  const safeDuration = Math.max(0, durationMinutes);
  const safeVolume = Math.max(0, totalVolumeKg);
  const bwFactor = Math.max(0.75, Math.min(1.4, bodyWeightKg / 76));
  // OnlyFits-style conservative estimate: Collins 0.55 multiplier + actual mechanical work
  return Math.round(safeDuration * 3.2 * 0.55 * bwFactor + safeVolume * 0.006);
}

export interface EveningRoutineInput {
  todayTrainsBack: boolean;
  tomorrowTrainsBack: boolean;
  lastEveningType: 'hang' | 'roller';
}

export interface EveningRoutineDecision {
  type: EveningRoutineType;
  title: string;
  subtitle: string;
  sets: number;
}

export function getEveningRoutineForDay(
  input: EveningRoutineInput,
): EveningRoutineDecision {
  if (input.tomorrowTrainsBack) {
    return {
      type: 'forbidden',
      title: 'Жёсткий запрет на турник и роллер',
      subtitle: 'Святой день перед спиной — бережём кисти и хват для тяг',
      sets: 0,
    };
  }

  if (input.todayTrainsBack) {
    return {
      type: 'rest',
      title: 'Полный покой для кистей',
      subtitle: 'Сегодня была спина — предплечья восстанавливаются',
      sets: 0,
    };
  }

  if (input.lastEveningType === 'roller') {
    return {
      type: 'hang',
      title: 'Вис на турнике',
      subtitle: '3 подхода на максимум до разжатия пальцев, отдых 1.5–2 мин',
      sets: 3,
    };
  }

  return {
    type: 'roller',
    title: 'Роллер с 5л бутылкой',
    subtitle: '3 отказных подхода: от себя → медленно вниз → на себя → медленно вниз',
    sets: 3,
  };
}

export function rotateMesocycleProgram(
  program: ProgramPreset,
  recentSessions: WorkoutSession[],
): ProgramPreset {
  const painIds = new Set<string>();
  const exerciseHistory = new Map<string, number[]>();

  const sorted = [...recentSessions].sort((a, b) => a.date.localeCompare(b.date));

  for (const session of sorted) {
    if (session.isDeload) continue;
    if (session.feedback?.painExerciseIds) {
      for (const id of session.feedback.painExerciseIds) {
        painIds.add(id);
      }
    }
    for (const ex of session.exercises) {
      const doneSets = ex.sets.filter((s) => s.completed);
      if (doneSets.length === 0) continue;
      const best = Math.max(...doneSets.map((s) => estimateE1RM(s.weightKg, s.reps)));
      const list = exerciseHistory.get(ex.exerciseId) ?? [];
      list.push(best);
      exerciseHistory.set(ex.exerciseId, list);
    }
  }

  const isStalled = (exerciseId: string): boolean => {
    const history = exerciseHistory.get(exerciseId) ?? [];
    if (history.length < 3) return false;
    const last = history[history.length - 1];
    const prev = history[history.length - 2];
    const prev2 = history[history.length - 3];
    return last <= prev && prev <= prev2;
  };

  const nextDays = program.days.map((day) => ({
    ...day,
    exercises: day.exercises.map((ex) => {
      const shouldSwap = painIds.has(ex.id) || isStalled(ex.id);
      if (!shouldSwap || ex.alternatives.length === 0) {
        return ex;
      }
      const nextAlt = ex.alternatives[0];
      const remainingAlts = ex.alternatives.slice(1);
      remainingAlts.push({
        id: ex.id,
        name: ex.name,
        cue: ex.cue,
        muscleGroup: ex.muscleGroup,
        safetyTags: ex.safetyTags,
        maxWeightKg: ex.maxWeightKg,
      });

      return {
        ...ex,
        id: nextAlt.id,
        name: nextAlt.name,
        muscleGroup: nextAlt.muscleGroup,
        cue: nextAlt.cue ?? ex.cue,
        safetyTags: nextAlt.safetyTags ?? ex.safetyTags,
        maxWeightKg: nextAlt.maxWeightKg,
        alternatives: remainingAlts,
      };
    }),
  }));

  return {
    ...program,
    days: nextDays,
  };
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
