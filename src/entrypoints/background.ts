import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { registerAiPort, testAiConnection } from '@/ai/background';
import type { DbCommand } from '@/data/commands';
import { dispatchCommand, getDb, initDb } from '@/data/db-service';
import { log } from '@/platform/logger';
import { isExtensionPageSender, registerRequestHandler } from '@/platform/messaging';

function touchesAiSettings(command: DbCommand): boolean {
  if (command.kind === 'settings/patch') {
    return command.patch != null && command.patch.ai !== undefined;
  }
  if (command.kind === 'batch') {
    return command.commands.some(touchesAiSettings);
  }
  return false;
}

export default defineBackground(() => {
  void initDb().catch((error) => log.error('Failed to initialize Anexo data', error));
  registerAiPort();

  browser.runtime.onInstalled.addListener(async (details) => {
    try {
      await initDb();
    } catch (error) {
      log.error('Failed to initialize Anexo data on install', error);
    }

    if (details.reason === 'install') {
      await browser.tabs.create({ url: browser.runtime.getURL('/welcome.html') });
    }
  });

  registerRequestHandler(async (message, sender) => {
    switch (message.type) {
      case 'db:snapshot':
        return getDb();
      case 'db:command': {
        if (!isExtensionPageSender(sender)) {
          if (touchesAiSettings(message.command)) {
            throw new Error('AI settings can only be modified from extension pages');
          }
          if (message.command.kind === 'db/replace') {
            const current = await getDb();
            return dispatchCommand({
              kind: 'db/replace',
              db: {
                ...message.command.db,
                settings: {
                  ...message.command.db.settings,
                  ai: structuredClone(current.settings.ai),
                },
              },
            });
          }
        }
        return dispatchCommand(message.command);
      }
      case 'ai:test':
        if (!isExtensionPageSender(sender)) {
          throw new Error('AI connection tests are only allowed from extension pages');
        }
        return testAiConnection();
      case 'ui:openOptions':
        await browser.runtime.openOptionsPage();
        return true;
      case 'ui:openCommandCenter':
        return true;
    }
  });

  browser.commands.onCommand.addListener(async (command) => {
    if (command !== 'open-command-center') return;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await browser.tabs.sendMessage(tab.id, { type: 'ui:openCommandCenter' }).catch(() => {
      // The active tab is not a ChatGPT page.
    });
  });
});
