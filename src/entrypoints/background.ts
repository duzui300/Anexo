import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { registerAiPort, testAiConnection } from '@/ai/background';
import type { DbCommand } from '@/data/commands';
import {
  clearBackups,
  deleteBackup,
  dispatchCommand,
  getDb,
  initDb,
  listBackups,
  restoreBackup,
} from '@/data/db-service';
import type { Settings } from '@/data/schema';
import {
  clearTabHandoffs,
  clearTabPendingFolder,
  getTabPendingFolder,
  setTabPendingFolder,
  setTabPendingJump,
  takeTabPendingFolder,
  takeTabPendingJump,
} from '@/platform/handoffs';
import { log } from '@/platform/logger';
import { isExtensionPageSender, registerRequestHandler } from '@/platform/messaging';
import type { SenderInfo } from '@/types/messages';

function requireSenderTabId(sender: SenderInfo): number {
  const tabId = sender.tab?.id;
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
    throw new Error('Handoff requests require an active tab sender');
  }
  return tabId;
}

function touchesAiSettings(command: DbCommand): boolean {
  if (command.kind === 'settings/patch') {
    return command.patch != null && command.patch.ai !== undefined;
  }
  if (command.kind === 'batch') {
    return command.commands.some(touchesAiSettings);
  }
  return false;
}

function containsDbReplace(command: DbCommand): boolean {
  if (command.kind === 'db/replace') {
    return true;
  }
  if (command.kind === 'batch') {
    return command.commands.some(containsDbReplace);
  }
  return false;
}

function containsDbReset(command: DbCommand): boolean {
  if (command.kind === 'db/reset') {
    return true;
  }
  if (command.kind === 'batch') {
    return command.commands.some(containsDbReset);
  }
  return false;
}

function preserveAiSettings(command: DbCommand, aiSettings: Settings['ai']): DbCommand {
  if (command.kind === 'db/replace') {
    return {
      kind: 'db/replace',
      db: {
        ...command.db,
        settings: {
          ...command.db.settings,
          ai: structuredClone(aiSettings),
        },
      },
    };
  }
  if (command.kind === 'batch') {
    return {
      kind: 'batch',
      commands: command.commands.map((item) => preserveAiSettings(item, aiSettings)),
    };
  }
  return command;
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
      case 'db:backups:list':
        return listBackups();
      case 'db:backups:restore':
        return restoreBackup(message.key);
      case 'db:backups:delete':
        await deleteBackup(message.key);
        return true;
      case 'db:backups:clear':
        await clearBackups();
        return true;
      case 'db:command': {
        if (!isExtensionPageSender(sender)) {
          if (containsDbReset(message.command)) {
            throw new Error('Full database reset is only allowed from extension pages');
          }
          if (touchesAiSettings(message.command)) {
            throw new Error('AI settings can only be modified from extension pages');
          }
          if (containsDbReplace(message.command)) {
            const current = await getDb();
            return dispatchCommand(preserveAiSettings(message.command, current.settings.ai));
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
      case 'handoff:setPendingJump':
        return setTabPendingJump(requireSenderTabId(sender), message.payload);
      case 'handoff:takePendingJump':
        return takeTabPendingJump(requireSenderTabId(sender), message.conversationId);
      case 'handoff:setPendingFolder':
        return setTabPendingFolder(requireSenderTabId(sender), message.payload);
      case 'handoff:getPendingFolder':
        return getTabPendingFolder(requireSenderTabId(sender));
      case 'handoff:takePendingFolder':
        return takeTabPendingFolder(requireSenderTabId(sender), message.conversationId);
      case 'handoff:clearPendingFolder':
        return clearTabPendingFolder(requireSenderTabId(sender));
    }
  });

  browser.tabs?.onRemoved?.addListener((tabId) => {
    void clearTabHandoffs(tabId);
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
