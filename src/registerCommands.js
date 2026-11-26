import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { loadConfig } from './config.js';
import { createCommandDefinitions } from './discord/commands.js';

async function main() {
  const config = loadConfig();
  const rest = new REST({ version: '10' }).setToken(config.discordToken);
  const commands = createCommandDefinitions();

  console.log(`Mendaftarkan ${commands.length} slash command ke Discord...`);
  await rest.put(Routes.applicationCommands(config.discordClientId), { body: commands });
  console.log('Berhasil mendaftarkan slash commands (/join, /leave, /mode, /suara, /reset-memori)!');
}

main().catch((err) => {
  console.error('Gagal mendaftarkan slash commands:', err);
  process.exit(1);
});
