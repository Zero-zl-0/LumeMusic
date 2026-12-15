"""Run after npm run build. Exercise the desktop UI with a simulated Tauri bridge."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BRIDGE = """
window.isTauri = true
window.account = '早安'
window.publicCalls = []
window.__TAURI_INTERNALS__ = {
 metadata: {currentWindow:{label:'main'},currentWebview:{label:'main'}},
 transformCallback:()=>1, unregisterCallback:()=>{},
 invoke:async (cmd,args)=>{
   const p = args?.platform
   if(cmd==='open_platform'){window.account='回归';return}
   if(cmd==='platform_lists')return null
   if(cmd==='platform_login') return p==='kuwo'||!window.account?{logged:false}:
     {logged:true,account:window.account,nickname:window.account,avatar:'https://p1.music.126.net/0.jpg'}
   if(cmd==='platform_daily'){
     if(args.playlists) return JSON.stringify(p==='kugou'?[]:Array.from({length:12},(_,i)=>({
       id:String(i+1),title:window.account+' · '+['午后的咖啡馆','日落之前','在海边听风','城市漫游','晚安电台','夏日光影'][i%6],
       playCount:21400,trackCount:35,author:'音乐人',cover:'https://p1.music.126.net/'+(i%9)+'.jpg'
     })))
     return JSON.stringify([{id:12,name:'晚风',ar:[{name:'测试歌手'}],al:{picUrl:'https://p1.music.126.net/7.jpg'},dt:192000}])
   }
   if(cmd==='media_bytes')return (await fetch(new URL(args.url).pathname)).arrayBuffer()
   if(cmd==='http_proxy'){
     const url=args.request.url
     window.publicCalls.push(url)
     return {status:200,url,headers:{},binary:false,body:JSON.stringify({code:200,result:[{id:123,name:'公开歌单'}]})}
   }
   if(cmd==='plugin:sql|select')return []
   if(cmd==='plugin:sql|execute')return [0,0]
   if(cmd==='plugin:sql|load')return 'sqlite:test'
   return false
 }
}
"""
with ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(ROOT/"dist"))) as server, sync_playwright() as driver:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=driver.chromium.launch()
    page=browser.new_page(viewport={"width":1360,"height":870})
    page.set_default_timeout(6000)
    page.on("pageerror",lambda error: print(str(error)))
    page.add_init_script(BRIDGE)
    page.goto(f"http://127.0.0.1:{server.server_port}/")
    expect(page.locator(".platform-avatar img")).to_have_count(3)
    expect(page.locator(".discovery .card")).to_have_count(12)
    expect(page.locator(".spotlight-title")).to_have_text("每日推荐")
    expect(page.locator(".discovery .card img")).to_have_count(12)
    for width in (1360,970,390):
        page.set_viewport_size({"width":width,"height":870})
        assert page.locator(".discover-tabs").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert page.locator("main").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        (ROOT/".tools").mkdir(exist_ok=True)
        page.screenshot(path=str(ROOT/".tools"/f"discover-{width}.png"))
    page.set_viewport_size({"width":1360,"height":870})
    page.locator(".discover-tabs button").nth(2).click()
    expect(page.locator(".discover-note")).to_contain_text("平台暂未提供")
    page.locator(".discover-tabs button").first.click()
    page.evaluate("window.account='晚安'")
    page.get_by_text("刷新", exact=True).click()
    expect(page.locator(".discovery .card").first).to_contain_text("晚安")
    assert not any("personalized/playlist" in url for url in page.evaluate("window.publicCalls"))
    page.evaluate("window.account=''")
    page.get_by_text("刷新",exact=True).click()
    expect(page.locator(".spotlight-title")).to_have_text("公开歌单")
    expect(page.locator(".discover-tabs button").first.locator(".platform-avatar")).to_have_count(0)
    page.get_by_text("登录获取专属推荐",exact=True).click()
    expect(page.locator(".discovery .card").first).to_contain_text("回归")
    expect(page.locator(".discover-tabs button").first.locator(".platform-avatar")).to_have_count(1)
    browser.close()
    server.shutdown()
