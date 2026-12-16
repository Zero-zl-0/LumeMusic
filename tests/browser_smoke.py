"""Run after npm run build with Python Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


def main():
    handler = partial(SimpleHTTPRequestHandler, directory=str(ROOT / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as driver:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = driver.chromium.launch()
        try:
            page = browser.new_page(viewport={"width": 1360, "height": 888}, reduced_motion="reduce")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.set_default_timeout(8000)
            page.add_init_script("""if(!localStorage.getItem('glass-playlists')){
              const base={id:'1',artist:'演唱者',duration:150,album:''}
              localStorage.setItem('glass-playlists',JSON.stringify({'mix:test':{
                id:'mix:test',title:'混合测试',tracks:[
                  {...base,platform:'netease',title:'云端',vip:true},
                  {...base,platform:'qq',title:'清晨',vip:true}
                ]}}))
            }""")
            page.goto(f"http://127.0.0.1:{server.server_port}/")
            expect(page.locator(".shell.light")).to_be_visible()
            field = page.locator(".search input")
            for term in ("清晨", "云端", "清晨"):
                field.fill(term)
                field.press("Enter")
                expect(page.locator(".results-heading h1")).to_have_text(term)
            expect(page.locator(".platform-tabs button")).to_have_count(6)
            page.locator(".platform-tabs").get_by_text("我的曲库", exact=True).click()
            expect(page.locator("main .song")).to_contain_text("清晨")
            page.reload()
            field.click()
            expect(page.locator(".recent-row span")).to_have_text(["清晨", "云端"])
            field.press("ArrowDown")
            field.press("ArrowDown")
            field.press("Enter")
            expect(page.locator(".results-heading h1")).to_have_text("云端")
            field.click()
            page.get_by_label("删除搜索记录 云端").click()
            expect(page.locator(".recent-row span")).to_have_text(["清晨"])
            page.get_by_text("清空", exact=True).click()
            page.get_by_text("确认清空", exact=True).click()
            page.reload()
            field.click()
            expect(page.locator(".recent-row")).to_have_count(0)
            field.press("Escape")
            page.get_by_text("立即播放", exact=True).click()
            expect(page.locator("footer.playing")).to_be_visible()
            page.get_by_title("下一首", exact=True).click()
            expect(page.locator("footer")).to_contain_text("深海回响")
            page.locator(".dock .timeline input").press("End")
            expect(page.locator("footer")).to_contain_text("花与微光")
            page.get_by_title("展开播放页", exact=True).click()
            disc = page.locator(".record-spin")
            expect(disc).to_have_css("border-radius", "50%")
            expect(disc).to_have_css("animation-name", "none")
            page.emulate_media(reduced_motion="no-preference")
            expect(disc).to_have_css("animation-play-state", "running")
            page.locator(".record").click()
            expect(disc).to_have_css("animation-play-state", "paused")
            # The compositor can take a moment to settle on the paused frame.
            page.wait_for_timeout(150)
            angle = disc.evaluate("el=>getComputedStyle(el).transform")
            page.wait_for_timeout(250)
            assert angle == disc.evaluate("el=>getComputedStyle(el).transform")
            page.locator(".record").click()
            expect(disc).to_have_css("animation-play-state", "running")
            page.wait_for_timeout(250)
            assert angle != disc.evaluate("el=>getComputedStyle(el).transform")
            page.locator(".listening-tabs button").last.click()
            expect(page.locator(".comments-empty")).to_contain_text("没有关联在线曲库")
            expect(page.locator("footer.playing")).to_be_visible()
            page.locator(".listening-tabs button").first.click()
            page.emulate_media(reduced_motion="reduce")
            page.locator(".immersive input[type=file]").set_input_files({
                "name": "local.lrc", "mimeType": "text/plain",
                "buffer": b"[00:00.00]A line\n[00:15.00]B line",
            })
            expect(page.locator(".lyrics .focus")).to_have_text("A line")
            page.locator(".lyrics button").last.click()
            expect(page.locator(".lyrics .focus")).to_have_text("B line")
            page.set_viewport_size({"width": 820, "height": 500})
            expect(page.locator(".big-disc .play")).to_be_in_viewport()
            expect(page.locator(".turntable")).to_be_in_viewport()
            page.set_viewport_size({"width": 1360, "height": 888})
            page.get_by_title("收起播放页").click()
            page.get_by_title("暂停", exact=True).first.click()
            page.locator(".now .icon").click()
            page.reload()
            page.get_by_text("我喜欢的", exact=True).first.click()
            expect(page.locator("main .song")).to_contain_text("花与微光")
            page.get_by_text("音源管理", exact=True).click()
            page.locator("dialog input[type=file]").set_input_files(ROOT / "examples/diagnostic.js")
            page.get_by_text("确认导入", exact=True).click()
            diagnostic = page.locator("dialog .provider").filter(has_text="LumeMusic 自检")
            diagnostic.get_by_title("状态检测").click()
            expect(diagnostic).to_contain_text("响应正常")
            page.locator("dialog input[type=file]").set_input_files(ROOT / "examples/lx-diagnostic.js")
            page.get_by_text("确认导入", exact=True).click()
            lx = page.locator("dialog .provider").filter(has_text="LX 自检")
            lx.get_by_title("状态检测").click()
            expect(lx).to_contain_text("LX 初始化正常")
            page.get_by_title("关闭", exact=True).click()
            page.get_by_text("混合测试", exact=True).click()
            expect(page.locator(".song .vip")).to_have_count(2)
            # Built-in LX sources cover all four platforms, so both VIP badges
            # offer LX playback and an external link to the official song page.
            cloud = page.locator(".song").filter(has_text="云端")
            qq = page.locator(".song").filter(has_text="清晨")
            expect(cloud.locator(".vip-site")).to_be_visible()
            expect(qq.locator(".vip-site")).to_be_visible()
            expect(qq.locator(".vip")).to_have_attribute("title", "优先使用洛雪音源播放")
            cloud.locator(".vip-site").click()
            expect(page.locator(".toast")).to_contain_text("请在客户端内打开官方网页")
            expect(page.locator("footer.playing")).to_have_count(0)
            page.get_by_text("导出歌单", exact=True).click()
            page.locator("dialog .tabs").get_by_text("QQ 音乐", exact=True).click()
            with page.expect_download() as job:
                page.get_by_text("导出 TXT", exact=True).click()
            assert job.value.path().read_text(encoding="utf-8-sig").strip() == "清晨 - 演唱者"
            expect(page.locator(".export-status")).to_contain_text("已导出 1 首")
            expect(page.locator(".skipped p")).to_contain_text("云端")
            expect(page.locator(".skipped p")).to_contain_text("网易云音乐")
            page.get_by_title("关闭", exact=True).click()
            page.get_by_title("设置", exact=True).click()
            page.get_by_role("switch", name="浅色模式").click()
            source = page.locator("dialog .option").filter(has_text="更新源")
            expect(source).to_be_visible()
            expect(source.locator("button")).to_have_text(["GitHub 官方", "GitHub 镜像"])
            source.get_by_text("GitHub 镜像", exact=True).click()
            expect(source.get_by_text("GitHub 镜像", exact=True)).to_have_class("chosen")
            expect(source.get_by_text("GitHub 官方", exact=True)).not_to_have_class("chosen")
            page.reload()
            expect(page.locator(".shell.dark")).to_be_visible()
            assert (
                page.evaluate(
                    "()=>JSON.parse(localStorage.getItem('lumemusic-settings')).main.updateSource"
                )
                == "mirror"
            )
            page.get_by_text("发现音乐", exact=True).click()
            page.set_viewport_size({"width": 390, "height": 844})
            expect(page.locator(".phone-tabs")).to_be_visible()
            assert not errors, errors
        finally:
            browser.close()
            server.shutdown()


if __name__ == "__main__":
    main()
