import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { registerAiPort, testAiConnection } from '@/ai/background';
import type { DbCommand } from '@/data/commands';
import {
  clearBackups,
  deleteBackup,
  dispatchCommand,
  ensureTrustedLocalAccess,
  getDb,
  initDb,
  listBackups,
  restoreBackup,
} from '@/data/db-service';
import {
  clearTabHandoffs,
  clearTabPendingFolder,
  clearTabPendingJump,
  getTabPendingFolder,
  getTabPendingJump,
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

function containsDbReset(command: DbCommand): boolean {
  if (command.kind === 'db/reset') {
    return true;
  }
  if (command.kind === 'batch') {
    return command.commands.some(containsDbReset);
  }
  return false;
}

function containsDestructiveDataCommand(command: DbCommand): boolean {
  if (
    command.kind === 'db/resetWorkspace' ||
    command.kind === 'db/replace' ||
    command.kind === 'db/merge'
  ) {
    return true;
  }
  if (command.kind === 'batch') {
    return command.commands.some(containsDestructiveDataCommand);
  }
  return false;
}

export default defineBackground(() => {
  void ensureTrustedLocalAccess().catch((error) =>
    log.error('Failed to restrict Anexo local storage access', error),
  );
  void initDb().catch((error) => log.error('Failed to initialize Anexo data', error));
  registerAiPort();

  browser.runtime.onInstalled.addListener(async (details) => {
    try {
      await ensureTrustedLocalAccess();
      await initDb();
    } catch (error) {
      log.error('Failed to initialize Anexo data on install', error);
    }

    if (details.reason === 'install') {
      await browser.tabs.create({ url: browser.runtime.getURL('/welcome.html') });
    }
  });

  browser.runtime.onStartup?.addListener(async () => {
    try {
      await ensureTrustedLocalAccess();
      await initDb();
    } catch (error) {
      log.error('Failed to initialize Anexo data on browser startup', error);
    }
  });

  registerRequestHandler(async (message, sender) => {
    switch (message.type) {
      case 'db:snapshot':
        return getDb();
      case 'db:backups:list':
        if (!isExtensionPageSender(sender)) {
          throw new Error('Backup management is only allowed from extension pages');
        }
        return listBackups();
      case 'db:backups:restore':
        if (!isExtensionPageSender(sender)) {
          throw new Error('Backup management is only allowed from extension pages');
        }
        return restoreBackup(message.key);
      case 'db:backups:delete':
        if (!isExtensionPageSender(sender)) {
          throw new Error('Backup management is only allowed from extension pages');
        }
        await deleteBackup(message.key);
        return true;
      case 'db:backups:clear':
        if (!isExtensionPageSender(sender)) {
          throw new Error('Backup management is only allowed from extension pages');
        }
        await clearBackups();
        return true;
      case 'storage:bytesInUse':
        await ensureTrustedLocalAccess();
        return browser.storage.local.getBytesInUse(null);
      case 'db:command': {
        if (!isExtensionPageSender(sender)) {
          if (containsDbReset(message.command)) {
            throw new Error('Full database reset is only allowed from extension pages');
          }
          if (containsDestructiveDataCommand(message.command)) {
            throw new Error('Data import and reset commands are only allowed from extension pages');
          }
          if (touchesAiSettings(message.command)) {
            throw new Error('AI settings can only be modified from extension pages');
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
      case 'handoff:getPendingJump':
        return getTabPendingJump(requireSenderTabId(sender), message.conversationId);
      case 'handoff:takePendingJump':
        return takeTabPendingJump(requireSenderTabId(sender), message.conversationId);
      case 'handoff:clearPendingJump':
        return clearTabPendingJump(requireSenderTabId(sender));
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
