#!/usr/bin/env node
/* global document:readonly */
/**
 * 基于当前分支（release/2.5.11）实时构建 Go 应用与最新 React 视图，
 * 在完全隔离的演示环境中通过 Playwright + Chrome 拍摄 2x（2560×1888）最新宣传截图：
 *   - agent-board.png
 *   - workspace.png
 *   - models-gateway.png
 *   - permission-modes.png
 *   - theme-alabaster.png / theme-crystal.png / theme-charcoal.png / theme-obsidian.png
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROMO_ROOT = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(PROMO_ROOT, '..');
const OUT_DIR = path.join(PROMO_ROOT, 'public', 'screenshots');

const requireFromRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = requireFromRepo('playwright');

const { buildGoApp, freePort, startGoApp } = await import(
  path.join(REPO_ROOT, 'scripts', 'site-screenshots', 'go-app.mjs')
);
const { startMockLlm } = await import(
  path.join(REPO_ROOT, 'scripts', 'site-screenshots', 'mock-llm.mjs')
);

const VIEWPORT = { width: 1280, height: 944 };
const SCALE = 2;

function makeDemoProject(home) {
  const dir = path.join(home, 'projects', 'nomi-ai');
  fs.mkdirSync(path.join(dir, 'src', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "nomi-ai", "version": "2.5.11" }\n');
  fs.writeFileSync(
    path.join(dir, 'src', 'cli', 'a.ts'),
    'export function retryWithBackoff(name: string) {\n  return name;\n}\n',
  );
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      stdio: 'ignore',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    });
  try {
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-qm', 'init');
  } catch {
    // ignore git init failures
  }
  return dir;
}

function isolatePath(home, realHome) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const keep = [];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    if (!dir.startsWith(realHome)) {
      keep.push(dir);
      continue;
    }
    for (const name of ['node', 'npm', 'npx', 'pnpm', 'corepack', 'git']) {
      const src = path.join(dir, name);
      const dst = path.join(bin, name);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.symlinkSync(src, dst);
    }
  }
  process.env.PATH = [bin, ...keep].join(path.delimiter);
}

function makePrivacyGuard(realHome, realUser) {
  const needles = [realHome, `/Users/${realUser}`, `\\Users\\${realUser}`];
  if (realUser.length >= 4 && !/^(nomi|demo|user|admin|root)$/i.test(realUser)) {
    needles.push(realUser);
  }
  return async (page, name) => {
    const text = await page.evaluate(() => {
      const values = [...document.querySelectorAll('input, textarea')].map((el) => el.value);
      const titles = [...document.querySelectorAll('[title]')].map((el) =>
        el.getAttribute('title'),
      );
      return [document.body.innerText, ...values, ...titles].join('\n');
    });
    const hit = needles.find((n) => n && text.toLowerCase().includes(n.toLowerCase()));
    if (hit) throw new Error(`[capture] privacy leak detected on ${name}: ${hit.slice(0, 4)}…`);
  };
}

async function waitChatReady(page) {
  const back = page.getByRole('button', { name: '返回对话' });
  const chats = page.getByTestId('nav-chats');
  const candidates = [
    page.getByRole('textbox', { name: '消息输入框' }),
    page.getByRole('button', { name: '跳过引导' }),
    back,
    chats,
  ];
  for (let t = 0; t < 35_000; t += 300) {
    for (const c of candidates) {
      if (
        await c
          .first()
          .isVisible()
          .catch(() => false)
      ) {
        return;
      }
    }
    await page.waitForTimeout(300);
  }
  throw new Error('chat window did not become ready');
}

async function ensureMode(page, targetMode) {
  const btn = page.getByTestId('mode-switch');
  await btn.waitFor({ state: 'visible', timeout: 10_000 });
  const cur = await btn.getAttribute('data-mode');
  if (cur !== targetMode) {
    await btn.click();
    await page.waitForTimeout(900);
  }
}

async function newCliChat(page, endpoint) {
  const id = { 'Claude Code': 'claude', Codex: 'codex', Gemini: 'gemini' }[endpoint];
  const rail = id && page.getByTestId(`endpoint-filter-${id}`);
  if (rail && (await rail.isVisible().catch(() => false))) {
    const hadChats = /个对话/.test((await rail.getAttribute('aria-label')) ?? '');
    await rail.click();
    await page.waitForTimeout(800);
    if (!hadChats) return;
  }
  const inProject = page.getByTestId('workspace-new-chat').first();
  if (id && (await inProject.isVisible().catch(() => false))) {
    await inProject.click();
  } else {
    await page.getByRole('button', { name: '新对话' }).first().click();
  }
  const item = page.getByRole('menuitem', { name: endpoint });
  await item
    .waitFor({ state: 'visible', timeout: 2500 })
    .then(() => item.click())
    .catch(() => {});
  await page.waitForTimeout(900);
}

async function sendPrompt(page, text, waitMs) {
  const box = page.getByRole('textbox', { name: '消息输入框' });
  await box.click();
  await box.fill(text);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(waitMs);
}

async function snap(page, guard, filename) {
  await page.mouse.move(4, VIEWPORT.height - 4);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(500);
  await guard(page, filename);
  const outPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: outPath });
  console.info(`[capture] saved ${filename}`);
}

async function main() {
  const realHome = os.homedir();
  const realUser = os.userInfo().username;
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch(
    fs.existsSync(chromePath) ? { executablePath: chromePath } : undefined,
  );

  const work = fs.realpathSync(fs.mkdtempSync(path.join('/tmp', 'nomi-promo-')));
  const version = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;

  console.info(`[capture] building Go app + frontend (${version})...`);
  const bin = buildGoApp({ root: REPO_ROOT, work, version });

  const home = path.join(work, 'home');
  fs.mkdirSync(home, { recursive: true });
  const project = makeDemoProject(home);
  const defaultCwd = path.join(home, 'Documents', 'nomi');
  fs.mkdirSync(defaultCwd, { recursive: true });

  const harnessDir = path.join(work, 'data', 'Nomi', 'harness');
  fs.mkdirSync(harnessDir, { recursive: true });
  fs.writeFileSync(
    path.join(harnessDir, 'recent-cwds.json'),
    JSON.stringify([defaultCwd, project]),
  );

  fs.mkdirSync(path.join(work, 'data', 'Nomi', 'gateway'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'data', 'Nomi', 'gateway', 'store.json'),
    JSON.stringify({ version: 1, port: await freePort() }),
  );

  isolatePath(home, realHome);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  for (const k of [
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'GEMINI_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
  ]) {
    delete process.env[k];
  }

  fs.cpSync(path.join(REPO_ROOT, 'scripts', 'mock-cli'), path.join(work, 'scripts', 'mock-cli'), {
    recursive: true,
  });
  Object.assign(process.env, {
    NOMI_USE_MOCK_CLI: '1',
    NOMI_MOCK_SHOWCASE: '1',
    NOMI_MOCK_TOOLS: 'rich',
    NOMI_MOCK_STEP_MS: '120',
    NOMI_MOCK_CLAUDE_REPLY:
      '已给 retryWithBackoff 加上可配置的重试次数，补上了 2 个单测，lint 也通过了。',
    NOMI_MOCK_CODEX_REPLY: 'README 的安装步骤已整理成表格，按系统分成四行，链接都核对过了。',
    NOMI_MOCK_SLOW_PROMPT: '偶尔超时',
    NOMI_MOCK_FIRST_TOKEN_MS: '3600000',
    NOMI_MOCK_DELAY_MS: '3600000',
  });

  const llm = await startMockLlm();
  const dev = await startGoApp({
    bin,
    work,
    locale: 'zh-CN',
  });

  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: SCALE,
    locale: 'zh-CN',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const guard = makePrivacyGuard(realHome, realUser);

  try {
    await page.goto(dev.chatPageUrl);
    await waitChatReady(page);
    await page.addStyleTag({
      content: '[data-testid="endpoint-info-card"]{display:none!important}',
    });

    // 1. 跳过首次引导
    const skip = page.getByRole('button', { name: '跳过引导' });
    if (await skip.isVisible().catch(() => false)) {
      await skip.click();
      await page.waitForTimeout(800);
    }
    await page
      .getByRole('button', { name: '隐藏' })
      .click({ timeout: 2500 })
      .catch(() => {});

    // 2. 配置演示模型供应商并截取新版「模型与 Agents」设置页
    await page
      .getByRole('navigation', { name: '应用入口' })
      .getByRole('button', { name: '设置' })
      .click();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: '模型与 Agents', exact: true }).first().click();
    await page.waitForTimeout(900);

    // 切到三方模型标签并添加演示 DeepSeek 供应商
    const providersTab = page.getByRole('tab', { name: /三方|供应商/ }).first();
    if (await providersTab.isVisible().catch(() => false)) {
      await providersTab.click();
      await page.waitForTimeout(700);
    }
    await page.getByTestId('models-preset-custom').click();
    await page.getByRole('textbox', { name: '地址' }).fill(llm.baseUrl);
    await page.getByRole('textbox', { name: '名称（可选）' }).fill('DeepSeek');
    await page.getByRole('textbox', { name: 'API Key' }).fill('sk-demo-0000000000000000a1f3');
    await page.getByRole('button', { name: '检测并保存' }).click();
    await page
      .getByRole('button', { name: '确定' })
      .click({ timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(1500);

    // 切回「任务与成本路由」或保留在模型页拍 models-gateway.png（路由页包含最新模型+代理概览）
    const routingTab = page.getByRole('tab', { name: /路由/ }).first();
    if (await routingTab.isVisible().catch(() => false)) {
      await routingTab.click();
      await page.waitForTimeout(900);
    }
    await snap(page, guard, 'models-gateway.png');

    // 3. 返回对话 -> 切换至 CLI 模式 -> 建项目 -> 发会话
    await page.getByTestId('nav-chats').click();
    await page.waitForTimeout(900);
    await ensureMode(page, 'cli');

    // 创建项目 nomi-ai
    const newProjBtn = page.getByTestId('new-project').first();
    if (await newProjBtn.isVisible().catch(() => false)) {
      await newProjBtn.click();
      const dlg = page.getByTestId('project-dialog');
      await dlg.waitFor({ timeout: 8000 });
      await dlg.getByTestId('project-name').fill('nomi-ai');
      await dlg.getByTestId('project-add-recent-toggle').click();
      await page.getByTestId('project-add-recent').first().click();
      await dlg.getByTestId('project-submit').click();
      await page.waitForTimeout(1500);
    }

    // 主会话：Claude Code 产生实际 Diff 与变更（用于 workspace.png、permission-modes.png 与 4 款主题图）
    await newCliChat(page, 'Claude Code');
    await sendPrompt(
      page,
      '给网关的 retryWithBackoff 加上可配置的重试次数，补上单测并跑一下 lint',
      8500,
    );

    // 展开右侧多标签工作区（点击消息卡片上的「查看变更」或「展开变更栏」）
    const viewDiffBtn = page.getByRole('button', { name: /查看变更|展开变更栏/ }).first();
    if (await viewDiffBtn.isVisible().catch(() => false)) {
      await viewDiffBtn.click();
      await page.waitForTimeout(1200);
    }
    await snap(page, guard, 'workspace.png');

    // 4. 在当前最新 2.5.11 工作台画面下，实拍 4 款光学棱镜主题对比图
    const themePresets = [
      { file: 'theme-alabaster.png', scheme: 'light', theme: 'alabaster', tone: 'amber', camp: '' },
      { file: 'theme-crystal.png', scheme: 'light', theme: 'crystal', tone: 'cobalt', camp: '' },
      {
        file: 'theme-charcoal.png',
        scheme: 'dark',
        theme: 'charcoal',
        tone: 'follow-model',
        camp: 'claude',
      },
      { file: 'theme-obsidian.png', scheme: 'dark', theme: 'obsidian', tone: 'iris', camp: '' },
    ];
    for (const t of themePresets) {
      await page.emulateMedia({ colorScheme: t.scheme });
      await page.evaluate(({ theme, tone, camp }) => {
        const el = document.documentElement;
        el.setAttribute('data-theme', theme);
        el.setAttribute('data-accent-tone', tone);
        if (camp) el.setAttribute('data-model-camp', camp);
        else el.removeAttribute('data-model-camp');
      }, t);
      await page.waitForTimeout(700);
      await snap(page, guard, t.file);
    }

    // 还原默认暖雪花白主题
    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'alabaster');
      document.documentElement.removeAttribute('data-accent-tone');
      document.documentElement.removeAttribute('data-model-camp');
    });
    await page.waitForTimeout(500);

    // 5. 打开五档权限模式菜单拍 permission-modes.png
    const permBtn = page.getByRole('button', { name: /权限模式/ });
    await permBtn.click();
    await page.getByRole('menuitemradio', { name: /^自动改文件/ }).click();
    await page.waitForTimeout(600);
    await permBtn.click();
    await page.waitForTimeout(700);
    // 这里不要 blur/点空白以免菜单关闭
    await guard(page, 'permission-modes.png');
    await page.screenshot({ path: path.join(OUT_DIR, 'permission-modes.png') });
    console.info('[capture] saved permission-modes.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // 6. 新建多个任务使 Agent 看板饱满（1 已完成 + 2 进行中）
    await newCliChat(page, 'Codex');
    await sendPrompt(page, '把 README 里的安装步骤整理成表格', 5500);
    await newCliChat(page, 'Claude Code');
    await sendPrompt(page, '重构网关的重试逻辑，再查查集成测试为什么偶尔超时', 2500);
    await newCliChat(page, 'Gemini');
    await sendPrompt(page, '看一下 scheduler 的单测为什么偶尔超时', 2500);

    // 点开「Agent 看板」（顶栏负载指示或左侧导航栏第 3 个图标）
    const fleetBtn = page.getByRole('button', { name: /^(Agent 看板|Agents)/ }).first();
    if (await fleetBtn.isVisible().catch(() => false)) {
      await fleetBtn.click();
    } else {
      await page.locator('[data-testid="app-rail"] nav button').nth(2).click();
    }
    await page.waitForTimeout(2200);
    await snap(page, guard, 'agent-board.png');
  } finally {
    await browser.close();
    await dev.stop();
    await llm.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

await main();
