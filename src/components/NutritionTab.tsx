import { useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Square,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { db } from '../db/database';
import {
  calculateAdaptiveTDEE,
  calculateInitialRecompTargets,
  scaleMealItemByGrams,
  sumMealMacros,
} from '../engine/nutritionEngine';
import { getTodayIsoDate } from '../engine/trainingEngine';
import {
  analyzeFoodPhoto,
  analyzeFoodText,
  analyzeFoodVoice,
  analyzeNutritionLabelPhoto,
  blobToBase64,
  clearGeminiApiKey,
  compressImageToJpegBase64,
  GEMINI_MODELS,
  getGeminiApiKey,
  getGeminiModel,
  lookupOpenFoodFacts,
  refineFoodEstimate,
  setGeminiApiKey,
  setGeminiModel,
  type GeminiModelId,
  type GeminiNutritionDraft,
} from '../services/geminiNutrition';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import type {
  AppSettings,
  FoodCacheItem,
  MealItem,
  MealLog,
  MealSource,
  NutritionGoalMode,
  NutritionTarget,
  WeightLog,
} from '../types/fitness';

interface NutritionTabProps {
  settings: AppSettings;
  mealLogs: MealLog[];
  foodCache: FoodCacheItem[];
  nutritionTargets: NutritionTarget[];
  weightLogs: WeightLog[];
}

interface PendingConfirmation {
  source: MealSource;
  draft: GeminiNutritionDraft;
  barcode?: string;
  saveAsTemplate: boolean;
}

const GOAL_LABELS: Record<NutritionGoalMode, string> = {
  recomp: 'Рекомпозиция',
  cut: 'Похудение',
  maintain: 'Поддержание',
  bulk: 'Набор',
};

const SOURCE_LABELS: Record<MealSource, string> = {
  photo: 'Фото',
  voice: 'Голос',
  barcode: 'Штрих-код',
  template: 'Шаблон',
  manual: 'Ввод',
};

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function NutritionTab({
  settings,
  mealLogs,
  foodCache,
  nutritionTargets,
  weightLogs,
}: NutritionTabProps) {
  const today = getTodayIsoDate();
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Modals / panels
  const [showSettings, setShowSettings] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const [clarifyAnswer, setClarifyAnswer] = useState('');
  const [textInput, setTextInput] = useState('');

  // BYOK Gemini settings form
  const [apiKeyInput, setApiKeyInput] = useState(() => getGeminiApiKey());
  const [modelInput, setModelInput] = useState<GeminiModelId>(() => getGeminiModel());

  // MediaRecorder state
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Hidden file inputs
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const labelInputRef = useRef<HTMLInputElement | null>(null);

  const latestTarget = useMemo(() => {
    if (nutritionTargets.length === 0) {
      return {
        date: today,
        ...calculateInitialRecompTargets(settings.bodyWeightKg, 181, 20, 'recomp'),
      };
    }
    return [...nutritionTargets].sort((a, b) => b.date.localeCompare(a.date))[0];
  }, [nutritionTargets, settings.bodyWeightKg, today]);

  const dayMeals = useMemo(
    () =>
      mealLogs
        .filter((m) => m.date === selectedDate)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [mealLogs, selectedDate],
  );

  const dayTotals = useMemo(() => {
    let kcal = 0;
    let protein = 0;
    let fat = 0;
    let carbs = 0;
    for (const m of dayMeals) {
      kcal += m.totalKcal;
      protein += m.totalProtein;
      fat += m.totalFat;
      carbs += m.totalCarbs;
    }
    return {
      kcal: Math.round(kcal),
      protein: Math.round(protein * 10) / 10,
      fat: Math.round(fat * 10) / 10,
      carbs: Math.round(carbs * 10) / 10,
    };
  }, [dayMeals]);

  const tdeeCheck = useMemo(
    () =>
      calculateAdaptiveTDEE({
        weightLogs,
        mealLogs,
        currentTargetKcal: latestTarget.targetKcal,
        bodyWeightKg: settings.bodyWeightKg,
        goalMode: latestTarget.goalMode,
      }),
    [weightLogs, mealLogs, latestTarget.targetKcal, latestTarget.goalMode, settings.bodyWeightKg],
  );

  const templates = useMemo(
    () => foodCache.filter((f) => f.isTemplate),
    [foodCache],
  );

  const hasApiKey = getGeminiApiKey().length > 0;

  function showToast(msg: string) {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 2800);
  }

  function openPendingDraft(source: MealSource, draft: GeminiNutritionDraft, barcode?: string) {
    setClarifyAnswer('');
    setPending({ source, draft, barcode, saveAsTemplate: false });
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>, isLabel = false) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorBanner(null);
    setBusyMessage(isLabel ? 'Читаю этикетку…' : 'Распознаю блюдо по фото…');
    try {
      const { base64, mimeType } = await compressImageToJpegBase64(file);
      const draft = isLabel
        ? await analyzeNutritionLabelPhoto(base64, mimeType)
        : await analyzeFoodPhoto(base64, mimeType);
      openPendingDraft(isLabel ? 'barcode' : 'photo', draft);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка анализа фото');
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleToggleVoice() {
    setErrorBanner(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorBanner('Запись аудио не поддерживается в этом браузере');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = preferredType
        ? new MediaRecorder(stream, { mimeType: preferredType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) {
          setErrorBanner('Запись слишком короткая, попробуй ещё раз');
          return;
        }
        setBusyMessage('Расшифровываю голос…');
        try {
          const base64 = await blobToBase64(blob);
          const draft = await analyzeFoodVoice(base64, blob.type || 'audio/webm');
          openPendingDraft('voice', draft);
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Ошибка распознавания голоса');
        } finally {
          setBusyMessage(null);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setErrorBanner('Нет доступа к микрофону');
    }
  }

  async function handleBarcodeDetected(barcode: string) {
    setShowScanner(false);
    setErrorBanner(null);
    setBusyMessage(`Ищу ${barcode}…`);
    try {
      const cached = await db.foodCache.where('barcode').equals(barcode).first();
      if (cached) {
        openPendingDraft(
          'barcode',
          {
            title: cached.name,
            confidence: 'high',
            items: [
              scaleMealItemByGrams(
                {
                  name: cached.name,
                  grams: 100,
                  kcal: cached.kcalPer100g,
                  protein: cached.proteinPer100g,
                  fat: cached.fatPer100g,
                  carbs: cached.carbsPer100g,
                  per100g: {
                    kcal: cached.kcalPer100g,
                    protein: cached.proteinPer100g,
                    fat: cached.fatPer100g,
                    carbs: cached.carbsPer100g,
                  },
                },
                cached.defaultGrams,
              ),
            ],
          },
          barcode,
        );
        return;
      }

      const found = await lookupOpenFoodFacts(barcode);
      if (found) {
        await db.foodCache.put(found);
        openPendingDraft(
          'barcode',
          {
            title: found.name,
            confidence: 'high',
            items: [
              {
                name: found.name,
                grams: found.defaultGrams,
                kcal: found.kcalPer100g,
                protein: found.proteinPer100g,
                fat: found.fatPer100g,
                carbs: found.carbsPer100g,
                per100g: {
                  kcal: found.kcalPer100g,
                  protein: found.proteinPer100g,
                  fat: found.fatPer100g,
                  carbs: found.carbsPer100g,
                },
              },
            ],
          },
          barcode,
        );
        return;
      }

      setErrorBanner('Продукт не найден в Open Food Facts — сфоткай этикетку.');
    } catch {
      setErrorBanner('Ошибка поиска по штрих-коду — проверь сеть или сфоткай этикетку.');
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleTextAnalyze(e: React.FormEvent) {
    e.preventDefault();
    const query = textInput.trim();
    if (!query) return;
    setErrorBanner(null);
    setBusyMessage('Оцениваю КБЖУ…');
    try {
      const draft = await analyzeFoodText(query);
      setTextInput('');
      setShowTemplates(false);
      openPendingDraft('manual', draft);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка оценки текста');
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleAddTemplate(tpl: FoodCacheItem) {
    const item = scaleMealItemByGrams(
      {
        name: tpl.name,
        grams: 100,
        kcal: tpl.kcalPer100g,
        protein: tpl.proteinPer100g,
        fat: tpl.fatPer100g,
        carbs: tpl.carbsPer100g,
        per100g: {
          kcal: tpl.kcalPer100g,
          protein: tpl.proteinPer100g,
          fat: tpl.fatPer100g,
          carbs: tpl.carbsPer100g,
        },
      },
      tpl.defaultGrams,
    );
    const totals = sumMealMacros([item]);
    await db.mealLogs.add({
      date: selectedDate,
      createdAt: new Date().toISOString(),
      title: tpl.name,
      source: 'template',
      items: [item],
      ...totals,
      confidence: 'high',
    });
    setShowTemplates(false);
    showToast(`Добавлено: ${tpl.name}`);
  }

  async function handleCopyYesterday() {
    const prevDate = shiftIsoDate(selectedDate, -1);
    const prevMeals = mealLogs.filter((m) => m.date === prevDate);
    if (prevMeals.length === 0) {
      showToast('За вчера нет записей');
      return;
    }
    const nowIso = new Date().toISOString();
    await db.mealLogs.bulkAdd(
      prevMeals.map((m) => ({
        date: selectedDate,
        createdAt: nowIso,
        title: m.title,
        source: m.source,
        items: m.items,
        totalKcal: m.totalKcal,
        totalProtein: m.totalProtein,
        totalFat: m.totalFat,
        totalCarbs: m.totalCarbs,
        confidence: m.confidence,
      })),
    );
    setShowTemplates(false);
    showToast(`Скопировано блюд: ${prevMeals.length}`);
  }

  async function handleRefineWithAi() {
    if (!pending || !clarifyAnswer.trim()) return;
    setBusyMessage('Пересчитываю с учётом ответа…');
    try {
      const refined = await refineFoodEstimate(pending.draft, clarifyAnswer.trim());
      setClarifyAnswer('');
      setPending({ ...pending, draft: refined });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка уточнения');
    } finally {
      setBusyMessage(null);
    }
  }

  function updatePendingItemGrams(idx: number, grams: number) {
    if (!pending) return;
    const nextItems: MealItem[] = pending.draft.items.map((item, i) =>
      i === idx ? scaleMealItemByGrams(item, grams) : item,
    );
    setPending({
      ...pending,
      draft: { ...pending.draft, items: nextItems },
    });
  }

  async function handleConfirmSave() {
    if (!pending) return;
    const totals = sumMealMacros(pending.draft.items);
    await db.mealLogs.add({
      date: selectedDate,
      createdAt: new Date().toISOString(),
      title: pending.draft.title,
      source: pending.source,
      items: pending.draft.items,
      ...totals,
      confidence: pending.draft.confidence,
    });

    if (pending.saveAsTemplate && pending.draft.items.length > 0) {
      const totalGrams = Math.max(
        1,
        pending.draft.items.reduce((s, it) => s + it.grams, 0),
      );
      await db.foodCache.put({
        id: `tpl_${Date.now()}`,
        name: pending.draft.title,
        barcode: pending.barcode,
        defaultGrams: totalGrams,
        kcalPer100g: Math.round((totals.totalKcal / totalGrams) * 100),
        proteinPer100g: Math.round((totals.totalProtein / totalGrams) * 1000) / 10,
        fatPer100g: Math.round((totals.totalFat / totalGrams) * 1000) / 10,
        carbsPer100g: Math.round((totals.totalCarbs / totalGrams) * 1000) / 10,
        isTemplate: true,
        updatedAt: new Date().toISOString(),
      });
    }

    setPending(null);
    showToast('Приём пищи записан');
  }

  async function handleApplyAdaptiveTdee() {
    if (!tdeeCheck.ready || !tdeeCheck.recommendedKcal || !tdeeCheck.estimatedTdee) return;
    const protein = Math.round(settings.bodyWeightKg * 2.1);
    const fat = Math.round(settings.bodyWeightKg * 0.95);
    const carbs = Math.max(80, Math.round((tdeeCheck.recommendedKcal - protein * 4 - fat * 9) / 4));
    await db.nutritionTargets.put({
      date: today,
      goalMode: latestTarget.goalMode,
      targetKcal: tdeeCheck.recommendedKcal,
      targetProtein: protein,
      targetFat: fat,
      targetCarbs: carbs,
      estimatedTdee: tdeeCheck.estimatedTdee,
      trendWeightKg: tdeeCheck.trendWeightKg,
    });
    showToast(`Норма обновлена: ${tdeeCheck.recommendedKcal} ккал`);
  }

  async function handleChangeGoalMode(mode: NutritionGoalMode) {
    const next = calculateInitialRecompTargets(settings.bodyWeightKg, 181, 20, mode);
    await db.nutritionTargets.put({
      date: today,
      ...next,
      trendWeightKg: tdeeCheck.trendWeightKg ?? settings.bodyWeightKg,
    });
    showToast(`Цель: ${GOAL_LABELS[mode]}`);
  }

  function handleSaveGeminiSettings(e: React.FormEvent) {
    e.preventDefault();
    setGeminiApiKey(apiKeyInput);
    setGeminiModel(modelInput);
    setShowSettings(false);
    showToast('Настройки Gemini сохранены');
  }

  async function handleDeleteMeal(id?: number) {
    if (id === undefined) return;
    await db.mealLogs.delete(id);
  }

  const kcalLeft = Math.max(0, latestTarget.targetKcal - dayTotals.kcal);
  const proteinLeft = Math.max(0, Math.round((latestTarget.targetProtein - dayTotals.protein) * 10) / 10);

  return (
    <div className="w-full space-y-4 overflow-x-clip px-4 pt-5 pb-safe">
      {/* Header */}
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            {GOAL_LABELS[latestTarget.goalMode]} · {latestTarget.targetKcal} ккал
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-50">
            Питание
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            setApiKeyInput(getGeminiApiKey());
            setModelInput(getGeminiModel());
            setShowSettings(true);
          }}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium ${
            hasApiKey
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
        >
          <Settings2 className="h-3.5 w-3.5" />
          {hasApiKey ? 'Gemini ок' : 'API ключ'}
        </button>
      </header>

      {/* Date switcher */}
      <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 px-2 py-1.5">
        <button
          type="button"
          onClick={() => setSelectedDate((d) => shiftIsoDate(d, -1))}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          aria-label="Предыдущий день"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-xs font-semibold text-zinc-200">
          {selectedDate === today ? `Сегодня (${selectedDate})` : selectedDate}
        </span>
        <button
          type="button"
          disabled={selectedDate >= today}
          onClick={() => setSelectedDate((d) => shiftIsoDate(d, 1))}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-30"
          aria-label="Следующий день"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {toastMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200">
          {toastMsg}
        </div>
      )}
      {errorBanner && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="shrink-0">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {busyMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-2.5 text-xs font-medium text-sky-200">
          <Loader2 className="h-4 w-4 animate-spin" />
          {busyMessage}
        </div>
      )}

      {/* Daily Macros Card */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <span className="tabular-nums text-3xl font-bold text-zinc-50">
              {dayTotals.kcal}
            </span>
            <span className="ml-1.5 text-xs text-zinc-400">
              / {latestTarget.targetKcal} ккал
            </span>
          </div>
          <span className="text-xs font-medium text-emerald-400">
            осталось {kcalLeft} · Б {proteinLeft} г
          </span>
        </div>

        <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full rounded-full transition-all ${
              dayTotals.kcal > latestTarget.targetKcal ? 'bg-amber-400' : 'bg-emerald-500'
            }`}
            style={{
              width: `${Math.min(100, Math.round((dayTotals.kcal / Math.max(1, latestTarget.targetKcal)) * 100))}%`,
            }}
          />
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-2">
          {(
            [
              ['Белки', dayTotals.protein, latestTarget.targetProtein, 'bg-rose-400'],
              ['Жиры', dayTotals.fat, latestTarget.targetFat, 'bg-amber-400'],
              ['Углев.', dayTotals.carbs, latestTarget.targetCarbs, 'bg-sky-400'],
            ] as [string, number, number, string][]
          ).map(([label, val, target, barClass]) => (
            <div key={label} className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                {label}
              </p>
              <p className="mt-0.5 tabular-nums text-xs font-bold text-zinc-100">
                {val}
                <span className="font-normal text-zinc-500">/{target}г</span>
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full ${barClass}`}
                  style={{ width: `${Math.min(100, Math.round((val / Math.max(1, target)) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 4 Quick Actions */}
      <section className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => photoInputRef.current?.click()}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 py-3 text-zinc-200 transition active:scale-[0.97]"
        >
          <Camera className="h-5 w-5 text-emerald-400" />
          <span className="text-[11px] font-medium">Фото</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleVoice()}
          className={`flex flex-col items-center gap-1.5 rounded-2xl border py-3 transition active:scale-[0.97] ${
            recording
              ? 'border-red-500 bg-red-500/20 text-red-200'
              : 'border-zinc-800 bg-zinc-900/90 text-zinc-200'
          }`}
        >
          {recording ? (
            <Square className="h-5 w-5 fill-current text-red-400" />
          ) : (
            <Mic className="h-5 w-5 text-sky-400" />
          )}
          <span className="text-[11px] font-medium">{recording ? 'Стоп' : 'Голос'}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowScanner(true)}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 py-3 text-zinc-200 transition active:scale-[0.97]"
        >
          <Barcode className="h-5 w-5 text-violet-400" />
          <span className="text-[11px] font-medium">Штрих-код</span>
        </button>

        <button
          type="button"
          onClick={() => setShowTemplates((v) => !v)}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 py-3 text-zinc-200 transition active:scale-[0.97]"
        >
          <Utensils className="h-5 w-5 text-amber-400" />
          <span className="text-[11px] font-medium">Шаблоны</span>
        </button>

        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => void handlePhotoSelected(e, false)}
          className="hidden"
        />
        <input
          ref={labelInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => void handlePhotoSelected(e, true)}
          className="hidden"
        />
      </section>

      {/* Templates & quick text panel */}
      {showTemplates && (
        <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/90 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">Быстрое добавление</h2>
            <button
              type="button"
              onClick={() => void handleCopyYesterday()}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200"
            >
              <Copy className="h-3 w-3" />
              Вчера
            </button>
          </div>

          <form onSubmit={(e) => void handleTextAnalyze(e)} className="flex gap-2">
            <input
              type="text"
              placeholder="Напр.: 4 дольки шоколада"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-zinc-950"
              aria-label="Рассчитать"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>

          <div className="space-y-1.5">
            {templates.map((tpl) => {
              const estKcal = Math.round((tpl.kcalPer100g * tpl.defaultGrams) / 100);
              const estP = Math.round(((tpl.proteinPer100g * tpl.defaultGrams) / 100) * 10) / 10;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleAddTemplate(tpl)}
                  className="flex w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-left transition hover:border-emerald-500/40"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-zinc-100">{tpl.name}</p>
                    <p className="tabular-nums text-[11px] text-zinc-400">
                      {tpl.defaultGrams} г · {estKcal} ккал · Б {estP} г
                    </p>
                  </div>
                  <Plus className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Adaptive TDEE Check-in */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-200">
              Адаптивный TDEE
              {tdeeCheck.trendWeightKg !== undefined && (
                <span className="ml-1.5 tabular-nums text-emerald-400">
                  тренд {tdeeCheck.trendWeightKg} кг
                </span>
              )}
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {tdeeCheck.ready
                ? `Фактический расход ~${tdeeCheck.estimatedTdee} ккал (Δ ${tdeeCheck.weeklyDeltaKg} кг/нед) → советуем ${tdeeCheck.recommendedKcal} ккал`
                : tdeeCheck.reason}
            </p>
          </div>
          {tdeeCheck.ready && (
            <button
              type="button"
              onClick={() => void handleApplyAdaptiveTdee()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-2.5 py-2 text-[11px] font-bold text-zinc-950"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Применить
            </button>
          )}
        </div>
      </section>

      {/* Logged meals */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Приёмы пищи ({dayMeals.length})
        </h2>
        {dayMeals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-4 py-6 text-center text-xs text-zinc-500">
            Пока пусто. Нажми «Фото», «Голос», «Штрих-код» или «Шаблоны».
          </div>
        ) : (
          dayMeals.map((meal) => (
            <div
              key={meal.id}
              className="flex items-start justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-sm font-semibold text-zinc-100">{meal.title}</p>
                  <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-medium uppercase text-zinc-400">
                    {SOURCE_LABELS[meal.source]}
                  </span>
                </div>
                <p className="mt-0.5 tabular-nums text-[11px] text-zinc-400">
                  {meal.totalKcal} ккал · Б {meal.totalProtein} · Ж {meal.totalFat} · У {meal.totalCarbs}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteMeal(meal.id)}
                className="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-red-400"
                aria-label="Удалить приём"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))
        )}
      </section>

      {/* Barcode scanner modal */}
      {showScanner && (
        <BarcodeScannerModal
          onDetected={(code) => void handleBarcodeDetected(code)}
          onFallbackLabelPhoto={() => {
            setShowScanner(false);
            labelInputRef.current?.click();
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* Confirmation modal */}
      {pending && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-4">
          <div className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  {SOURCE_LABELS[pending.source]} · точность: {pending.draft.confidence}
                </p>
                <h3 className="truncate text-base font-bold text-zinc-50">
                  {pending.draft.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPending(null)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Totals preview */}
            {(() => {
              const t = sumMealMacros(pending.draft.items);
              return (
                <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 text-center">
                  <div>
                    <p className="tabular-nums text-sm font-bold text-zinc-50">{t.totalKcal}</p>
                    <p className="text-[10px] text-zinc-500">ккал</p>
                  </div>
                  <div>
                    <p className="tabular-nums text-sm font-bold text-rose-300">{t.totalProtein}</p>
                    <p className="text-[10px] text-zinc-500">белки</p>
                  </div>
                  <div>
                    <p className="tabular-nums text-sm font-bold text-amber-300">{t.totalFat}</p>
                    <p className="text-[10px] text-zinc-500">жиры</p>
                  </div>
                  <div>
                    <p className="tabular-nums text-sm font-bold text-sky-300">{t.totalCarbs}</p>
                    <p className="text-[10px] text-zinc-500">углев.</p>
                  </div>
                </div>
              );
            })()}

            {/* Editable grams per item */}
            <div className="mt-3 space-y-2">
              {pending.draft.items.map((item, idx) => (
                <div
                  key={`${item.name}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-zinc-100">{item.name}</p>
                    <p className="tabular-nums text-[11px] text-zinc-400">
                      {item.kcal} ккал · Б {item.protein} · Ж {item.fat} · У {item.carbs}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <input
                      type="number"
                      inputMode="numeric"
                      value={item.grams}
                      onChange={(e) => updatePendingItemGrams(idx, Number(e.target.value))}
                      className="w-16 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-center tabular-nums text-xs font-bold text-zinc-100 outline-none focus:border-emerald-500"
                    />
                    <span className="text-[11px] text-zinc-500">г</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Clarifying question */}
            {pending.draft.clarifyingQuestion && (
              <div className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
                <p className="text-xs font-medium text-amber-200">
                  {pending.draft.clarifyingQuestion}
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    placeholder="Короткий ответ…"
                    value={clarifyAnswer}
                    onChange={(e) => setClarifyAnswer(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleRefineWithAi()}
                    className="shrink-0 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-zinc-950"
                  >
                    Уточнить
                  </button>
                </div>
              </div>
            )}

            <label className="mt-3 flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={pending.saveAsTemplate}
                onChange={(e) => setPending({ ...pending, saveAsTemplate: e.target.checked })}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              Сохранить в быстрые шаблоны
            </label>

            <button
              type="button"
              onClick={() => void handleConfirmSave()}
              className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-zinc-950"
            >
              Записать
            </button>
          </div>
        </div>
      )}

      {/* BYOK Gemini Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-emerald-400" />
                <h3 className="text-base font-bold text-zinc-50">Настройки Gemini и цели</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGeminiSettings} className="mt-3 space-y-3">
              <div>
                <label className="text-xs text-zinc-400">
                  Gemini API Key (хранится только в localStorage этого телефона)
                </label>
                <input
                  type="password"
                  placeholder="AIza..."
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400">Модель</label>
                <select
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value as GeminiModelId)}
                  className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                >
                  {GEMINI_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <p className="text-xs text-zinc-400">Режим питания</p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {(Object.keys(GOAL_LABELS) as NutritionGoalMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void handleChangeGoalMode(mode)}
                      className={`rounded-xl border py-2 text-xs font-semibold ${
                        latestTarget.goalMode === mode
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {GOAL_LABELS[mode]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    clearGeminiApiKey();
                    setApiKeyInput('');
                    showToast('Ключ удалён с устройства');
                  }}
                  className="rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2.5 text-xs font-semibold text-zinc-300"
                >
                  Очистить ключ
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-zinc-950"
                >
                  Сохранить
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
