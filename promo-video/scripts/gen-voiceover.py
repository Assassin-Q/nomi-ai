#!/usr/bin/env python3
"""
使用与主仓库 scripts/voice/gen.py 相同的微软晓伊音色（zh-CN-XiaoyiNeural）
为 Nomi Agents 宣传片生成 7 幕配音 MP3（含光学棱镜视觉与流光配色专题），
并用 ffprobe 测量精确时长，输出 TypeScript 元数据到 promo-video/src/data/narration.ts。
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROMO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
AUDIO_DIR = os.path.join(PROMO_ROOT, "public", "audio")
DATA_OUT = os.path.join(PROMO_ROOT, "src", "data", "narration.ts")

VOICE = "zh-CN-XiaoyiNeural"
RATE = "-2%"
PITCH = "+0Hz"
VOLUME = "+0%"
FPS = 30
TRANSITION_FRAMES = 15

SCENES = [
    {
        "id": "scene-1",
        "key": "intro",
        "title": "Nomi·诺米 — 本地优先的 Agent 工作台",
        "subtitle": "你好，我是 Nomi·诺米！欢迎来到 Nomi Agents 工作台。把多种 AI 编程助手放进同一张桌面看板，让每一种 AI 能力，都为你所用。",
        "spoken": "你好，我是诺米！欢迎来到诺米 Agents 工作台。把多种 AI 编程助手放进同一张桌面看板，让每一种 AI 能力，都为你所用。",
        "bubble": "你好，我是 Nomi·诺米！\n带你看看 Nomi Agents 工作台～",
        "gesture": "hello",
        "mood": "happy",
        "padBeforeSec": 0.6,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-2",
        "key": "agents-modes",
        "title": "8 大内置 CLI + 双模式自由切换",
        "subtitle": "Nomi 内置支持 Claude Code、Codex、Gemini CLI、Antigravity CLI 等八款终端助手，并兼容外部 ACP 接入。主对话可直选官方 CLI 底座，右上角还能在 Agents 模式与 CLI 模式间一键切换。",
        "spoken": "诺米内置支持 Claude Code、Codex、Gemini CLI、Antigravity CLI 等八款终端助手，并兼容外部 ACP 接入。主对话可直选官方 CLI 底座，右上角还能在 Agents 模式与 CLI 模式间一键切换。",
        "bubble": "8 大内置 CLI 随选随用，\nAgents / CLI 双模式一键切换。",
        "gesture": "explain",
        "mood": "neutral",
        "padBeforeSec": 0.5,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-3",
        "key": "agent-board",
        "title": "Agent 看板：多会话并行与内存守护",
        "subtitle": "在 Agent 看板上，多个编码任务同时推进，谁在运行、做到哪了、CPU 和内存占用一目了然。系统还会自动开启内存守护，资源紧张时暂停调度，缓解后再从断点接着跑。",
        "spoken": "在 Agent 看板上，多个编码任务同时推进，谁在运行、做到哪了、CPU 和内存占用一目了然。系统还会自动开启内存守护，资源紧张时暂停调度，缓解后再从断点接着跑。",
        "bubble": "多任务并行状态一眼看清，\n内存紧张时会自动暂停与恢复。",
        "gesture": "work",
        "mood": "neutral",
        "padBeforeSec": 0.5,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-4",
        "key": "workspace",
        "title": "统一多标签侧边工作区",
        "subtitle": "写完代码也不用切走。右侧工作区集中了 Git 变更审查、项目文件引用、分屏交互式终端、运行轨迹审计，以及原生内嵌浏览器。完整过程还能一键导出为 Markdown 或 JSON。",
        "spoken": "写完代码也不用切走。右侧工作区集中了 Git 变更审查、项目文件引用、分屏交互式终端、运行轨迹审计，以及原生内嵌浏览器。完整过程还能一键导出为 Markdown 或 JSON。",
        "bubble": "Diff 审查、文件、终端、轨迹与浏览器，\n全部收进同一个右侧工作区。",
        "gesture": "eureka",
        "mood": "happy",
        "padBeforeSec": 0.5,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-5",
        "key": "optical-themes",
        "title": "光学棱镜视觉 · 流光配色系统",
        "subtitle": "全新光学棱镜界面，内置暖雪花白、日光晶白、温润炭黑与黑曜深黑四款主题。搭配钴蓝、鸢尾紫、琥珀金等流光强调色，还能跟随模型阵营自动切换光感，加上浅水波上下文试管与毛玻璃浮窗，长时间使用同样舒适。",
        "spoken": "全新光学棱镜界面，内置暖雪花白、日光晶白、温润炭黑与黑曜深黑四款主题。搭配钴蓝、鸢尾紫、琥珀金等流光强调色，还能跟随模型阵营自动切换光感，加上浅水波上下文试管与毛玻璃浮窗，长时间使用同样舒适。",
        "bubble": "四款光学棱镜主题 + 流光强调色，\n还能随模型阵营自动切换光感。",
        "gesture": "explain",
        "mood": "happy",
        "padBeforeSec": 0.5,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-6",
        "key": "gateway-safety",
        "title": "统一模型网关 & 本机安全沙箱",
        "subtitle": "模型只接一次，本机统一网关自动互转四种主流协议，官方、第三方和本地模型都能用，不改 CLI 全局配置。还有五档权限与系统沙箱，隔离密钥和敏感目录，数据只留在你自己的电脑上。",
        "spoken": "模型只接一次，本机统一网关自动互转四种主流协议，官方、第三方和本地模型都能用，不改 CLI 全局配置。还有五档权限与系统沙箱，隔离密钥和敏感目录，数据只留在你自己的电脑上。",
        "bubble": "模型只接一次，协议自动互转；\n系统沙箱与五档权限守住本机边界。",
        "gesture": "think",
        "mood": "relaxed",
        "padBeforeSec": 0.5,
        "padAfterSec": 0.9,
    },
    {
        "id": "scene-7",
        "key": "outro",
        "title": "轻量 Go 内核 · 桌面角色可选",
        "subtitle": "基于 Go 内核与 Wails 原生界面，安装包只有二十五兆左右。桌面角色完全可选，需要时叫我，不需要随时关掉。现在就试试 Nomi 吧～",
        "spoken": "基于 Go 内核与 Wails 原生界面，安装包只有二十五兆左右。桌面角色完全可选，需要时叫我，不需要随时关掉。现在就试试诺米吧～",
        "bubble": "约 25 MB 原生轻量体验，\n需要时叫我，现在就来试试吧～",
        "gesture": "cheer",
        "mood": "happy",
        "padBeforeSec": 0.5,
        "padAfterSec": 1.6,
    },
]


def probe_duration(path: str) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            path,
        ],
        text=True,
    )
    return round(float(out.strip()), 3)


async def synth_all() -> None:
    import edge_tts

    os.makedirs(AUDIO_DIR, exist_ok=True)
    for scene in SCENES:
        mp3_path = os.path.join(AUDIO_DIR, f"{scene['id']}.mp3")
        print(f"Synthesizing {scene['id']} ({VOICE})...")
        for attempt in range(3):
            try:
                comm = edge_tts.Communicate(
                    scene["spoken"],
                    VOICE,
                    rate=RATE,
                    pitch=PITCH,
                    volume=VOLUME,
                )
                await comm.save(mp3_path)
                break
            except Exception as err:
                if attempt == 2:
                    raise
                print(f"Retry {scene['id']}: {err}", file=sys.stderr)
                await asyncio.sleep(1.0)


def write_narration_ts() -> None:
    os.makedirs(os.path.dirname(DATA_OUT), exist_ok=True)
    items = []
    for s in SCENES:
        mp3_path = os.path.join(AUDIO_DIR, f"{s['id']}.mp3")
        dur = probe_duration(mp3_path)
        total_sec = s["padBeforeSec"] + dur + s["padAfterSec"]
        is_last = s["id"] == f"scene-{len(SCENES)}"
        duration_frames = math.ceil(total_sec * FPS) + (0 if is_last else TRANSITION_FRAMES)
        audio_start_frame = round(s["padBeforeSec"] * FPS)
        audio_frames = math.ceil(dur * FPS)
        items.append(
            {
                "id": s["id"],
                "key": s["key"],
                "title": s["title"],
                "subtitle": s["subtitle"],
                "bubble": s["bubble"],
                "gesture": s["gesture"],
                "mood": s["mood"],
                "audioFile": f"audio/{s['id']}.mp3",
                "audioDurationSec": dur,
                "audioStartFrame": audio_start_frame,
                "audioFrames": audio_frames,
                "durationInFrames": duration_frames,
            }
        )

    total_frames = sum(x["durationInFrames"] for x in items) - TRANSITION_FRAMES * (len(items) - 1)
    ts = f"""// Auto-generated by scripts/gen-voiceover.py — do not edit manually.
export interface SceneNarration {{
  id: string;
  key: string;
  title: string;
  subtitle: string;
  bubble: string;
  gesture: string;
  mood: 'happy' | 'neutral' | 'relaxed';
  audioFile: string;
  audioDurationSec: number;
  audioStartFrame: number;
  audioFrames: number;
  durationInFrames: number;
}}

export const VIDEO_FPS = {FPS};
export const TRANSITION_FRAMES = {TRANSITION_FRAMES};
export const TOTAL_DURATION_FRAMES = {total_frames};

export const SCENE_NARRATIONS: SceneNarration[] = {json.dumps(items, ensure_ascii=False, indent=2)};
"""
    with open(DATA_OUT, "w", encoding="utf-8") as f:
        f.write(ts)
    print(f"Wrote {DATA_OUT} (total {total_frames} frames = {total_frames / FPS:.2f}s)")


async def main() -> None:
    await synth_all()
    write_narration_ts()


if __name__ == "__main__":
    asyncio.run(main())
