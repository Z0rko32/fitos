import { CalendarCheck2, Dumbbell, Utensils, TrendingUp } from 'lucide-react';

export type TabId = 'today' | 'gym' | 'nutrition' | 'progress';

interface BottomNavProps {
  active: TabId;
  onChange: (tab: TabId) => void;
}

const ITEMS: { id: TabId; label: string; icon: typeof Dumbbell }[] = [
  { id: 'today', label: 'Сегодня', icon: CalendarCheck2 },
  { id: 'gym', label: 'Зал', icon: Dumbbell },
  { id: 'nutrition', label: 'Питание', icon: Utensils },
  { id: 'progress', label: 'Прогресс', icon: TrendingUp },
];

export function BottomNav({ active, onChange }: BottomNavProps) {
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 border-t border-zinc-800/90 bg-zinc-950/95 backdrop-blur-md nav-safe">
      <div className="mx-auto flex max-w-md items-center justify-around px-2 py-2">
        {ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 transition-colors ${
                isActive ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.4]' : 'stroke-[1.8]'}`} />
              <span className="text-[11px] font-medium leading-none">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
