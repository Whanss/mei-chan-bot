import { resolve } from 'node:path';

/**
 * Memuat dan memvalidasi konfigurasi bot dari variabel lingkungan.
 * @param {Record<string, string | undefined>} env
 */
export function loadConfig(env = process.env) {
  const required = ['DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID', 'GEMINI_API_KEY'];
  for (const key of required) {
    if (!env[key] || !String(env[key]).trim()) {
      throw new Error(`Variabel lingkungan wajib ${key} belum diisi di .env.`);
    }
  }

  return {
    discordToken: env.DISCORD_BOT_TOKEN.trim(),
    discordClientId: env.DISCORD_CLIENT_ID.trim(),
    geminiApiKey: env.GEMINI_API_KEY.trim(),
    ownerDiscordId: (env.OWNER_DISCORD_ID || '').trim(),
    liveModel: (env.GEMINI_LIVE_MODEL || 'gemini-3.8-live').trim(),
    summaryModel: (env.GEMINI_SUMMARY_MODEL || 'gemini-2.5-flash').trim(),
    defaultVoice: (env.BOT_VOICE || 'Leda').trim(),
    personaPath: resolve(process.cwd(), 'persona.md'),
    memoryPath: resolve(process.cwd(), 'data', 'memory.json'),
  };
}

/**
 * Menyusun systemInstruction lengkap untuk Gemini Live dari persona, memori solo, dan mode VC.
 * @param {{ personaText: string, memoryData?: { facts?: string[], lastSummary?: string }, mode?: 'solo' | 'rame' }} params
 */
export function buildSystemInstruction({ personaText, memoryData, mode = 'solo' }) {
  const sections = [personaText.trim()];

  const facts = Array.isArray(memoryData?.facts) ? memoryData.facts.filter(Boolean) : [];
  const lastSummary = typeof memoryData?.lastSummary === 'string' ? memoryData.lastSummary.trim() : '';

  if (facts.length > 0 || lastSummary) {
    const memoryLines = ['## Ingatan tentang Temanmu dari Sesi Sebelumnya'];
    if (facts.length > 0) {
      memoryLines.push('Fakta yang kamu ingat:');
      for (const fact of facts) {
        memoryLines.push(`- ${fact}`);
      }
    }
    if (lastSummary) {
      memoryLines.push(`Ringkasan obrolan terakhir: ${lastSummary}`);
    }
    memoryLines.push('Gunakan ingatan ini secara alami kalau nyambung, tanpa perlu memaksakannya.');
    sections.push(memoryLines.join('\n'));
  }

  if (mode === 'rame') {
    sections.push(
      [
        '## Aturan Mode Rame (Banyak Orang di Voice Channel)',
        'Saat ini ada beberapa orang di Voice Channel.',
        'Ikut nimbrung hanya ketika ada yang menyapamu, menyebut namamu, bertanya ke kamu, atau topiknya pas untuk ditimpali.',
        'Jika mereka sedang mengobrol santai antar sesama teman dan bukan berbicara kepadamu, tetaplah diam mendengarkan agar tidak memotong obrolan mereka.',
      ].join('\n')
    );
  } else {
    sections.push(
      [
        '## Mode Solo',
        'Saat ini kamu sedang ngobrol berdua saja secara santai. Dengarkan intonasi dan karakter suaranya secara alami.',
      ].join('\n')
    );
  }

  return sections.join('\n\n');
}
