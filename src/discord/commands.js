import { MessageFlags, PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { VALID_VOICES, resolveVoiceName } from '../gemini/liveSessionManager.js';

const VOICE_DESCRIPTIONS = {
  Leda: 'Leda — Cewek muda ceria & imut (default)',
  Zephyr: 'Zephyr — Cewek cerah & ringan',
  Aoede: 'Aoede — Santai & natural',
  Laomedeia: 'Laomedeia — Ceria & bersemangat',
};

/**
 * Membangun definisi 5 slash command Discord untuk bot Mei-chan.
 */
export function createCommandDefinitions() {
  return [
    new SlashCommandBuilder()
      .setName('join')
      .setDescription('Ajak Mei-chan masuk ke Voice Channel kamu untuk ngobrol langsung'),
    new SlashCommandBuilder()
      .setName('leave')
      .setDescription('Simpan ringkasan memori dan keluarkan Mei-chan dari Voice Channel'),
    new SlashCommandBuilder()
      .setName('mode')
      .setDescription('Ganti fokus pendengaran antara kamu saja (solo) atau rame-rame')
      .addStringOption((opt) =>
        opt
          .setName('pilihan')
          .setDescription('Pilih mode obrolan')
          .setRequired(true)
          .addChoices(
            { name: 'Solo — Fokus dengerin suaramu aja & simpan memori', value: 'solo' },
            { name: 'Rame — Ikut nimbrung bareng teman VC tanpa campur memori', value: 'rame' }
          )
      ),
    new SlashCommandBuilder()
      .setName('suara')
      .setDescription('Ganti karakter suara Mei-chan saat sedang di Voice Channel')
      .addStringOption((opt) =>
        opt
          .setName('nama')
          .setDescription('Pilih preset suara bawaan')
          .setRequired(true)
          .addChoices(
            ...VALID_VOICES.map((voice) => ({
              name: VOICE_DESCRIPTIONS[voice] || voice,
              value: voice.toLowerCase(),
            }))
          )
      ),
    new SlashCommandBuilder()
      .setName('reset-memori')
      .setDescription('Hapus ingatan obrolan lalu di data/memory.json (khusus pemilik/admin)'),
  ].map((builder) => builder.toJSON());
}

/**
 * Menangani eksekusi slash command dari Discord.
 * @param {any} interaction
 * @param {{ controller: any, memoryStore: any }} deps
 */
export async function handleCommandInteraction(interaction, { controller, memoryStore }) {
  const userId = interaction.user.id;
  const isServerOwner = Boolean(interaction.guild?.ownerId && interaction.guild.ownerId === userId);
  const hasManageGuild = Boolean(interaction.member?.permissions?.has?.(PermissionsBitField.Flags.ManageGuild));

  switch (interaction.commandName) {
    case 'join': {
      const voiceChannelId = interaction.member?.voice?.channelId;
      if (!voiceChannelId) {
        await interaction.reply({
          content: 'Masuk ke Voice Channel dulu ya sebelum panggil aku! 🎧',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply();
      try {
        const result = await controller.join({
          guildId: interaction.guildId,
          channelId: voiceChannelId,
          adapterCreator: interaction.guild.voiceAdapterCreator,
          callerId: userId,
          isServerOwner,
          textNotify: async (msg) => {
            await interaction.channel?.send?.(msg);
          },
        });
        await interaction.editReply({ content: result.message });
      } catch (err) {
        await interaction.editReply({
          content: `Aduh, gagal nyambung ke Voice/Gemini Live nih: ${err?.message || err}`,
        });
      }
      return;
    }

    case 'leave': {
      if (!controller.getActiveSession()) {
        await interaction.reply({
          content: 'Aku lagi nggak di dalam Voice Channel kok~',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!controller.canControlSession(userId, isServerOwner)) {
        await interaction.reply({
          content: 'Maaf ya, cuma pemilik sesi ini yang boleh menyuruh aku keluar.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply();
      await controller.leave('manual');
      await interaction.editReply({
        content: 'Oke, aku keluar dulu ya! Obrolan solo barusan udah aku simpan di ingatan~ 👋✨',
      });
      return;
    }

    case 'mode': {
      if (!controller.getActiveSession()) {
        await interaction.reply({
          content: 'Panggil aku dulu pakai `/join` baru ganti mode ya~',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!controller.canControlSession(userId, isServerOwner)) {
        await interaction.reply({
          content: 'Maaf ya, cuma pemilik sesi yang bisa mengubah mode obrolan.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const mode = interaction.options.getString('pilihan') === 'rame' ? 'rame' : 'solo';
      controller.setMode(mode);
      await interaction.reply({
        content:
          mode === 'rame'
            ? 'Mode diganti ke **rame**! Aku bakal nyimak bergantian & nggak nyampurin obrolan teman ke memori pribadimu 🎉'
            : 'Mode diganti ke **solo**! Sekarang aku fokus dengerin suaramu aja & nyatet ingatan kita berdua 💖',
      });
      return;
    }

    case 'suara': {
      if (!controller.getActiveSession()) {
        await interaction.reply({
          content: 'Panggil aku dulu pakai `/join` sebelum ganti suara ya~',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!controller.canControlSession(userId, isServerOwner)) {
        await interaction.reply({
          content: 'Maaf ya, cuma pemilik sesi yang bisa mengganti suaraku.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const rawVoice = interaction.options.getString('nama');
      const resolved = resolveVoiceName(rawVoice);
      await interaction.deferReply();
      try {
        await controller.setVoice(rawVoice);
        await interaction.editReply({
          content: `Siap! Suaraku sekarang diganti ke **${resolved}** 🎙️✨`,
        });
      } catch (err) {
        await interaction.editReply({
          content: `Waduh, gagal ganti suara ke ${resolved}: ${err?.message || err}`,
        });
      }
      return;
    }

    case 'reset-memori': {
      if (!controller.canResetMemory(userId, hasManageGuild)) {
        await interaction.reply({
          content: 'Maaf, cuma pemilik bot (`OWNER_DISCORD_ID`) atau admin server dengan izin Manage Server yang boleh menghapus memori.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await memoryStore.reset();
      await interaction.reply({
        content: 'Beres! Semua catatan & ingatan lama di `data/memory.json` sudah di-reset dari nol ✨',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    default:
      await interaction.reply({
        content: 'Perintah tidak dikenali.',
        flags: MessageFlags.Ephemeral,
      });
  }
}
