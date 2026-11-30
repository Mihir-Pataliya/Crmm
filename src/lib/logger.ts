import { apiFetch } from './api';
import { getBackendUrl } from './backendUrl';

export const LogLevel = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3
} as const;

export type LogLevel = typeof LogLevel[keyof typeof LogLevel];

export interface LogEntry {
  level: LogLevel;
  message: string;
  context?: Record<string, any>;
  timestamp: number;
  url: string;
}

export class Logger {
  private static logLevelNames = ['debug', 'info', 'warn', 'error'];

  static log(
    level: LogLevel,
    message: string,
    context?: Record<string, any>
  ) {
    const entry: LogEntry = {
      level,
      message,
      context,
      timestamp: Date.now(),
      url: window.location.href
    };

    // Console output
    const logFn = console[this.logLevelNames[level] as keyof Console] as any;
    if (context) {
      logFn(`[${this.logLevelNames[level].toUpperCase()}] ${message}`, context);
    } else {
      logFn(`[${this.logLevelNames[level].toUpperCase()}] ${message}`);
    }

    // Backend logging for warnings and errors
    if (level >= LogLevel.WARN) {
      this.sendToBackend(entry).catch(() => {});
    }
  }

  static error(msg: string, ctx?: Record<string, any>) {
    this.log(LogLevel.ERROR, msg, ctx);
  }

  static warn(msg: string, ctx?: Record<string, any>) {
    this.log(LogLevel.WARN, msg, ctx);
  }

  static info(msg: string, ctx?: Record<string, any>) {
    this.log(LogLevel.INFO, msg, ctx);
  }

  static debug(msg: string, ctx?: Record<string, any>) {
    this.log(LogLevel.DEBUG, msg, ctx);
  }

  private static async sendToBackend(entry: LogEntry) {
    const backendUrl = getBackendUrl();
    try {
      await apiFetch(`${backendUrl}/api/logs`, {
        method: 'POST',
        body: JSON.stringify({
          level: entry.level,
          levelName: this.logLevelNames[entry.level],
          message: entry.message,
          context: entry.context,
          url: entry.url,
          timestamp: entry.timestamp
        })
      });
    } catch (err) {
      // Silent fail for logging infrastructure to avoid cascading errors
      console.debug('[Logger] Failed to send log to backend:', err);
    }
  }
}
