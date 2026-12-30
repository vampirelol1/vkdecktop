const EN_TO_RU: Record<string, string> = {
  q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з',
  '[': 'х', ']': 'ъ', a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л',
  l: 'д', ';': 'ж', "'": 'э', z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь',
  ',': 'б', '.': 'ю', '`': 'ё',
  Q: 'Й', W: 'Ц', E: 'У', R: 'К', T: 'Е', Y: 'Н', U: 'Г', I: 'Ш', O: 'Щ', P: 'З',
  '{': 'Х', '}': 'Ъ', A: 'Ф', S: 'Ы', D: 'В', F: 'А', G: 'П', H: 'Р', J: 'О', K: 'Л',
  L: 'Д', ':': 'Ж', '"': 'Э', Z: 'Я', X: 'Ч', C: 'С', V: 'М', B: 'И', N: 'Т', M: 'Ь',
  '<': 'Б', '>': 'Ю', '~': 'Ё',
};

const RU_TO_EN: Record<string, string> = {};
for (const [en, ru] of Object.entries(EN_TO_RU)) {
  RU_TO_EN[ru] = en;
}

function countScripts(text: string): { lat: number; cyr: number } {
  let lat = 0;
  let cyr = 0;
  for (const ch of text) {
    if (/[a-zA-Z]/.test(ch)) lat += 1;
    else if (/[а-яА-ЯёЁ]/.test(ch)) cyr += 1;
  }
  return { lat, cyr };
}

export function swapKeyboardLayout(input: string, toLang: 'ru' | 'en'): string {
  const map = toLang === 'ru' ? EN_TO_RU : RU_TO_EN;
  let out = '';
  for (const ch of input) {
    out += map[ch] ?? ch;
  }
  return out;
}

/**
 * Returns an alternate keyboard-layout query when the user likely forgot
 * to switch EN/RU layout (e.g. `rbyj` -> `кино`, `щп ивф` -> `og buda`).
 */
export function getAlternateLayoutQuery(rawQuery: string): string | null {
  const q = rawQuery.trim();
  if (q.length < 2) return null;
  const { lat, cyr } = countScripts(q);
  const total = lat + cyr;
  if (total < 2) return null;

  // Mixed query with significant letters from both scripts — don't swap
  if (lat > 0 && cyr > 0) return null;

  const toLang: 'ru' | 'en' = lat > 0 ? 'ru' : 'en';
  const swapped = swapKeyboardLayout(q, toLang).trim();
  if (!swapped || swapped.toLowerCase() === q.toLowerCase()) return null;

  const after = countScripts(swapped);
  const targetLetters = toLang === 'ru' ? after.cyr : after.lat;
  if (targetLetters < 2) return null;

  return swapped;
}
