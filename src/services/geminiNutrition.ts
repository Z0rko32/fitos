import type { FoodCacheItem, MealItem } from '../types/fitness';

export const GEMINI_API_KEY_STORAGE = 'fitos_gemini_api_key';
export const GEMINI_MODEL_STORAGE = 'fitos_gemini_model';
export const GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
] as const;

export type GeminiModelId = (typeof GEMINI_MODELS)[number];

export function getGeminiApiKey(): string {
  try {
    return localStorage.getItem(GEMINI_API_KEY_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setGeminiApiKey(key: string): void {
  try {
    const clean = key.trim();
    if (clean) {
      localStorage.setItem(GEMINI_API_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(GEMINI_API_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearGeminiApiKey(): void {
  try {
    localStorage.removeItem(GEMINI_API_KEY_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export function getGeminiModel(): GeminiModelId {
  try {
    const saved = localStorage.getItem(GEMINI_MODEL_STORAGE);
    if (saved && (GEMINI_MODELS as readonly string[]).includes(saved)) {
      return saved as GeminiModelId;
    }
  } catch {
    // ignore storage errors
  }
  return 'gemini-3.8-flash';
}

export function setGeminiModel(model: GeminiModelId): void {
  try {
    localStorage.setItem(GEMINI_MODEL_STORAGE, model);
  } catch {
    // ignore storage errors
  }
}

export interface GeminiNutritionDraft {
  title: string;
  items: MealItem[];
  confidence: 'low' | 'medium' | 'high';
  clarifyingQuestion?: string;
}

function safeNonNegative(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, num);
}

export function parseGeminiNutritionResponse(rawText: string): GeminiNutritionDraft {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  if (!cleaned) {
    throw new Error('Пустой ответ от Gemini');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('Gemini вернул некорректный JSON');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Неверный формат ответа Gemini');
  }

  const obj = parsed as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  if (rawItems.length === 0) {
    throw new Error('Не удалось распознать блюда в ответе');
  }

  const items: MealItem[] = rawItems.map((entry, idx) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const grams = Math.max(1, Math.round(safeNonNegative(row.grams, 100)));
    const kcal = Math.round(safeNonNegative(row.kcal, 0));
    const protein = Math.round(safeNonNegative(row.protein, 0) * 10) / 10;
    const fat = Math.round(safeNonNegative(row.fat, 0) * 10) / 10;
    const carbs = Math.round(safeNonNegative(row.carbs, 0) * 10) / 10;

    return {
      name:
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim()
          : `Позиция ${idx + 1}`,
      grams,
      kcal,
      protein,
      fat,
      carbs,
      per100g: {
        kcal: Math.round((kcal / grams) * 100),
        protein: Math.round(((protein / grams) * 100) * 10) / 10,
        fat: Math.round(((fat / grams) * 100) * 10) / 10,
        carbs: Math.round(((carbs / grams) * 100) * 10) / 10,
      },
    };
  });

  const rawConf = typeof obj.confidence === 'string' ? obj.confidence.toLowerCase() : 'medium';
  const confidence: 'low' | 'medium' | 'high' =
    rawConf === 'high' || rawConf === 'low' ? rawConf : 'medium';

  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : items[0].name;

  const clarifyingQuestion =
    typeof obj.clarifyingQuestion === 'string' && obj.clarifyingQuestion.trim()
      ? obj.clarifyingQuestion.trim()
      : undefined;

  return {
    title,
    items,
    confidence,
    clarifyingQuestion,
  };
}

export async function compressImageToJpegBase64(
  file: File,
  maxDim = 1024,
  quality = 0.8,
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Не удалось декодировать изображение'));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D недоступен');
  ctx.drawImage(img, 0, 0, width, height);

  const compressedUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = compressedUrl.split(',')[1] ?? '';
  return { base64, mimeType: 'image/jpeg' };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Не удалось прочитать аудио'));
    reader.readAsDataURL(blob);
  });
  return dataUrl.split(',')[1] ?? '';
}

const NUTRITION_JSON_RULES = `
Отвечай СТРОГО валидным JSON без markdown-обёрток:
{
  "title": "Краткое название приёма пищи на русском",
  "items": [
    { "name": "Блюдо/продукт", "grams": 150, "kcal": 250, "protein": 20, "fat": 8, "carbs": 22 }
  ],
  "confidence": "low" | "medium" | "high",
  "clarifyingQuestion": "Один короткий уточняющий вопрос на русском (например про соус, масло или количество штук), либо пустая строка если всё очевидно"
}
Оценивай реалистично, граммы и КБЖУ >= 0. Для неточных штук ("4 дольки шоколада", "горсть крекеров") бери средний реальный вес и ставь confidence="medium".
`.trim();

async function callGemini(parts: Record<string, unknown>[]): Promise<GeminiNutritionDraft> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('Добавь Gemini API ключ в настройках питания');
  }
  const model = getGeminiModel();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    if (response.status === 400 || response.status === 403) {
      throw new Error('Проверь Gemini API ключ или выбранную модель');
    }
    if (response.status === 429) {
      throw new Error('Превышен лимит запросов Gemini (429), подожди минуту');
    }
    throw new Error(`Ошибка Gemini (${response.status}): ${errText.slice(0, 120)}`);
  }

  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  return parseGeminiNutritionResponse(text);
}

export async function analyzeFoodPhoto(
  base64: string,
  mimeType: string,
  note?: string,
): Promise<GeminiNutritionDraft> {
  const prompt = [
    'Распознай еду на фото и оцени граммовку и КБЖУ.',
    note ? `Комментарий пользователя: ${note}` : '',
    NUTRITION_JSON_RULES,
  ]
    .filter(Boolean)
    .join('\n');

  return callGemini([
    { text: prompt },
    { inlineData: { mimeType, data: base64 } },
  ]);
}

export async function refineFoodEstimate(
  previousDraft: GeminiNutritionDraft,
  answer: string,
): Promise<GeminiNutritionDraft> {
  const prompt = [
    `Предыдущая оценка: ${JSON.stringify(previousDraft)}`,
    `Уточнение пользователя: ${answer}`,
    'Пересчитай граммовку и КБЖУ с учётом уточнения. clarifyingQuestion оставь пустым.',
    NUTRITION_JSON_RULES,
  ].join('\n');

  return callGemini([{ text: prompt }]);
}

export async function analyzeFoodVoice(
  audioBase64: string,
  mimeType: string,
): Promise<GeminiNutritionDraft> {
  const prompt = [
    'Расшифруй голосовую заметку о съеденной еде на русском и оцени граммы и КБЖУ.',
    NUTRITION_JSON_RULES,
  ].join('\n');

  return callGemini([
    { text: prompt },
    { inlineData: { mimeType: mimeType || 'audio/webm', data: audioBase64 } },
  ]);
}

export async function analyzeFoodText(text: string): Promise<GeminiNutritionDraft> {
  const prompt = [
    `Пользователь съел: "${text}". Оцени реалистичные граммы и КБЖУ (учитывай штуки/дольки/горсти/доли пачки).`,
    NUTRITION_JSON_RULES,
  ].join('\n');

  return callGemini([{ text: prompt }]);
}

export async function analyzeNutritionLabelPhoto(
  base64: string,
  mimeType: string,
): Promise<GeminiNutritionDraft> {
  const prompt = [
    'Считай таблицу пищевой ценности на этикетке (на 100 г). Верни одну позицию с grams=100 и КБЖУ ровно на 100 г.',
    NUTRITION_JSON_RULES,
  ].join('\n');

  return callGemini([
    { text: prompt },
    { inlineData: { mimeType, data: base64 } },
  ]);
}

export async function lookupOpenFoodFacts(barcode: string): Promise<FoodCacheItem | null> {
  const clean = barcode.replace(/\s+/g, '').trim();
  if (!clean) return null;

  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json`;
  const response = await fetch(url);
  if (!response.ok) return null;

  const json = (await response.json()) as {
    status?: number;
    product?: {
      product_name?: string;
      product_name_ru?: string;
      brands?: string;
      nutriments?: Record<string, number | string>;
    };
  };

  if (json.status !== 1 || !json.product) return null;
  const p = json.product;
  const n = p.nutriments ?? {};

  const kcal =
    safeNonNegative(n['energy-kcal_100g'], NaN) ||
    safeNonNegative(n['energy-kcal'], NaN) ||
    (safeNonNegative(n['energy_100g'], 0) > 0
      ? Math.round(safeNonNegative(n['energy_100g'], 0) / 4.184)
      : 0);

  const protein = Math.round(safeNonNegative(n['proteins_100g'], 0) * 10) / 10;
  const fat = Math.round(safeNonNegative(n['fat_100g'], 0) * 10) / 10;
  const carbs = Math.round(safeNonNegative(n['carbohydrates_100g'], 0) * 10) / 10;
  const name =
    p.product_name_ru?.trim() ||
    p.product_name?.trim() ||
    `Продукт ${clean}`;

  if (kcal === 0 && protein === 0 && fat === 0 && carbs === 0) {
    return null;
  }

  return {
    id: `bc_${clean}`,
    name: p.brands ? `${name} (${p.brands.split(',')[0].trim()})` : name,
    barcode: clean,
    defaultGrams: 100,
    kcalPer100g: Math.round(kcal),
    proteinPer100g: protein,
    fatPer100g: fat,
    carbsPer100g: carbs,
    isTemplate: false,
    updatedAt: new Date().toISOString(),
  };
}
