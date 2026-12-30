import { describe, expect, it } from 'vitest';
import { parseGeminiNutritionResponse } from './geminiNutrition';

describe('parseGeminiNutritionResponse', () => {
  it('parses fenced JSON with clarifyingQuestion', () => {
    const raw = `\`\`\`json
    {
      "title": "Шаурма с курицей",
      "items": [
        { "name": "Шаурма", "grams": 320, "kcal": 580, "protein": 34.4, "fat": 22.1, "carbs": 56.2 }
      ],
      "confidence": "medium",
      "clarifyingQuestion": "Какой соус внутри?"
    }
    \`\`\``;
    const parsed = parseGeminiNutritionResponse(raw);
    expect(parsed.title).toBe('Шаурма с курицей');
    expect(parsed.confidence).toBe('medium');
    expect(parsed.clarifyingQuestion).toBe('Какой соус внутри?');
    expect(parsed.items[0].grams).toBe(320);
    expect(parsed.items[0].per100g?.kcal).toBe(181);
  });

  it('clamps negative/NaN values safely', () => {
    const raw = JSON.stringify({
      title: '4 дольки шоколада',
      items: [{ name: 'Шоколад', grams: -5, kcal: 'oops', protein: -2, fat: 6.5, carbs: 11 }],
      confidence: 'unknown',
    });
    const parsed = parseGeminiNutritionResponse(raw);
    expect(parsed.confidence).toBe('medium');
    expect(parsed.items[0].grams).toBe(1);
    expect(parsed.items[0].kcal).toBe(0);
    expect(parsed.items[0].protein).toBe(0);
    expect(parsed.items[0].fat).toBe(6.5);
  });

  it('throws on invalid JSON or empty items', () => {
    expect(() => parseGeminiNutritionResponse('not json')).toThrow();
    expect(() => parseGeminiNutritionResponse('{"title":"Пусто","items":[]}')).toThrow();
  });
});
