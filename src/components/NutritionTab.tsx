import { Camera, Mic, Barcode, Sparkles, Scale, Coffee } from 'lucide-react';
import type { AppSettings } from '../types/fitness';

interface NutritionTabProps {
  settings: AppSettings;
}

const PLANNED_FEATURES = [
  {
    icon: Camera,
    title: 'Фото тарелки + уточнение',
    desc: 'Gemini 4 Hydrogen / 3.8 Flash распознаёт блюда и задаёт 1 уточняющий вопрос (соус, масло, граммовка).',
  },
  {
    icon: Mic,
    title: 'Голосовой ввод',
    desc: '«4 дольки шоколада», «горсть крекеров» или «творог 200 г с Teos» — сам переводит в граммы и КБЖУ.',
  },
  {
    icon: Barcode,
    title: 'Штрих-код и этикетка',
    desc: 'База Open Food Facts + фолбэк на фото этикетки, если продукта нет в каталоге.',
  },
  {
    icon: Scale,
    title: 'Адаптивный TDEE как в MacroFactor',
    desc: 'Не верит статичным формулам — раз в неделю корректирует норму по тренду веса с Huawei Scale 3 Pro.',
  },
];

export function NutritionTab({ settings }: NutritionTabProps) {
  return (
    <div className="space-y-4 px-4 pt-5 pb-safe">
      <header>
        <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
          Релиз 2 · Скоро
        </p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-zinc-50">
          Питание
        </h1>
      </header>

      {/* Target Card */}
      <section className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-zinc-900 to-zinc-900 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-emerald-300">Целевая форма</p>
            <p className="mt-1 text-2xl font-bold text-zinc-50 tabular-nums">
              {settings.targetWeightMinKg}–{settings.targetWeightMaxKg} кг
            </p>
            <p className="text-xs text-zinc-400">
              Ориентир жира: {settings.targetBodyFatPct} · Текущий вес:{' '}
              {settings.bodyWeightKg} кг
            </p>
          </div>
          <Sparkles className="h-8 w-8 text-emerald-400/80" />
        </div>
      </section>

      {/* Quick rule reminder */}
      <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
        <div className="flex items-start gap-3">
          <Coffee className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold text-amber-200">
              Скрытый микродефицит
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
              Сахар в чае и кофе → сахарозаменитель. Простое правило, которое без
              голода убирает 150–250 лишних ккал каждый день.
            </p>
          </div>
        </div>
      </section>

      {/* Release 2 roadmap */}
      <section className="space-y-2.5">
        <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Что войдёт в Релиз 2
        </h2>
        {PLANNED_FEATURES.map(({ icon: Icon, title, desc }) => (
          <div
            key={title}
            className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-800 text-emerald-400">
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{desc}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
