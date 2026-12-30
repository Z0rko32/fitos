import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, initDefaultSettings, initNutritionDefaults } from './db/database';
import { BUILTIN_PROGRAMS, UPPER_LOWER_FULL_55 } from './data/programs';
import { getTodayIsoDate } from './engine/trainingEngine';
import { BottomNav, type TabId } from './components/BottomNav';
import { TodayTab } from './components/TodayTab';
import { GymTab } from './components/GymTab';
import { NutritionTab } from './components/NutritionTab';
import { ProgressTab } from './components/ProgressTab';

const ACTIVE_WORKOUT_DRAFT_KEY = 'fitos_active_workout_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    try {
      return localStorage.getItem(ACTIVE_WORKOUT_DRAFT_KEY) ? 'gym' : 'today';
    } catch {
      return 'today';
    }
  });
  const [gymDayIndex, setGymDayIndex] = useState<number | undefined>(undefined);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void initDefaultSettings()
      .then((s) => initNutritionDefaults(db, s.bodyWeightKg))
      .then(() => setReady(true));
  }, []);

  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const sessions = useLiveQuery(() => db.sessions.toArray(), []) ?? [];
  const customPrograms = useLiveQuery(() => db.customPrograms.toArray(), []) ?? [];
  const allRoutines = useLiveQuery(() => db.routines.toArray(), []) ?? [];
  const mealLogs = useLiveQuery(() => db.mealLogs.toArray(), []) ?? [];
  const foodCache = useLiveQuery(() => db.foodCache.toArray(), []) ?? [];
  const nutritionTargets = useLiveQuery(() => db.nutritionTargets.toArray(), []) ?? [];
  const weightLogs = useLiveQuery(() => db.weightLogs.toArray(), []) ?? [];
  const today = getTodayIsoDate();
  const todayRoutine = allRoutines.find((r) => r.date === today);

  if (!ready || !settings) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-400">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-zinc-800 border-t-emerald-500" />
          <p className="mt-3 text-xs tracking-wide">Загружаю FitOS…</p>
        </div>
      </div>
    );
  }

  const allPrograms = [...BUILTIN_PROGRAMS, ...customPrograms];
  const program =
    allPrograms.find((p) => p.id === settings.activeProgramId) ?? UPPER_LOWER_FULL_55;

  const todaySession = [...sessions]
    .filter((s) => s.date === today)
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))[0];

  function handleGoToGym(dayIdx: number) {
    setGymDayIndex(dayIdx);
    setActiveTab('gym');
  }

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-zinc-950 text-zinc-100">
      <main className="mx-auto min-h-screen w-full max-w-md overflow-x-clip">
        {activeTab === 'today' && (
          <TodayTab
            settings={settings}
            program={program}
            todayRoutine={todayRoutine}
            recentRoutines={allRoutines}
            todaySession={todaySession}
            onGoToGym={handleGoToGym}
          />
        )}
        {activeTab === 'gym' && (
          <GymTab
            settings={settings}
            program={program}
            sessions={sessions}
            initialDayIndex={gymDayIndex}
            onWorkoutSaved={() => {}}
          />
        )}
        {activeTab === 'nutrition' && (
          <NutritionTab
            settings={settings}
            mealLogs={mealLogs}
            foodCache={foodCache}
            nutritionTargets={nutritionTargets}
            weightLogs={weightLogs}
          />
        )}
        {activeTab === 'progress' && (
          <ProgressTab
            settings={settings}
            program={program}
            sessions={sessions}
            weightLogs={weightLogs}
          />
        )}
      </main>
      <BottomNav active={activeTab} onChange={setActiveTab} />
    </div>
  );
}
