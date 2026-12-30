#!/usr/bin/env python3
"""Record a ~2-minute demo video of 智慧分身 Memory OS."""

from __future__ import annotations

from pathlib import Path

from playwright.sync_api import sync_playwright

BASE_URL = "https://smart-clone.onrender.com"
OUTPUT_DIR = Path.home() / "Documents"
VIEWPORT = {"width": 960, "height": 540}


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport=VIEWPORT,
            record_video_dir=str(OUTPUT_DIR),
            record_video_size={"width": VIEWPORT["width"], "height": VIEWPORT["height"]},
        )
        page = context.new_page()

        # Scene 1: Landing on Chat hub
        page.goto(BASE_URL)
        page.wait_for_timeout(7000)

        # Scene 2: Chat - ask for review
        page.locator("textarea").first.fill("帮我复盘最近让我消耗的事情")
        page.wait_for_timeout(2000)
        page.locator("button:has-text('发送')").first.click()
        page.wait_for_timeout(7000)

        # Scene 3: Memory warehouse - show populated list
        page.locator("button[data-tab='memories']").first.click()
        page.wait_for_timeout(5000)
        page.mouse.wheel(0, 250)
        page.wait_for_timeout(3500)
        page.mouse.wheel(0, 250)
        page.wait_for_timeout(3500)

        # Scene 4: Add a new memory via the form
        page.locator("text=新增记忆").first.click()
        page.wait_for_timeout(2000)
        page.locator("#memory-summary").fill("今天和团队讨论了产品方向，争论很激烈但结果清晰")
        page.wait_for_timeout(1200)
        page.locator("#memory-emotion").fill("紧张但坚定")
        page.wait_for_timeout(1200)
        page.locator("#memory-insight").fill("清晰表达比一团和气更重要")
        page.wait_for_timeout(1200)
        page.locator("#memory-tags").fill("工作, 沟通")
        page.wait_for_timeout(1200)
        page.locator("#memory-form button[type='submit']").first.click()
        page.wait_for_timeout(6000)

        # Scene 5: Back to Chat, query the memory
        page.locator("button[data-tab='chat']").first.click()
        page.wait_for_timeout(4000)
        page.locator("textarea").first.fill("咖啡馆")
        page.wait_for_timeout(2000)
        page.locator("button:has-text('发送')").first.click()
        page.wait_for_timeout(7000)

        # Scene 6: Ask for a story
        page.locator("textarea").first.fill("给我讲一个关于今天的故事")
        page.wait_for_timeout(2000)
        page.locator("button:has-text('发送')").first.click()
        page.wait_for_timeout(8000)

        # Scene 7: Second chat - weekly review trigger
        page.locator("textarea").first.fill("帮我复盘这一周")
        page.wait_for_timeout(2000)
        page.locator("button:has-text('发送')").first.click()
        page.wait_for_timeout(8000)

        # Scene 8: Skill Registry
        page.locator("button[data-tab='skills']").first.click()
        page.wait_for_timeout(5000)
        page.mouse.wheel(0, 350)
        page.wait_for_timeout(3500)

        # Scene 9: Today's story page
        page.locator("button[data-tab='story']").first.click()
        page.wait_for_timeout(6000)

        # Scene 10: MCP tools
        page.locator("button[data-tab='tools']").first.click()
        page.wait_for_timeout(5000)

        # Scene 11: Audit log
        page.locator("button[data-tab='audit']").first.click()
        page.wait_for_timeout(5000)
        page.mouse.wheel(0, 300)
        page.wait_for_timeout(3500)

        # Scene 12: Settings page
        page.locator("button[data-tab='settings']").first.click()
        page.wait_for_timeout(5000)

        # Scene 13: Recording collection page
        page.locator("button[data-tab='recordings']").first.click()
        page.wait_for_timeout(5000)

        # Scene 14: Authorization & credentials
        page.locator("button[data-tab='trust']").first.click()
        page.wait_for_timeout(6000)

        # Scene 15: Closing shot back on Chat
        page.locator("button[data-tab='chat']").first.click()
        page.wait_for_timeout(7000)

        context.close()
        browser.close()

        videos = sorted(OUTPUT_DIR.glob("*.webm"), key=lambda p: p.stat().st_mtime, reverse=True)
        if videos:
            final = OUTPUT_DIR / "smart-clone-demo.webm"
            if videos[0].name != final.name:
                videos[0].rename(final)
            print(f"Saved: {final}")
        else:
            print("No video found")


if __name__ == "__main__":
    main()
