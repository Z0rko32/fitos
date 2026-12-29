import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronUp,
  Play,
  Pause,
  Plus,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Sparkles,
  Sun,
  Laptop,
  Moon,
  Pill,
  ArrowRight,
  LifeBuoy,
  Trash2,
  X,
  ArrowLeft,
} from 'lucide-react';
import { db } from '../db/database';
import {
  formatTimer,
  getEveningRoutineForDay,
  getTargetRirForWeek,
  getTodayIsoDate,
} from '../engine/trainingEngine';
import type {
  AppSettings,
  DailyRoutineLog,
  EnabledRoutines,
  ProgramPreset,
  SupplementItem,
  WorkoutSession,
} from '../types/fitness';

interface TodayTabProps {
  settings: AppSettings;
  program: ProgramPreset;
  todayRoutine?: DailyRoutineLog;
  recentRoutines: DailyRoutineLog[];
  todaySession?: WorkoutSession;
  onGoToGym: (dayIndex: number) => void;
}

const WEEKDAYS_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function buildLast7Days(todayIso: string): { iso: string; dayNum: string; weekday: string }[] {
  const [y, m, d] = todayIso.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  const out: { iso: string; dayNum: string; weekday: string }[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(base);
    dt.setDate(base.getDate() - offset);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    out.push({
      iso: `${yy}-${mm}-${dd}`,
      dayNum: dd,
      weekday: WEEKDAYS_SHORT[dt.getDay()],
    });
  }
  return out;
}

function makeEmptyRoutine(date: string, eveningType: DailyRoutineLog['eveningType'], tomorrowTrainsBack = false): DailyRoutineLog {
  return {
    date,
    vacuumSets: [false, false, false, false, false],
    vacuumBestSec: 0,
    gyroballSessions: 0,
    eveningType,
    eveningSetsDone: 0,
    hangBestSec: 0,
    tomorrowTrainsBack,
    supplementsDone: {},
  };
}

