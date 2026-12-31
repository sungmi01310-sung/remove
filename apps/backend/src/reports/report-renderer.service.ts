import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { Browser } from 'playwright-core';
import { AppConfigService } from '../config/app-config.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { JobError } from '../worker/job-error.js';
import type { ReportFonts } from './report-html.js';

const require = createRequire(import.meta.url);
/** package.json 버전과 같아야 한다(reports.spec.ts에서 확인) */
export const REPORT_FONT_VERSION = 'Pretendard 1.3.9';
/** 오래 켜 둔 브라우저의 메모리가 쌓이지 않게 이만큼 만들면 새로 연다 */
const RENDERS_PER_BROWSER = 50;

/**
 * HTML → PDF(Playwright + 설치된 Chromium 계열 브라우저).
 * 문서마다 새 컨텍스트를 쓰고, 스크립트를 끄고, 오프라인으로 두고, 모든 요청을 막는다. 쿠키·Token·파일 경로를 주지 않는다. 브라우저 샌드박스는 끄지 않는다.
 */
@Injectable()
export class ReportRenderer implements OnApplicationShutdown {
  private readonly logger = new Logger('ReportRenderer');
  private browser: Promise<Browser> | null = null;
  private renders = 0;
  private active = 0;
  private fontData: Promise<ReportFonts> | null = null;

  constructor(private readonly config: AppConfigService) {}

  fonts(): Promise<ReportFonts> {
    const dir = path.join(path.dirname(require.resolve('pretendard/package.json')), 'dist', 'web', 'static', 'woff2');
    const load = async (w: string) => (await readFile(path.join(dir, `Pretendard-${w}.woff2`))).toString('base64');
    return (this.fontData ??= Promise.all([load('Regular'), load('Bold')]).then(([regular, bold]) => ({ regular, bold })));
  }

  private open(): Promise<Browser> {
    return (this.browser ??= (async () => {
      const { chromium } = await import('playwright-core');
      const b = this.config.reportBrowser;
      const isPath = /[\\/]/.test(b);
      try {
        const browser = await chromium.launch({ headless: true, chromiumSandbox: true, ...(isPath ? { executablePath: b } : { channel: b }), timeout: 30_000, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, args: ['--disable-extensions', '--disable-background-networking', '--no-first-run'] });
        browser.on('disconnected', () => {
          this.browser = null;
        });
        this.renders = 0;
        return browser;
      } catch (error) {
        this.browser = null;
        this.logger.error({ message: 'report_browser_launch_failed', browser: isPath ? path.basename(b) : b, errorName: error instanceof Error ? error.name : 'unknown' });
        throw new JobError('REPORT_RENDERER_UNAVAILABLE', true);
      }
    })());
  }

  async render(html: string, signal?: AbortSignal): Promise<{ pdf: Buffer; rendererVersion: string; pid: number | null }> {
    // 다른 문서를 만드는 중이면 닫지 않고 다음 기회에 새로 연다
    if (this.renders >= RENDERS_PER_BROWSER && this.active === 0) await this.close();
    const browser = await this.open();
    this.renders += 1;
    this.active += 1;
    const timeout = this.config.reportRenderTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    let stop: (() => void) | undefined;
    try {
      const context = await browser.newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: 'block', acceptDownloads: false, permissions: [], locale: 'ko-KR' });
      const interrupted = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new JobError('REPORT_RENDER_TIMEOUT', true)), timeout);
        stop = () => reject(new AiServerError('CANCELLED'));
        signal?.addEventListener('abort', stop, { once: true });
      });
      interrupted.catch(() => undefined);
      if (signal?.aborted) stop!();
      try {
        const work = (async () => {
          let blocked = 0;
          await context.route('**/*', (r) => {
            blocked += 1;
            return r.abort('blockedbyclient');
          });
          const page = await context.newPage();
          page.setDefaultTimeout(timeout);
          await page.setContent(html, { waitUntil: 'load', timeout });
          const fonts = await page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].every((f) => f.status === 'loaded')));
          if (!fonts) throw new JobError('REPORT_RENDER_FAILED', false);
          if (blocked) throw new JobError('REPORT_EXTERNAL_REQUEST_BLOCKED', false);
          return page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
        })();
        work.catch(() => undefined);
        const pdf = await Promise.race([work, interrupted]);
        return { pdf, rendererVersion: `chromium-${browser.version()}`, pid: null };
      } finally {
        await context.close().catch(() => undefined);
      }
    } catch (error) {
      if (error instanceof JobError || error instanceof AiServerError) throw error;
      this.logger.warn({ message: 'report_render_failed', errorName: error instanceof Error ? error.name : 'unknown' });
      throw new JobError('REPORT_RENDER_FAILED', true);
    } finally {
      clearTimeout(timer);
      if (stop) signal?.removeEventListener('abort', stop);
      this.active -= 1;
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    await b?.then((x) => x.close()).catch(() => undefined);
  }
  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }
}
