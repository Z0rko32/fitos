import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Clock,
  Flame,
  Play,
  RotateCcw,
  Trophy,
  X,
} from 'lucide-react';
import { db } from '../db/database';
import {
  estimateE1RM,
  estimateStrengthKcal,
  evaluateProgression,
  formatTimer,
  getTargetRirForWeek,
  getTodayIsoDate,
} from '../engine/trainingEngine';
import type {
  AppSettings,
  DiscomfortLevel,
  ExerciseAlternative,
  ExerciseLog,
  ExerciseTemplate,
  ProgramPreset,
  RatingLevel,
  SetLog,
  WorkoutSession,
} from '../types/fitness';

interface GymTabProps {
  settings: AppSettings;
  program: ProgramPreset;
  sessions: WorkoutSession[];
  initialDayIndex?: number;
  onWorkoutSaved: () => void;
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // ignore audio restrictions
  }
}

export const ACTIVE_WORKOUT_DRAFT_KEY = 'fitos_active_workout_v1';

interface ActiveWorkoutDraft {
  selectedDayIdx: number;
  programId: string;
  startedAt: string;
  activeExercises: ExerciseTemplate[];
  exerciseLogs: Record<string, SetLog[]>;
  swappedFromMap: Record<string, string>;
  restEndsAt: number; // epoch ms, 0 if inactive
  restTotal: number;
}