export function TodayTab({
  settings,
  program,
  todayRoutine,
  recentRoutines,
  todaySession,
  onGoToGym,
}: TodayTabProps) {
  const today = getTodayIsoDate();
  const nextDayIndex = (settings.lastWorkoutDayIndex + 1) % program.days.length;
  const nextDay = program.days[nextDayIndex];
  const weekInfo = getTargetRirForWeek(settings.currentWeek, 2, 3);

  const [tomorrowBack, setTomorrowBack] = useState<boolean>(
    todayRoutine?.tomorrowTrainsBack ?? false,
  );
  const [showDecomp, setShowDecomp] = useState(false);
  const [showRoutineModal, setShowRoutineModal] = useState(false);
  const [showSuppModal, setShowSuppModal] = useState(false);
  const [selectedSuppDate, setSelectedSuppDate] = useState<string>(today);

  // Add supplement form state
  const [newSuppName, setNewSuppName] = useState('');
  const [newSuppDosage, setNewSuppDosage] = useState('');
  const [newSuppTiming, setNewSuppTiming] = useState('');

  // Vacuum stopwatch
  const [vacRunning, setVacRunning] = useState(false);
  const [vacSeconds, setVacSeconds] = useState(0);

  // Hang stopwatch
  const [hangRunning, setHangRunning] = useState(false);
  const [hangSeconds, setHangSeconds] = useState(0);

  useEffect(() => {
    if (!vacRunning) return;
    const t = window.setInterval(() => setVacSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [vacRunning]);

  useEffect(() => {
    if (!hangRunning) return;
    const t = window.setInterval(() => setHangSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [hangRunning]);

  const eveningDecision = getEveningRoutineForDay({
    todayTrainsBack: todaySession?.trainsBack ?? false,
    tomorrowTrainsBack: tomorrowBack,
    lastEveningType: settings.lastEveningRoutineType,
  });

  const currentRoutine: DailyRoutineLog =
    todayRoutine ?? makeEmptyRoutine(today, eveningDecision.type, tomorrowBack);

  const routinesByDate = useMemo(() => {
    const map = new Map<string, DailyRoutineLog>();
    for (const r of recentRoutines) {
      map.set(r.date, r);
    }
    return map;
  }, [recentRoutines]);

  const last7Days = useMemo(() => buildLast7Days(today), [today]);

  const activeSupps = useMemo(
    () => settings.supplements.filter((s) => s.active),
    [settings.supplements],
  );
  const archivedSupps = useMemo(
    () => settings.supplements.filter((s) => !s.active),
    [settings.supplements],
  );

  const selectedDayRoutine =
    routinesByDate.get(selectedSuppDate) ??
    makeEmptyRoutine(selectedSuppDate, 'rest', false);

  const suppsDoneCount = activeSupps.filter(
    (s) => selectedDayRoutine.supplementsDone?.[s.id],
  ).length;

  async function saveRoutine(patch: Partial<DailyRoutineLog>) {
    const next: DailyRoutineLog = {
      ...currentRoutine,
      ...patch,
      date: today,
      eveningType: eveningDecision.type,
    };
    await db.routines.put(next);
  }

  async function toggleRoutineModule(key: keyof EnabledRoutines) {
    await db.settings.update('singleton', {
      enabledRoutines: {
        ...settings.enabledRoutines,
        [key]: !settings.enabledRoutines[key],
      },
    });
  }

  async function toggleVacuumSet(idx: number) {
    const nextSets = [...currentRoutine.vacuumSets];
    nextSets[idx] = !nextSets[idx];
    const best = Math.max(currentRoutine.vacuumBestSec, vacSeconds);
    await saveRoutine({ vacuumSets: nextSets, vacuumBestSec: best });
  }

  async function stopVacuumAndSave() {
    setVacRunning(false);
    if (vacSeconds > currentRoutine.vacuumBestSec) {
      await saveRoutine({ vacuumBestSec: vacSeconds });
    }
  }

  async function stopHangAndSave() {
    setHangRunning(false);
    if (hangSeconds > currentRoutine.hangBestSec) {
      await saveRoutine({ hangBestSec: hangSeconds });
    }
  }

  async function toggleEveningSet(idx: number) {
    const nextCount = currentRoutine.eveningSetsDone === idx + 1 ? idx : idx + 1;
    await saveRoutine({ eveningSetsDone: nextCount });
    if (
      nextCount === eveningDecision.sets &&
      (eveningDecision.type === 'hang' || eveningDecision.type === 'roller')
    ) {
      await db.settings.update('singleton', {
        lastEveningRoutineType: eveningDecision.type,
      });
    }
  }

  async function toggleTomorrowBack() {
    const val = !tomorrowBack;
    setTomorrowBack(val);
    await saveRoutine({ tomorrowTrainsBack: val });
  }

  async function toggleSupplementForSelectedDate(suppId: string) {
    const existing =
      routinesByDate.get(selectedSuppDate) ??
      makeEmptyRoutine(selectedSuppDate, selectedSuppDate === today ? eveningDecision.type : 'rest', false);

    const next: DailyRoutineLog = {
      ...existing,
      date: selectedSuppDate,
      supplementsDone: {
        ...existing.supplementsDone,
        [suppId]: !existing.supplementsDone?.[suppId],
      },
    };
    await db.routines.put(next);
  }

  async function handleAddSupplement(e: React.FormEvent) {
    e.preventDefault();
    const name = newSuppName.trim();
    if (!name) return;
    const item: SupplementItem = {
      id: `supp_${Date.now()}`,
      name,
      dosage: newSuppDosage.trim() || '1 порция',
      timing: newSuppTiming.trim() || 'ежедневно',
      active: true,
    };
    await db.settings.update('singleton', {
      supplements: [...settings.supplements, item],
    });
    setNewSuppName('');
    setNewSuppDosage('');
    setNewSuppTiming('');
  }

  async function handleToggleSuppArchive(suppId: string) {
    await db.settings.update('singleton', {
      supplements: settings.supplements.map((s) =>
        s.id === suppId ? { ...s, active: !s.active } : s,
      ),
    });
  }

  async function handleDeleteSupplement(suppId: string) {
    await db.settings.update('singleton', {
      supplements: settings.supplements.filter((s) => s.id !== suppId),
    });
  }

  const vacuumDoneCount = currentRoutine.vacuumSets.filter(Boolean).length;
  const anyRoutineEnabled =
    settings.enabledRoutines.vacuum ||
    settings.enabledRoutines.gyroball ||
    settings.enabledRoutines.forearms;

  return (
    <div className="w-full space-y-4 overflow-x-clip px-4 pt-5 pb-safe">
      {/* Header */}
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            Мезоцикл #{settings.mesocycleNumber} · Неделя {settings.currentWeek}/6
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-50">
            Сегодня
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium ${
              weekInfo.isDeload
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            {weekInfo.phase}
          </span>
          <button
            type="button"
            onClick={() => setShowRoutineModal(true)}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100"
            aria-label="Настроить рутину"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Next Workout CTA */}
      <button
        type="button"
        onClick={() => onGoToGym(nextDayIndex)}
        className="w-full rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-zinc-900 to-zinc-900 p-4 text-left transition active:scale-[0.99]"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-emerald-300">
              {todaySession ? 'Отлично поработал сегодня ✓' : 'Следующая тренировка'}
            </p>
            <p className="mt-1 truncate text-lg font-semibold text-zinc-50">
              {todaySession ? todaySession.dayName : nextDay.name}
            </p>
            <p className="mt-0.5 text-xs text-zinc-400">
              {todaySession
                ? `${todaySession.durationMinutes} мин · ${todaySession.totalVolumeKg.toLocaleString('ru-RU')} кг · ~${todaySession.estimatedKcal} ккал`
                : `~${nextDay.estimatedMinutes} мин · ${nextDay.exercises.length} упр. · ${weekInfo.label}`}
            </p>
          </div>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-zinc-950">
            <ArrowRight className="h-5 w-5" />
          </div>
        </div>
      </button>

      {/* Morning Vacuum (toggleable, OFF by default) */}
      {settings.enabledRoutines.vacuum && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sun className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Утро · Вакуум живота
              </h2>
            </div>
            <span className="tabular-nums text-xs font-medium text-zinc-400">
              {vacuumDoneCount}/5
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            Натощак, цель — 25–30 сек.
            {currentRoutine.vacuumBestSec > 0 && (
              <span className="ml-1 text-emerald-400">
                Лучший: {currentRoutine.vacuumBestSec} сек
              </span>
            )}
          </p>

          <div className="mt-3 flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5">
            <div>
              <span className="tabular-nums text-2xl font-bold text-zinc-100">
                {formatTimer(vacSeconds)}
              </span>
              {vacSeconds >= 25 && (
                <span className="ml-2 text-xs font-semibold text-emerald-400">
                  Цель!
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (vacRunning ? stopVacuumAndSave() : setVacRunning(true))}
                className={`flex h-9 w-9 items-center justify-center rounded-lg transition ${
                  vacRunning ? 'bg-amber-500 text-zinc-950' : 'bg-emerald-500 text-zinc-950'
                }`}
                aria-label={vacRunning ? 'Пауза' : 'Старт'}
              >
                {vacRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setVacRunning(false);
                  setVacSeconds(0);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300"
                aria-label="Сброс"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-5 gap-2">
            {currentRoutine.vacuumSets.map((done, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => toggleVacuumSet(idx)}
                className={`flex h-10 items-center justify-center rounded-xl border text-xs font-semibold transition ${
                  done
                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                }`}
              >
                {done ? <Check className="h-4 w-4" /> : idx + 1}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Daytime Gyroball */}
      {settings.enabledRoutines.gyroball && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 shrink-0 text-sky-400" />
                <h2 className="text-sm font-semibold text-zinc-100">
                  День · Гиробол за компом
                </h2>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                1–2 сессии по 10–15 мин
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {[1, 2].map((n) => {
                const active = currentRoutine.gyroballSessions >= n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      saveRoutine({
                        gyroballSessions: currentRoutine.gyroballSessions === n ? n - 1 : n,
                      })
                    }
                    className={`flex h-10 w-10 items-center justify-center rounded-xl border text-xs font-bold transition ${
                      active
                        ? 'border-sky-500/60 bg-sky-500/20 text-sky-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-500'
                    }`}
                  >
                    {active ? <Check className="h-4 w-4" /> : `${n}`}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Evening Forearms & Grip */}
      {settings.enabledRoutines.forearms && (
        <section
          className={`rounded-2xl border p-4 ${
            eveningDecision.type === 'forbidden'
              ? 'border-red-500/50 bg-red-950/30'
              : eveningDecision.type === 'rest'
                ? 'border-zinc-800 bg-zinc-900/60'
                : 'border-violet-500/30 bg-zinc-900/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {eveningDecision.type === 'forbidden' ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
              ) : (
                <Moon className="h-4 w-4 shrink-0 text-violet-400" />
              )}
              <h2 className="truncate text-sm font-semibold text-zinc-100">
                Вечер · Предплечья и хват
              </h2>
            </div>
            <button
              type="button"
              onClick={toggleTomorrowBack}
              className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                tomorrowBack
                  ? 'border-red-500/60 bg-red-500/20 text-red-300'
                  : 'border-zinc-700 bg-zinc-800 text-zinc-300'
              }`}
            >
              {tomorrowBack ? 'Завтра спина ✓' : 'Завтра спина?'}
            </button>
          </div>

          <p
            className={`mt-2 text-sm font-semibold ${
              eveningDecision.type === 'forbidden' ? 'text-red-300' : 'text-zinc-100'
            }`}
          >
            {eveningDecision.title}
          </p>
          <p className="mt-1 text-xs text-zinc-400">{eveningDecision.subtitle}</p>

          {eveningDecision.type === 'hang' && (
            <div className="mt-3 flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
              <div>
                <span className="tabular-nums text-xl font-bold text-zinc-100">
                  {formatTimer(hangSeconds)}
                </span>
                {currentRoutine.hangBestSec > 0 && (
                  <span className="ml-2 text-xs text-violet-300">
                    Рекорд дня: {currentRoutine.hangBestSec} с
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    hangRunning ? stopHangAndSave() : setHangRunning(true)
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500 text-zinc-950"
                >
                  {hangRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHangRunning(false);
                    setHangSeconds(0);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {eveningDecision.sets > 0 && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[0, 1, 2].map((idx) => {
                const done = currentRoutine.eveningSetsDone > idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => toggleEveningSet(idx)}
                    className={`flex h-10 items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition ${
                      done
                        ? 'border-violet-500/60 bg-violet-500/20 text-violet-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                    }`}
                  >
                    {done ? <Check className="h-4 w-4" /> : `Подход ${idx + 1}`}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {!anyRoutineEnabled && (
        <button
          type="button"
          onClick={() => setShowRoutineModal(true)}
          className="w-full rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-4 py-3 text-center text-xs text-zinc-400"
        >
          Блоки домашней рутины выключены — нажми, чтобы настроить
        </button>
      )}

      {/* Supplements with 7-day calendar */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Pill className="h-4 w-4 shrink-0 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">Добавки</h2>
            <span className="tabular-nums text-xs text-zinc-400">
              {suppsDoneCount}/{activeSupps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowSuppModal(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200"
          >
            <Settings2 className="h-3 w-3" />
            Настроить
          </button>
        </div>

        {/* 7-day calendar strip */}
        <div className="mt-3 grid grid-cols-7 gap-1">
          {last7Days.map(({ iso, dayNum, weekday }) => {
            const log = routinesByDate.get(iso);
            const doneCount = activeSupps.filter(
              (s) => log?.supplementsDone?.[s.id],
            ).length;
            const isSelected = iso === selectedSuppDate;
            const isToday = iso === today;
            const dotColor =
              activeSupps.length > 0 && doneCount >= activeSupps.length
                ? 'bg-emerald-400'
                : doneCount > 0
                  ? 'bg-amber-400'
                  : 'bg-zinc-700';

            return (
              <button
                key={iso}
                type="button"
                onClick={() => setSelectedSuppDate(iso)}
                className={`flex flex-col items-center gap-1 rounded-xl border py-2 transition ${
                  isSelected
                    ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-200'
                    : 'border-zinc-800/80 bg-zinc-950/70 text-zinc-400'
                }`}
              >
                <span className="text-[10px] font-medium uppercase leading-none">
                  {weekday}
                </span>
                <span
                  className={`tabular-nums text-xs font-bold leading-none ${
                    isToday && !isSelected ? 'text-zinc-100' : ''
                  }`}
                >
                  {dayNum}
                </span>
                <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
              </button>
            );
          })}
        </div>

        {selectedSuppDate !== today && (
          <div className="mt-2.5 flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-400">
            <span>Просмотр/отметка за {selectedSuppDate}</span>
            <button
              type="button"
              onClick={() => setSelectedSuppDate(today)}
              className="inline-flex items-center gap-1 font-medium text-emerald-400"
            >
              <ArrowLeft className="h-3 w-3" />
              Сегодня
            </button>
          </div>
        )}

        {/* Clean tappable supplement rows */}
        <div className="mt-3 space-y-2">
          {activeSupps.length === 0 ? (
            <p className="py-2 text-center text-xs text-zinc-500">
              Список пуст — нажми «Настроить», чтобы добавить добавки.
            </p>
          ) : (
            activeSupps.map((supp) => {
              const done = !!selectedDayRoutine.supplementsDone?.[supp.id];
              return (
                <button
                  key={supp.id}
                  type="button"
                  onClick={() => toggleSupplementForSelectedDate(supp.id)}
                  className={`flex w-full min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    done
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-zinc-800 bg-zinc-950'
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                      done
                        ? 'border-emerald-400 bg-emerald-500 text-zinc-950'
                        : 'border-zinc-700 bg-zinc-900'
                    }`}
                  >
                    {done && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-medium ${
                        done ? 'text-emerald-200 line-through' : 'text-zinc-100'
                      }`}
                    >
                      {supp.name}
                    </p>
                    <p className="truncate text-[11px] text-zinc-400">
                      {supp.dosage} · {supp.timing}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Lumbar Decompression Tip */}
      <button
        type="button"
        onClick={() => setShowDecomp((v) => !v)}
        className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-left"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
            <LifeBuoy className="h-4 w-4 text-emerald-400" />
            Декомпрессия поясницы (если забита)
          </div>
          {showDecomp ? (
            <ChevronUp className="h-4 w-4 text-zinc-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-zinc-500" />
          )}
        </div>
        {showDecomp && (
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            На весу не висим: встань на стул под турником, сними вес с кистей и
            мягко вытягивай поясницу на выдохе 30–60 секунд.
          </p>
        )}
      </button>

      {/* Routine Modules Modal */}
      {showRoutineModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-50">Домашняя рутина</h3>
              <button
                type="button"
                onClick={() => setShowRoutineModal(false)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Включай только то, что реально делаешь сейчас.
            </p>
            <div className="mt-3 space-y-2">
              {(
                [
                  ['vacuum', 'Вакуум живота утром'],
                  ['gyroball', 'Гиробол днём за компом'],
                  ['forearms', 'Предплечья и хват вечером'],
                ] as [keyof EnabledRoutines, string][]
              ).map(([key, label]) => {
                const enabled = settings.enabledRoutines[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleRoutineModule(key)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition ${
                      enabled
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                    }`}
                  >
                    <span className="text-sm font-medium">{label}</span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        enabled
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {enabled ? 'Вкл' : 'Выкл'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Manage Supplements Modal */}
      {showSuppModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-50">Управление добавками</h3>
              <button
                type="button"
                onClick={() => setShowSuppModal(false)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Add form */}
            <form onSubmit={handleAddSupplement} className="mt-3 space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
              <p className="text-xs font-semibold text-zinc-300">Добавить свою</p>
              <input
                type="text"
                placeholder="Название (напр. Магний цитрат)"
                value={newSuppName}
                onChange={(e) => setNewSuppName(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Доза (напр. 400 мг)"
                  value={newSuppDosage}
                  onChange={(e) => setNewSuppDosage(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Когда (напр. до сна)"
                  value={newSuppTiming}
                  onChange={(e) => setNewSuppTiming(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500"
                />
              </div>
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 py-2 text-xs font-bold text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" />
                Добавить
              </button>
            </form>

            {/* Active list */}
            <div className="mt-4 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Активные ({activeSupps.length})
              </p>
              {activeSupps.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-100">{s.name}</p>
                    <p className="truncate text-[11px] text-zinc-400">
                      {s.dosage} · {s.timing}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleToggleSuppArchive(s.id)}
                      className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-amber-300"
                      title="В архив"
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSupplement(s.id)}
                      className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-red-400"
                      title="Удалить"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Archived list */}
            {archivedSupps.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  В архиве ({archivedSupps.length})
                </p>
                {archivedSupps.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/70 bg-zinc-950/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-zinc-400">{s.name}</p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {s.dosage} · {s.timing}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleSuppArchive(s.id)}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-emerald-400"
                        title="Вернуть"
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSupplement(s.id)}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-500 hover:text-red-400"
                        title="Удалить"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
