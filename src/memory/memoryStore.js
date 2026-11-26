import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { GoogleGenAI } from '@google/genai';

const EMPTY_MEMORY = () => ({
  facts: [],
  lastSummary: '',
  updatedAt: null,
});

const MAX_FACTS = 20;

/**
 * Penyimpanan memori lokal berformat JSON dengan penulisan atomik.
 */
export class MemoryStore {
  /**
   * @param {{ filePath: string, summarizer?: (entries: Array<{ role: string, text: string }>, existing: { facts: string[], lastSummary: string }) => Promise<{ facts?: string[], summary?: string }> }} options
   */
  constructor({ filePath, summarizer }) {
    this.filePath = filePath;
    this.summarizer = summarizer;
  }

  async load() {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        facts: Array.isArray(parsed.facts) ? parsed.facts.filter((x) => typeof x === 'string' && x.trim()) : [],
        lastSummary: typeof parsed.lastSummary === 'string' ? parsed.lastSummary : '',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
    } catch {
      return EMPTY_MEMORY();
    }
  }

  async reset() {
    await this.#writeAtomic(EMPTY_MEMORY());
  }

  formatForPrompt(data) {
    if (!data) return '';
    const facts = Array.isArray(data.facts) ? data.facts.filter(Boolean) : [];
    const summary = typeof data.lastSummary === 'string' ? data.lastSummary.trim() : '';
    if (facts.length === 0 && !summary) return '';

    const lines = [];
    if (facts.length > 0) {
      lines.push(`Fakta: ${facts.join('; ')}`);
    }
    if (summary) {
      lines.push(`Terakhir ngobrol: ${summary}`);
    }
    return lines.join('\n');
  }

  /**
   * Meringkas segmen percakapan solo dan menyimpannya secara atomik.
   * Memori lama dipertahankan utuh apabila summarizer gagal (misal kuota 429).
   * @param {Array<{ role: string, text: string }>} transcriptEntries
   */
  async saveSoloSession(transcriptEntries) {
    const existing = await this.load();
    const cleanEntries = Array.isArray(transcriptEntries)
      ? transcriptEntries.filter((e) => e && typeof e.text === 'string' && e.text.trim())
      : [];

    if (cleanEntries.length === 0 || typeof this.summarizer !== 'function') {
      return existing;
    }

    try {
      const result = await this.summarizer(cleanEntries, existing);
      const incomingFacts = Array.isArray(result?.facts)
        ? result.facts.map((f) => String(f).trim()).filter(Boolean)
        : [];
      const mergedFacts = dedupeRecent([...existing.facts, ...incomingFacts], MAX_FACTS);
      const nextSummary =
        typeof result?.summary === 'string' && result.summary.trim()
          ? result.summary.trim()
          : existing.lastSummary;

      const updated = {
        facts: mergedFacts,
        lastSummary: nextSummary,
        updatedAt: new Date().toISOString(),
      };
      await this.#writeAtomic(updated);
      return updated;
    } catch (err) {
      console.warn('[MemoryStore] Gagal meringkas memori sesi, memori lama dipertahankan:', err?.message || err);
      return existing;
    }
  }

  async #writeAtomic(data) {
    const dir = dirname(this.filePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await rename(tmpPath, this.filePath);
  }
}

function dedupeRecent(items, maxItems) {
  const seen = new Set();
  const out = [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.unshift(item);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

/**
 * Membuat summarizer ringan berbasis Gemini untuk mengekstrak fakta & ringkasan obrolan solo.
 * @param {{ apiKey: string, model: string }} options
 */
export function createGeminiSummarizer({ apiKey, model }) {
  const ai = new GoogleGenAI({ apiKey });

  return async (transcriptEntries, existing) => {
    const transcriptText = transcriptEntries
      .map((entry) => `${entry.role === 'model' ? 'Mei-chan' : 'Pengguna'}: ${entry.text.trim()}`)
      .join('\n');

    const prompt = [
      'Ekstrak fakta penting tentang Pengguna dan ringkasan singkat obrolan berikut dalam Bahasa Indonesia.',
      'Kembalikan JSON valid persis berbentuk: {"facts": ["..."], "summary": "..."}.',
      'Fakta harus singkat (maksimal 5 poin baru yang benar-benar penting tentang pengguna/karakter suaranya/kesukaannya), dan summary maksimal 2 kalimat.',
      `Fakta yang sudah ada: ${JSON.stringify(existing.facts || [])}`,
      '',
      'Transkrip sesi:',
      transcriptText,
    ].join('\n');

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.2,
      },
    });

    const text = response?.text || '{}';
    const parsed = JSON.parse(text);
    return {
      facts: Array.isArray(parsed.facts) ? parsed.facts : [],
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    };
  };
}