function loadDraft(): ActiveWorkoutDraft | null {
  try {
    const raw = localStorage.getItem(ACTIVE_WORKOUT_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveWorkoutDraft;
    if (!parsed || !parsed.startedAt || !Array.isArray(parsed.activeExercises)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(ACTIVE_WORKOUT_DRAFT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function GymTab({
  settings,
  program,
  sessions,
  initialDayIndex,
  onWorkoutSaved,
}: GymTabProps) {
  const initialDraft = useMemo(() => loadDraft(), []);

  const defaultDayIdx =
    initialDraft !== null
      ? initialDraft.selectedDayIdx
      : initialDayIndex !== undefined
        ? initialDayIndex % program.days.length
        : (settings.lastWorkoutDayIndex + 1) % program.days.length;

  const [selectedDayIdx, setSelectedDayIdx] = useState(defaultDayIdx);
  const [workoutActive, setWorkoutActive] = useState(initialDraft !== null);
  const [startedAt, setStartedAt] = useState<string>(initialDraft?.startedAt ?? '');
  const [elapsedSec, setElapsedSec] = useState(() =>
    initialDraft?.startedAt
      ? Math.max(0, Math.floor((Date.now() - Date.parse(initialDraft.startedAt)) / 1000))
      : 0,
  );

  // Active exercise overrides (swapped in-session)
  const [activeExercises, setActiveExercises] = useState<ExerciseTemplate[]>(
    initialDraft?.activeExercises ?? [],
  );
  const [exerciseLogs, setExerciseLogs] = useState<Record<string, SetLog[]>>(
    initialDraft?.exerciseLogs ?? {},
  );
  const [swappedFromMap, setSwappedFromMap] = useState<Record<string, string>>(
    initialDraft?.swappedFromMap ?? {},
  );
  const [swapTarget, setSwapTarget] = useState<ExerciseTemplate | null>(null);

  // Sticky rest timer (timestamp-based so backgrounding keeps accurate time)
  const [restEndsAt, setRestEndsAt] = useState<number>(initialDraft?.restEndsAt ?? 0);
  const [restTotal, setRestTotal] = useState<number>(initialDraft?.restTotal ?? 0);
  const [restRemaining, setRestRemaining] = useState<number>(() =>
    initialDraft?.restEndsAt
      ? Math.max(0, Math.ceil((initialDraft.restEndsAt - Date.now()) / 1000))
      : 0,
  );
  const beepedRef = useRef(false);

  // Finish modal & summary
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [pump, setPump] = useState<RatingLevel>(2);
  const [recovery, setRecovery] = useState<RatingLevel>(2);
  const [discomfortStatus, setDiscomfortStatus] = useState<DiscomfortLevel>('ok');
  const [painIds, setPainIds] = useState<string[]>([]);
  const [summarySession, setSummarySession] = useState<WorkoutSession | null>(null);

  const selectedDay = program.days[selectedDayIdx] ?? program.days[0];
  const weekInfo = getTargetRirForWeek(settings.currentWeek, 2, 3);

  // Find last session data for each exercise
  const lastExerciseMap = useMemo(() => {
    const map = new Map<string, { sets: SetLog[]; bestE1RM: number; wasPain: boolean; date: string }>();
    const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
    for (const session of sorted) {
      const pains = new Set(session.feedback?.painExerciseIds ?? []);
      for (const ex of session.exercises) {
        if (map.has(ex.exerciseId)) continue;
        const done = ex.sets.filter((s) => s.completed);
        if (done.length === 0) continue;
        const bestE1RM = Math.max(...done.map((s) => estimateE1RM(s.weightKg, s.reps)));
        map.set(ex.exerciseId, {
          sets: done,
          bestE1RM,
          wasPain: pains.has(ex.exerciseId),
          date: session.date,
        });
      }
    }
    return map;
  }, [sessions]);

  // Persist active workout draft to localStorage
  useEffect(() => {
    if (!workoutActive || !startedAt) return;
    try {
      const draft: ActiveWorkoutDraft = {
        selectedDayIdx,
        programId: program.id,
        startedAt,
        activeExercises,
        exerciseLogs,
        swappedFromMap,
        restEndsAt,
        restTotal,
      };
      localStorage.setItem(ACTIVE_WORKOUT_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // ignore quota/storage errors
    }
  }, [
    workoutActive,
    selectedDayIdx,
    program.id,
    startedAt,
    activeExercises,
    exerciseLogs,
    swappedFromMap,
    restEndsAt,
    restTotal,
  ]);

  // Active workout elapsed clock (real timestamp diff)
  useEffect(() => {
    if (!workoutActive || !startedAt) return;
    const startMs = Date.parse(startedAt);
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [workoutActive, startedAt]);

  // Rest countdown timer (real timestamp diff)
  useEffect(() => {
    if (restEndsAt <= 0) {
      setRestRemaining(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
      setRestRemaining(rem);
      if (rem <= 0) {
        if (!beepedRef.current) {
          beepedRef.current = true;
          if (settings.soundEnabled) playBeep();
          if (settings.vibrationEnabled && navigator.vibrate) {
            navigator.vibrate([200, 100, 200]);
          }
        }
        setRestEndsAt(0);
      }
    };
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [restEndsAt, settings.soundEnabled, settings.vibrationEnabled]);

  function startRest(seconds: number) {
    if (seconds <= 0) return;
    beepedRef.current = false;
    setRestTotal(seconds);
    setRestEndsAt(Date.now() + seconds * 1000);
    setRestRemaining(seconds);
  }

  function adjustRest(deltaSeconds: number) {
    const base = restEndsAt > Date.now() ? restEndsAt : Date.now();
    const nextEnd = base + deltaSeconds * 1000;
    if (nextEnd <= Date.now()) {
      setRestEndsAt(0);
      setRestRemaining(0);
      return;
    }
    const rem = Math.ceil((nextEnd - Date.now()) / 1000);
    setRestEndsAt(nextEnd);
    setRestRemaining(rem);
    if (rem > restTotal) setRestTotal(rem);
  }

  function cancelWorkout() {
    if (!window.confirm('Отменить текущую тренировку? Данные не сохранятся.')) {
      return;
    }
    clearDraft();
    setWorkoutActive(false);
    setStartedAt('');
    setElapsedSec(0);
    setRestEndsAt(0);
    setRestRemaining(0);
    setRestTotal(0);
    setActiveExercises([]);
    setExerciseLogs({});
    setSwappedFromMap({});
  }

  function startWorkout(dayIdx: number) {
    const day = program.days[dayIdx] ?? program.days[0];
    setSelectedDayIdx(dayIdx);
    setActiveExercises(day.exercises);
    setSwappedFromMap({});
    setSummarySession(null);

    const logs: Record<string, SetLog[]> = {};
    for (const ex of day.exercises) {
      const targetSets = weekInfo.isDeload ? 2 : ex.sets;
      const last = lastExerciseMap.get(ex.id);
      const setList: SetLog[] = [];
      for (let i = 0; i < targetSets; i++) {
        const rirSpec = getTargetRirForWeek(settings.currentWeek, i, targetSets);
        const prevSet = last?.sets[Math.min(i, last.sets.length - 1)];
        const defaultWeight = prevSet
          ? Math.round(prevSet.weightKg * rirSpec.weightMultiplier * 2) / 2
          : 0;
        const clampedWeight =
          ex.maxWeightKg !== undefined ? Math.min(defaultWeight, ex.maxWeightKg) : defaultWeight;
        setList.push({
          setNumber: i + 1,
          weightKg: clampedWeight,
          reps: prevSet ? prevSet.reps : ex.repMin,
          rirTarget: rirSpec.rir,
          completed: false,
        });
      }
      logs[ex.id] = setList;
    }

    setExerciseLogs(logs);
    setStartedAt(new Date().toISOString());
    setElapsedSec(0);
    setRestEndsAt(0);
    setRestRemaining(0);
    setWorkoutActive(true);
  }

  function updateSetField(
    exerciseId: string,
    setIndex: number,
    field: 'weightKg' | 'reps',
    value: number,
  ) {
    setExerciseLogs((prev) => {
      const arr = [...(prev[exerciseId] ?? [])];
      if (!arr[setIndex]) return prev;
      arr[setIndex] = { ...arr[setIndex], [field]: Math.max(0, value) };
      return { ...prev, [exerciseId]: arr };
    });
  }

  function isLastInSuperset(ex: ExerciseTemplate): boolean {
    if (!ex.supersetGroup) return true;
    const sameGroup = activeExercises.filter((e) => e.supersetGroup === ex.supersetGroup);
    return sameGroup[sameGroup.length - 1]?.id === ex.id;
  }

  function toggleSetComplete(ex: ExerciseTemplate, setIndex: number) {
    setExerciseLogs((prev) => {
      const arr = [...(prev[ex.id] ?? [])];
      if (!arr[setIndex]) return prev;
      const nextCompleted = !arr[setIndex].completed;
      arr[setIndex] = {
        ...arr[setIndex],
        completed: nextCompleted,
        completedAt: nextCompleted ? new Date().toISOString() : undefined,
      };
      if (nextCompleted && isLastInSuperset(ex)) {
        startRest(ex.restSeconds > 0 ? ex.restSeconds : settings.restTimerDefaultSec);
      }
      return { ...prev, [ex.id]: arr };
    });
  }

  function applySwap(target: ExerciseTemplate, alt: ExerciseAlternative) {
    const newTemplate: ExerciseTemplate = {
      ...target,
      id: alt.id,
      name: alt.name,
      muscleGroup: alt.muscleGroup,
      cue: alt.cue ?? target.cue,
      safetyTags: alt.safetyTags ?? target.safetyTags,
      maxWeightKg: alt.maxWeightKg,
      alternatives: [
        ...target.alternatives.filter((a) => a.id !== alt.id),
        {
          id: target.id,
          name: target.name,
          cue: target.cue,
          muscleGroup: target.muscleGroup,
          safetyTags: target.safetyTags,
          maxWeightKg: target.maxWeightKg,
        },
      ],
    };

    setActiveExercises((prev) =>
      prev.map((e) => (e.id === target.id ? newTemplate : e)),
    );
    setExerciseLogs((prev) => {
      const existing = prev[target.id] ?? [];
      const next = { ...prev };
      delete next[target.id];
      next[newTemplate.id] = existing;
      return next;
    });
    setSwappedFromMap((prev) => ({ ...prev, [newTemplate.id]: target.id }));
    setSwapTarget(null);
  }

  function togglePainExercise(id: string) {
    setPainIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function finalizeWorkout() {
    const durationMinutes = Math.max(1, Math.round(elapsedSec / 60));
    let totalVolumeKg = 0;
    let personalRecords = 0;
    const finalExercises: ExerciseLog[] = [];

    for (const ex of activeExercises) {
      const sets = exerciseLogs[ex.id] ?? [];
      const done = sets.filter((s) => s.completed);
      for (const s of done) {
        totalVolumeKg += s.weightKg * s.reps;
      }
      const bestNow =
        done.length > 0 ? Math.max(...done.map((s) => estimateE1RM(s.weightKg, s.reps))) : 0;
      const last = lastExerciseMap.get(ex.id);
      if (bestNow > 0 && last && bestNow > last.bestE1RM) {
        personalRecords += 1;
      }
      const isPain = painIds.includes(ex.id);
      const prog = evaluateProgression(ex, sets, isPain, weekInfo.isDeload);

      finalExercises.push({
        exerciseId: ex.id,
        exerciseName: ex.name,
        muscleGroup: ex.muscleGroup,
        sets,
        repMin: ex.repMin,
        repMax: ex.repMax,
        maxWeightKg: ex.maxWeightKg,
        isMaxEffort: ex.isMaxEffort,
        progressionStatus: prog.status,
        swappedFromId: swappedFromMap[ex.id],
      });
    }

    const estimatedKcal = estimateStrengthKcal(
      totalVolumeKg,
      durationMinutes,
      settings.bodyWeightKg,
    );

    const session: WorkoutSession = {
      date: getTodayIsoDate(),
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMinutes,
      programId: program.id,
      dayId: selectedDay.id,
      dayName: selectedDay.name,
      mesocycleNumber: settings.mesocycleNumber,
      weekNumber: settings.currentWeek,
      isDeload: weekInfo.isDeload,
      trainsBack: selectedDay.trainsBack,
      exercises: finalExercises,
      totalVolumeKg: Math.round(totalVolumeKg),
      estimatedKcal,
      personalRecords,
      feedback: {
        pump,
        recovery,
        kneeStatus: discomfortStatus,
        scarStatus: 'ok',
        painExerciseIds: painIds,
      },
    };

    const id = await db.sessions.add(session);
    const completedDayIdx = selectedDayIdx;
    const shouldAdvanceWeek =
      completedDayIdx === program.days.length - 1 && settings.currentWeek < 6;

    await db.settings.update('singleton', {
      lastWorkoutDayIndex: completedDayIdx,
      ...(shouldAdvanceWeek ? { currentWeek: settings.currentWeek + 1 } : {}),
    });

    clearDraft();
    setShowFinishModal(false);
    setWorkoutActive(false);
    setStartedAt('');
    setRestEndsAt(0);
    setRestRemaining(0);
    setSummarySession({ ...session, id });
    setPainIds([]);
    setDiscomfortStatus('ok');
    onWorkoutSaved();
  }

  // Group exercises for visual superset display
  const groupedBlocks = useMemo(() => {
    const blocks: { supersetGroup?: string; items: ExerciseTemplate[] }[] = [];
    for (const ex of activeExercises) {
      if (
        ex.supersetGroup &&
        blocks.length > 0 &&
        blocks[blocks.length - 1].supersetGroup === ex.supersetGroup
      ) {
        blocks[blocks.length - 1].items.push(ex);
      } else {
        blocks.push({ supersetGroup: ex.supersetGroup, items: [ex] });
      }
    }
    return blocks;
  }, [activeExercises]);

  const completedSetsTotal = useMemo(() => {
    return activeExercises.reduce((acc, ex) => {
      const done = (exerciseLogs[ex.id] ?? []).filter((s) => s.completed).length;
      return acc + done;
    }, 0);
  }, [activeExercises, exerciseLogs]);

  const plannedSetsTotal = useMemo(() => {
    return activeExercises.reduce((acc, ex) => acc + (exerciseLogs[ex.id] ?? []).length, 0);
  }, [activeExercises, exerciseLogs]);

  // --- SUMMARY VIEW ---
  if (summarySession) {
    return (
      <div className="space-y-4 px-4 pt-6 pb-safe">
        <div className="rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/20 via-zinc-900 to-zinc-900 p-5 text-center">
          <Trophy className="mx-auto h-10 w-10 text-emerald-400" />
          <h2 className="mt-2 text-2xl font-bold text-zinc-50">Тренировка записана</h2>
          <p className="mt-1 text-sm text-zinc-300">{summarySession.dayName}</p>

          <div className="mt-5 grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-zinc-950/70 p-3">
              <p className="tabular-nums text-lg font-bold text-zinc-50">
                {summarySession.durationMinutes} мин
              </p>
              <p className="text-[11px] text-zinc-400">Время</p>
            </div>
            <div className="rounded-xl bg-zinc-950/70 p-3">
              <p className="tabular-nums text-lg font-bold text-zinc-50">
                {summarySession.totalVolumeKg.toLocaleString('ru-RU')}
              </p>
              <p className="text-[11px] text-zinc-400">Тоннаж, кг</p>
            </div>
            <div className="rounded-xl bg-zinc-950/70 p-3">
              <p className="tabular-nums text-lg font-bold text-emerald-400">
                ~{summarySession.estimatedKcal}
              </p>
              <p className="text-[11px] text-zinc-400">Ккал (честно)</p>
            </div>
          </div>

          {summarySession.personalRecords > 0 && (
            <p className="mt-3 text-xs font-semibold text-amber-300">
              Новых рекордов по e1RM: {summarySession.personalRecords}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSummarySession(null)}
          className="w-full rounded-xl bg-emerald-500 py-3.5 text-sm font-semibold text-zinc-950"
        >
          Готово
        </button>
      </div>
    );
  }

  // --- DAY SELECTOR (IDLE) ---
  if (!workoutActive) {
    return (
      <div className="space-y-4 px-4 pt-5 pb-safe">
        <header>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            {program.shortName} · Неделя {settings.currentWeek}/6 ({weekInfo.phase})
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-50">Зал</h1>
        </header>

        <div className="space-y-3">
          {program.days.map((day, idx) => {
            const isNext = idx === (settings.lastWorkoutDayIndex + 1) % program.days.length;
            return (
              <div
                key={day.id}
                className={`rounded-2xl border p-4 transition ${
                  isNext
                    ? 'border-emerald-500/40 bg-zinc-900'
                    : 'border-zinc-800 bg-zinc-900/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-zinc-50">{day.name}</h2>
                      {isNext && (
                        <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          По плану
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{day.description}</p>
                    <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />~{day.estimatedMinutes} мин
                      </span>
                      <span>{day.exercises.length} упр.</span>
                      {day.trainsBack && (
                        <span className="text-amber-400/90">Спина / хват</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1 border-t border-zinc-800/80 pt-3">
                  {day.exercises.map((ex) => (
                    <div
                      key={ex.id}
                      className="flex items-center justify-between text-xs text-zinc-400"
                    >
                      <span className="truncate pr-2">
                        {ex.supersetGroup ? `[${ex.supersetGroup}] ` : ''}
                        {ex.name}
                      </span>
                      <span className="shrink-0 tabular-nums text-zinc-500">
                        {weekInfo.isDeload ? 2 : ex.sets}×{ex.repMin}–{ex.repMax}
                        {ex.maxWeightKg ? ` ≤${ex.maxWeightKg}кг` : ''}
                      </span>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => startWorkout(idx)}
                  className={`mt-4 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition active:scale-[0.99] ${
                    isNext
                      ? 'bg-emerald-500 text-zinc-950'
                      : 'bg-zinc-800 text-zinc-100'
                  }`}
                >
                  <Play className="h-4 w-4 fill-current" />
                  Начать тренировку
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // --- ACTIVE WORKOUT ---
  const elapsedMin = Math.floor(elapsedSec / 60);
  const approachingLimit = elapsedMin >= 50;

  return (
    <div className="space-y-4 px-4 pt-4 pb-36">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 -mx-4 flex items-center justify-between border-b border-zinc-800/90 bg-zinc-950/95 px-4 py-3 backdrop-blur-md">
        <div>
          <p className="text-xs font-medium text-emerald-400">{selectedDay.shortName}</p>
          <div className="flex items-center gap-2">
            <span
              className={`tabular-nums text-sm font-bold ${
                approachingLimit ? 'text-amber-400' : 'text-zinc-100'
              }`}
            >
              {formatTimer(elapsedSec)}
            </span>
            <span className="text-xs text-zinc-500">
              · {completedSetsTotal}/{plannedSetsTotal} подх.
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cancelWorkout}
            className="rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs font-medium text-zinc-400"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={() => setShowFinishModal(true)}
            className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-zinc-950"
          >
            Завершить
          </button>
        </div>
      </header>

      {approachingLimit && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <Clock className="h-4 w-4 shrink-0" />
          Прошло уже {elapsedMin} мин — закругляйся, чтобы уложиться в час.
        </div>
      )}

      {/* Exercise Cards */}
      <div className="space-y-4">
        {groupedBlocks.map((block, bIdx) => (
          <div
            key={block.supersetGroup ? `ss-${block.supersetGroup}-${bIdx}` : block.items[0].id}
            className={
              block.supersetGroup
                ? 'space-y-2 rounded-2xl border border-violet-500/35 bg-violet-950/15 p-2.5'
                : ''
            }
          >
            {block.supersetGroup && (
              <div className="flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wide text-violet-300">
                <span>Суперсет {block.supersetGroup} · 3 круга</span>
                <span className="font-normal text-violet-300/80">
                  Отдых 2 мин после 2-го упр.
                </span>
              </div>
            )}

            {block.items.map((ex) => {
              const sets = exerciseLogs[ex.id] ?? [];
              const last = lastExerciseMap.get(ex.id);
              const prog = evaluateProgression(
                ex,
                sets,
                !!last?.wasPain,
                weekInfo.isDeload,
              );
              const hasKneeCap = ex.maxWeightKg !== undefined;
              const isOverCap =
                hasKneeCap && sets.some((s) => s.weightKg > (ex.maxWeightKg ?? Infinity));

              return (
                <section
                  key={ex.id}
                  className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-50 leading-snug">
                        {ex.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        {ex.muscleGroup} · {ex.repMin}–{ex.repMax} повт.
                        {ex.isPerSide ? ' на сторону' : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSwapTarget(ex)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] text-zinc-300"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      Замена
                    </button>
                  </div>

                  {/* Safety & Progression Pills */}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {hasKneeCap && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        <AlertTriangle className="h-3 w-3" />≤ {ex.maxWeightKg} кг · Колено
                      </span>
                    )}
                    {prog.status === 'add_weight' && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                        <Flame className="h-3 w-3" />
                        +вес в след. раз
                      </span>
                    )}
                    {prog.status === 'cap_reached' && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        Лимит {ex.maxWeightKg} кг — усложняй паузой
                      </span>
                    )}
                    {last?.wasPain && (
                      <span className="rounded-md border border-red-500/50 bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-200">
                        Был дискомфорт — можно заменить
                      </span>
                    )}
                  </div>

                  {ex.cue && (
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{ex.cue}</p>
                  )}

                  {last && (
                    <p className="mt-1.5 text-[11px] text-zinc-500">
                      Прошлый раз ({last.date}):{' '}
                      {last.sets.map((s) => `${s.weightKg}×${s.reps}`).join(' · ')}
                    </p>
                  )}

                  {isOverCap && (
                    <div className="mt-2 rounded-lg border border-red-500/50 bg-red-500/15 px-2.5 py-1.5 text-[11px] font-medium text-red-200">
                      Внимание: выше лимита {ex.maxWeightKg} кг! Береги колено — снизь вес.
                    </div>
                  )}

                  {/* Sets Table */}
                  <div className="mt-3 space-y-2">
                    <div className="grid grid-cols-[2rem_4.2rem_1fr_1fr_2.5rem] items-center gap-2 px-1 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                      <span>#</span>
                      <span>Цель</span>
                      <span>Вес, кг</span>
                      <span>Повт.</span>
                      <span />
                    </div>

                    {sets.map((set, sIdx) => {
                      const rirSpec = getTargetRirForWeek(
                        settings.currentWeek,
                        sIdx,
                        sets.length,
                      );
                      return (
                        <div
                          key={sIdx}
                          className={`grid grid-cols-[2rem_4.2rem_1fr_1fr_2.5rem] items-center gap-2 rounded-xl border p-1.5 transition ${
                            set.completed
                              ? 'border-emerald-500/40 bg-emerald-500/10'
                              : 'border-zinc-800 bg-zinc-950'
                          }`}
                        >
                          <span className="text-center tabular-nums text-xs font-semibold text-zinc-400">
                            {set.setNumber}
                          </span>
                          <span
                            className={`rounded-md px-1.5 py-1 text-center text-[10px] font-bold ${
                              rirSpec.rir === 0
                                ? 'bg-red-500/20 text-red-300'
                                : rirSpec.isDeload
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-zinc-800 text-zinc-300'
                            }`}
                          >
                            {rirSpec.label}
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            value={set.weightKg || ''}
                            placeholder="0"
                            onChange={(e) =>
                              updateSetField(ex.id, sIdx, 'weightKg', Number(e.target.value))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-2 text-center tabular-nums text-sm font-semibold text-zinc-100 outline-none focus:border-emerald-500"
                          />
                          <input
                            type="number"
                            inputMode="numeric"
                            value={set.reps || ''}
                            placeholder={String(ex.repMin)}
                            onChange={(e) =>
                              updateSetField(ex.id, sIdx, 'reps', Number(e.target.value))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-2 text-center tabular-nums text-sm font-semibold text-zinc-100 outline-none focus:border-emerald-500"
                          />
                          <button
                            type="button"
                            onClick={() => toggleSetComplete(ex, sIdx)}
                            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                              set.completed
                                ? 'border-emerald-400 bg-emerald-500 text-zinc-950'
                                : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                            }`}
                            aria-label="Отметить подход"
                          >
                            <Check className="h-4 w-4 stroke-[3]" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ))}
      </div>

      {/* Sticky Rest Timer */}
      <div className="fixed bottom-16 inset-x-0 z-30 px-4 pb-2">
        <div className="mx-auto flex max-w-md items-center justify-between gap-2 rounded-2xl border border-zinc-700 bg-zinc-900/95 px-3 py-2.5 shadow-2xl backdrop-blur-md">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-zinc-400">
              {restRemaining > 0 ? 'Отдых' : 'Таймер отдыха'}
            </p>
            <p
              className={`tabular-nums text-xl font-bold leading-none ${
                restRemaining > 0 ? 'text-emerald-400' : 'text-zinc-200'
              }`}
            >
              {formatTimer(restRemaining > 0 ? restRemaining : settings.restTimerDefaultSec)}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => adjustRest(-15)}
              className="rounded-lg bg-zinc-800 px-2.5 py-2 text-xs font-semibold text-zinc-200"
            >
              -15с
            </button>
            <button
              type="button"
              onClick={() =>
                restRemaining > 0
                  ? adjustRest(30)
                  : startRest(settings.restTimerDefaultSec)
              }
              className="rounded-lg bg-emerald-500 px-2.5 py-2 text-xs font-bold text-zinc-950"
            >
              {restRemaining > 0 ? '+30с' : '2:00'}
            </button>
            {restRemaining > 0 && (
              <button
                type="button"
                onClick={() => {
                  setRestEndsAt(0);
                  setRestRemaining(0);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300"
                aria-label="Сбросить таймер"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {restTotal > 0 && restRemaining > 0 && (
          <div className="mx-auto mt-1 h-1 max-w-md overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-emerald-500 transition-all duration-1000"
              style={{ width: `${Math.min(100, (restRemaining / restTotal) * 100)}%` }}
            />
          </div>
        )}
      </div>

      {/* Swap Modal */}
      {swapTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-50">
                Замена: {swapTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setSwapTarget(null)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Безопасные аналоги без лишнего давления на живот/колено:
            </p>
            <div className="mt-3 space-y-2">
              {swapTarget.alternatives.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => applySwap(swapTarget, alt)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-left transition hover:border-emerald-500/50"
                >
                  <p className="text-sm font-semibold text-zinc-100">{alt.name}</p>
                  {alt.cue && <p className="mt-0.5 text-xs text-zinc-400">{alt.cue}</p>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Finish Workout RP Check-In Modal */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4">
          <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-zinc-50">Быстрый чек-ин (5 сек)</h3>
              <button
                type="button"
                onClick={() => setShowFinishModal(false)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Pump */}
              <div>
                <p className="text-xs font-medium text-zinc-300">Памп в рабочих мышцах</p>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {[
                    [1, 'Слабый'],
                    [2, 'Хороший'],
                    [3, 'Мощный'],
                  ].map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPump(val as RatingLevel)}
                      className={`rounded-xl border py-2 text-xs font-semibold ${
                        pump === val
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recovery */}
              <div>
                <p className="text-xs font-medium text-zinc-300">Свежесть / восстановление</p>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {[
                    [1, 'Тяжело'],
                    [2, 'Нормально'],
                    [3, 'Бодро'],
                  ].map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setRecovery(val as RatingLevel)}
                      className={`rounded-xl border py-2 text-xs font-semibold ${
                        recovery === val
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Discomfort / Pain */}
              <div>
                <p className="text-xs font-medium text-zinc-300">Дискомфорт / боль</p>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(
                    [
                      ['ok', 'Норм'],
                      ['mild', 'Дискомфорт'],
                      ['pain', 'Боль'],
                    ] as [DiscomfortLevel, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDiscomfortStatus(val)}
                      className={`rounded-xl border py-2 text-xs font-semibold ${
                        discomfortStatus === val
                          ? val === 'ok'
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                            : 'border-red-500 bg-red-500/20 text-red-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {discomfortStatus !== 'ok' && (
                <div>
                  <p className="text-xs font-medium text-red-300">
                    В каких упражнениях? (автозаменим в след. цикле)
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {activeExercises.map((ex) => {
                      const active = painIds.includes(ex.id);
                      return (
                        <button
                          key={ex.id}
                          type="button"
                          onClick={() => togglePainExercise(ex.id)}
                          className={`rounded-lg border px-2 py-1 text-[11px] ${
                            active
                              ? 'border-red-500 bg-red-500/25 text-red-200'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                          }`}
                        >
                          {ex.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={finalizeWorkout}
                className="w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-zinc-950"
              >
                Сохранить тренировку
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
