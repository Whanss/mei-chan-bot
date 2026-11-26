import 'dotenv/config';
import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import sodium from 'libsodium-wrappers';
import { loadConfig } from './config.js';
import { MemoryStore, createGeminiSummarizer } from './memory/memoryStore.js';
import { LiveSessionManager } from './gemini/liveSessionManager.js';
import { VoiceSessionController } from './voice/voiceSessionController.js';
import { handleCommandInteraction } from './discord/commands.js';

async function main() {
  await sodium.ready;
  const config = loadConfig();

  const memoryStore = new MemoryStore({
    filePath: config.memoryPath,
    summarizer: createGeminiSummarizer({
      apiKey: config.geminiApiKey,
      model: config.summaryModel,
    }),
  });

  const controller = new VoiceSessionController({
    config,
    memoryStore,
    createLiveManager: (opts) => new LiveSessionManager(opts),
  });

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
  });

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`Mei-chan Bot online sebagai ${readyClient.user.tag}!`);
    console.log(`Model Live: ${config.liveModel} | Suara default: ${config.defaultVoice}`);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    try {
      await handleCommandInteraction(interaction, { controller, memoryStore });
    } catch (err) {
      console.error('[Interaction] Error tak terduga:', err);
      const replyPayload = {
        content: 'Maaf, terjadi error kecil saat memproses perintahmu.',
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(replyPayload).catch(() => {});
      } else {
        await interaction.reply(replyPayload).catch(() => {});
      }
    }
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    controller.handleVoiceStateUpdate(oldState, newState);
  });

  const shutdown = async (signal) => {
    console.log(`\nMenerima ${signal}, menyimpan memori & menutup sesi...`);
    await controller.leave('shutdown').catch(() => {});
    client.destroy();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await client.login(config.discordToken);
}

main().catch((err) => {
  console.error('Gagal menjalankan bot:', err);
  process.exit(1);
});
