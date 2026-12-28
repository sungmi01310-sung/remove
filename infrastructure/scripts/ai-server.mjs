#!/usr/bin/env node
/**
 * AI 서버(FastAPI) 실행 도우미 — Windows/macOS/Linux 공통.
 *
 *   node infrastructure/scripts/ai-server.mjs dev    # uvicorn --reload (127.0.0.1:8000)
 *   node infrastructure/scripts/ai-server.mjs test   # pytest
 *   node infrastructure/scripts/ai-server.mjs lint   # ruff check
 *
 * Python 인터프리터 탐색 순서:
 *   1) 환경변수 AI_PYTHON (직접 지정)
 *   2) apps/ai-server/.venv/Scripts/python.exe (Windows) 또는 .venv/bin/python (macOS/Linux)
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const aiDir = path.join(root, 'apps', 'ai-server');
const venvPython =
  process.platform === 'win32'
    ? path.join(aiDir, '.venv', 'Scripts', 'python.exe')
    : path.join(aiDir, '.venv', 'bin', 'python');
const python = process.env.AI_PYTHON || venvPython;

const commands = {
  dev: ['-m', 'uvicorn', 'app.main:app', '--reload', '--host', '127.0.0.1', '--port', process.env.AI_PORT || '8000'],
  test: ['-m', 'pytest'],
  lint: ['-m', 'ruff', 'check', '.'],
};

const [task, ...extra] = process.argv.slice(2);
if (!commands[task]) {
  console.error(`사용법: node infrastructure/scripts/ai-server.mjs <${Object.keys(commands).join('|')}>`);
  process.exit(2);
}

if (!existsSync(python)) {
  console.error(
    [
      `[ai-server] Python 가상환경을 찾을 수 없습니다: ${path.relative(root, python)}`,
      '',
      '  Python 3.11 설치 후 apps/ai-server 에서 가상환경을 만드세요.',
      '  Windows (PowerShell):',
      '    py -3.11 -m venv .venv',
      '    .\\.venv\\Scripts\\python.exe -m pip install -r requirements.txt -r requirements-dev.txt',
      '  macOS / Linux:',
      '    python3.11 -m venv .venv',
      '    ./.venv/bin/python -m pip install -r requirements.txt -r requirements-dev.txt',
      '',
      '  다른 인터프리터를 쓰려면 AI_PYTHON 환경변수에 경로를 지정하세요.',
    ].join('\n'),
  );
  process.exit(1);
}

const child = spawn(python, [...commands[task], ...extra], { cwd: aiDir, stdio: 'inherit' });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
