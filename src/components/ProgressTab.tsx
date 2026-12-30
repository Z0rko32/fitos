import { useRef, useState } from 'react';
import {
  Download,
  RefreshCw,
  Upload,
  Check,
  Sparkles,
  Scale,
  Bot,
  Cloud,
} from 'lucide-react';
import { db, exportAllDataJson, importAllDataJson } from '../db/database';
import { BUILTIN_PROGRAMS } from '../data/programs';
import { computeTrendWeight } from '../engine/nutritionEngine';
import { getTodayIsoDate, rotateMesocycleProgram } from '../engine/trainingEngine';
import type {
  AppSettings,
  ProgramPreset,
  WeightLog,
  WorkoutSession,
} from '../types/fitness';

interface ProgressTabProps {
  settings: AppSettings;
  program: ProgramPreset;
  sessions: WorkoutSession[];
  weightLogs: WeightLog[];
}

export function ProgressTab({
  settings,
  program,
  sessions,
  weightLogs,
}: ProgressTabProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [weightInput, setWeightInput] = useState(String(settings.bodyWeightKg));

  const recentSessions = [...sessions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8);

  const chartSessions = [...sessions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-10);

  const maxVol = Math.max(1000, ...chartSessions.map((s) => s.totalVolumeKg));

  function showToast(msg: string) {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg(null), 3000);
  }

  async function handleSelectProgram(programId: string) {
    await db.settings.update('singleton', {
      activeProgramId: programId,
      lastWorkoutDayIndex: -1,
    });
    showToast('Программа переключена');
  }

  async function handleRotateMesocycle() {
    const mesocycleSessions = sessions.filter(
      (s) => s.mesocycleNumber === settings.mesocycleNumber,
    );
    const rotated = rotateMesocycleProgram(program, mesocycleSessions);
    const nextMeso = settings.mesocycleNumber + 1;
    const customId = `${program.id.split('_m')[0]}_m${nextMeso}`;
    const savedProgram: ProgramPreset = {
      ...rotated,
      id: customId,
      name: `${program.shortName} · Мезоцикл #${nextMeso}`,
    };

    await db.customPrograms.put(savedProgram);
    await db.settings.update('singleton', {
      activeProgramId: customId,
      mesocycleNumber: nextMeso,
      currentWeek: 1,
      lastWorkoutDayIndex: -1,
    });
    showToast(`Запущен мезоцикл #${nextMeso} с автозаменами`);
  }

  async function handleSaveWeight() {
    const val = Number(weightInput);
    if (!Number.isFinite(val) || val < 35 || val > 200) return;
    const rounded = Math.round(val * 10) / 10;
    const today = getTodayIsoDate();
    await db.settings.update('singleton', { bodyWeightKg: rounded });
    await db.weightLogs.put({
      date: today,
      weightKg: rounded,
      createdAt: new Date().toISOString(),
    });
    showToast(`Вес записан: ${rounded} кг`);
  }

  const trendWeight = computeTrendWeight(weightLogs);
  const recentWeights = [...weightLogs]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);

  async function handleExport() {
    const json = await exportAllDataJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fitos-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Бэкап скачан');
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importAllDataJson(text);
      showToast('Бэкап восстановлен');
    } catch {
      showToast('Ошибка чтения файла');
    }
    e.target.value = '';
  }

  return (
    <div className="space-y-4 px-4 pt-5 pb-safe">
      <header>
        <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
          Мезоцикл #{settings.mesocycleNumber} · Неделя {settings.currentWeek}/6
        </p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-50">
          Прогресс
        </h1>
      </header>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Mesocycle Progress */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">Текущий мезоцикл</h2>
          <span className="tabular-nums text-xs text-emerald-400">
            {settings.currentWeek === 6 ? 'Разгрузка' : `Неделя ${settings.currentWeek}`}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-6 gap-1.5">
          {[1, 2, 3, 4, 5, 6].map((w) => {
            const active = w <= settings.currentWeek;
            const isDeload = w === 6;
            return (
              <div
                key={w}
                className={`flex h-8 items-center justify-center rounded-lg text-[11px] font-bold ${
                  active
                    ? isDeload
                      ? 'bg-sky-500 text-zinc-950'
                      : 'bg-emerald-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-500'
                }`}
              >
                {isDeload ? 'DL' : `Н${w}`}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={handleRotateMesocycle}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2.5 text-xs font-semibold text-emerald-300"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Завершить мезоцикл и обновить программу
        </button>
      </section>

      {/* Volume SVG Chart */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
        <h2 className="text-sm font-semibold text-zinc-100">Тоннаж тренировок (кг)</h2>
        {chartSessions.length === 0 ? (
          <p className="mt-3 text-xs text-zinc-500">
            Запиши первую тренировку во вкладке «Зал» — здесь появится график.
          </p>
        ) : (
          <div className="mt-3">
            <svg viewBox="0 0 320 110" className="h-28 w-full overflow-visible">
              {chartSessions.map((s, idx) => {
                const barWidth = Math.max(12, Math.floor(280 / chartSessions.length) - 6);
                const gap = 300 / chartSessions.length;
                const x = 10 + idx * gap;
                const h = Math.max(6, Math.round((s.totalVolumeKg / maxVol) * 80));
                const y = 90 - h;
                return (
                  <g key={s.id ?? idx}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={h}
                      rx={4}
                      fill={s.isDeload ? '#38bdf8' : '#10b981'}
                    />
                    <text
                      x={x + barWidth / 2}
                      y={104}
                      textAnchor="middle"
                      fill="#71717a"
                      fontSize="8"
                    >
                      {s.date.slice(5)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* Recent History */}
      {recentSessions.length > 0 && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
          <h2 className="text-sm font-semibold text-zinc-100">История</h2>
          <div className="mt-2.5 space-y-2">
            {recentSessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5"
              >
                <div>
                  <p className="text-xs font-semibold text-zinc-100">{s.dayName}</p>
                  <p className="text-[11px] text-zinc-500">
                    {s.date} · Н{s.weekNumber} · {s.durationMinutes} мин
                  </p>
                </div>
                <div className="text-right">
                  <p className="tabular-nums text-xs font-bold text-emerald-400">
                    {s.totalVolumeKg.toLocaleString('ru-RU')} кг
                  </p>
                  <p className="tabular-nums text-[10px] text-zinc-500">
                    ~{s.estimatedKcal} ккал
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Program Switcher */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
        <h2 className="text-sm font-semibold text-zinc-100">Программа тренировок</h2>
        <div className="mt-2.5 space-y-2">
          {BUILTIN_PROGRAMS.map((p) => {
            const active = settings.activeProgramId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectProgram(p.id)}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-emerald-500/60 bg-emerald-500/10'
                    : 'border-zinc-800 bg-zinc-950'
                }`}
              >
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-zinc-100">{p.name}</p>
                  {active && <Check className="h-4 w-4 text-emerald-400" />}
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">{p.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Settings & Backup */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-100">Настройки и бэкап</h2>
        <div className="flex items-center justify-between gap-2">
          <div>
            <label className="text-xs text-zinc-400">Вес сегодня (кг)</label>
            {trendWeight !== undefined && (
              <p className="text-[11px] text-emerald-400 tabular-nums">
                Тренд (EMA): {trendWeight} кг
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
              className="w-20 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-center tabular-nums text-sm text-zinc-100"
            />
            <button
              type="button"
              onClick={handleSaveWeight}
              className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-200"
            >
              Ок
            </button>
          </div>
        </div>

        {recentWeights.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {recentWeights.map((w) => (
              <span
                key={w.date}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[10px] tabular-nums text-zinc-400"
              >
                {w.date.slice(5)}: <strong className="text-zinc-200">{w.weightKg}</strong>
              </span>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 py-2.5 text-xs font-semibold text-zinc-100"
          >
            <Download className="h-3.5 w-3.5" />
            Экспорт JSON
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 py-2.5 text-xs font-semibold text-zinc-100"
          >
            <Upload className="h-3.5 w-3.5" />
            Импорт JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            onChange={handleImport}
            className="hidden"
          />
        </div>
      </section>

      {/* Roadmap */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          Дальше по плану (Релизы 3–4)
        </div>
        <div className="mt-2.5 space-y-2 text-xs text-zinc-400">
          <p className="flex items-center gap-2">
            <Scale className="h-3.5 w-3.5 text-sky-400" />
            Импорт скриншота из Huawei Health (Scale 3 Pro)
          </p>
          <p className="flex items-center gap-2">
            <Cloud className="h-3.5 w-3.5 text-emerald-400" />
            Бесплатное облако Supabase для синхронизации
          </p>
          <p className="flex items-center gap-2">
            <Bot className="h-3.5 w-3.5 text-violet-400" />
            AI-тренер с полным контекстом зала, еды и весов
          </p>
        </div>
      </section>
    </div>
  );
}
