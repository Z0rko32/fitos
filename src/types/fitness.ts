export type SafetyTag = 'knee_cap_55kg' | 'low_iap_safe' | 'core_monitor_scar';

export interface ExerciseAlternative {
  id: string;
  name: string;
  cue?: string;
  muscleGroup: string;
  safetyTags?: SafetyTag[];
  maxWeightKg?: number;
}

export interface ExerciseTemplate {
  id: string;
  name: string;
  muscleGroup: string;
  sets: number;
  repMin: number;
  repMax: number;
  isMaxEffort?: boolean;
  isPerSide?: boolean;
  supersetGroup?: string;
  restSeconds: number;
  cue?: string;
  maxWeightKg?: number;
  safetyTags?: SafetyTag[];
  alternatives: ExerciseAlternative[];
}

export interface WorkoutDayTemplate {
  id: string;
  name: string;
  shortName: string;
  estimatedMinutes: number;
  trainsBack: boolean;
  description: string;
  exercises: ExerciseTemplate[];
}

export interface ProgramPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  daysPerWeek: number;
  mesocycleWeeks: number;
  days: WorkoutDayTemplate[];
}

export interface SetLog {
  setNumber: number;
  weightKg: number;
  reps: number;
  rirTarget: number;
  completed: boolean;
  completedAt?: string;
}

export interface ExerciseLog {
  exerciseId: string;
  exerciseName: string;
  muscleGroup: string;
  sets: SetLog[];
  repMin: number;
  repMax: number;
  maxWeightKg?: number;
  isMaxEffort?: boolean;
  progressionStatus?: ProgressionStatus;
  swappedFromId?: string;
}

export type RatingLevel = 1 | 2 | 3;
export type DiscomfortLevel = 'ok' | 'mild' | 'pain';

export interface SessionFeedback {
  pump: RatingLevel;
  recovery: RatingLevel;
  kneeStatus: DiscomfortLevel;
  scarStatus: DiscomfortLevel;
  painExerciseIds: string[];
  notes?: string;
}

export interface WorkoutSession {
  id?: number;
  date: string; // YYYY-MM-DD
  startedAt: string;
  finishedAt: string;
  durationMinutes: number;
  programId: string;
  dayId: string;
  dayName: string;
  mesocycleNumber: number;
  weekNumber: number;
  isDeload: boolean;
  trainsBack: boolean;
  exercises: ExerciseLog[];
  totalVolumeKg: number;
  estimatedKcal: number;
  personalRecords: number;
  feedback?: SessionFeedback;
}

export type EveningRoutineType = 'rest' | 'hang' | 'roller' | 'forbidden';

export interface DailyRoutineLog {
  date: string; // YYYY-MM-DD (PK)
  vacuumSets: boolean[]; // 5 sets
  vacuumBestSec: number;
  gyroballSessions: number; // 0..2
  eveningType: EveningRoutineType;
  eveningSetsDone: number; // 0..3
  hangBestSec: number;
  tomorrowTrainsBack: boolean;
  supplementsDone: Record<string, boolean>;
}

export interface SupplementItem {
  id: string;
  name: string;
  dosage: string;
  timing: string;
  active: boolean;
}

export interface EnabledRoutines {
  vacuum: boolean;
  gyroball: boolean;
  forearms: boolean;
}

export interface AppSettings {
  id: 'singleton';
  activeProgramId: string;
  mesocycleNumber: number;
  currentWeek: number; // 1..6 (6 = deload)
  bodyWeightKg: number;
  targetWeightMinKg: number;
  targetWeightMaxKg: number;
  targetBodyFatPct: string;
  enabledRoutines: EnabledRoutines;
  supplements: SupplementItem[];
  hideFinishedOptionalSupps: Record<string, boolean>;
  lastEveningRoutineType: 'hang' | 'roller';
  lastWorkoutDayIndex: number;
  restTimerDefaultSec: number;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
}

export type ProgressionStatus =
  | 'add_weight'
  | 'cap_reached'
  | 'pain_flag'
  | 'deload'
  | 'hold';

export interface ProgressionResult {
  status: ProgressionStatus;
  message: string;
}

export interface RirPrescription {
  rir: number;
  label: string;
  phase: string;
  isDeload: boolean;
  recommendedSets: number;
  weightMultiplier: number;
}

export type MealSource = 'photo' | 'voice' | 'barcode' | 'template' | 'manual';

export interface MacroPer100g {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface MealItem {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  per100g?: MacroPer100g;
}

export interface MealLog {
  id?: number;
  date: string; // YYYY-MM-DD
  createdAt: string;
  title: string;
  source: MealSource;
  items: MealItem[];
  totalKcal: number;
  totalProtein: number;
  totalFat: number;
  totalCarbs: number;
  confidence?: 'low' | 'medium' | 'high';
}

export interface FoodCacheItem {
  id: string;
  name: string;
  barcode?: string;
  defaultGrams: number;
  kcalPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  isTemplate: boolean;
  updatedAt: string;
}

export type NutritionGoalMode = 'recomp' | 'cut' | 'maintain' | 'bulk';

export interface NutritionTarget {
  date: string; // YYYY-MM-DD (PK)
  goalMode: NutritionGoalMode;
  targetKcal: number;
  targetProtein: number;
  targetFat: number;
  targetCarbs: number;
  estimatedTdee: number;
  trendWeightKg?: number;
}

export interface WeightLog {
  date: string; // YYYY-MM-DD (PK)
  weightKg: number;
  createdAt: string;
}

