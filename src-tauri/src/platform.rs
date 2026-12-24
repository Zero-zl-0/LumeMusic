use url::Url;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Netease,
    Qq,
    Kugou,
    Kuwo,
}
impl Platform {
    pub fn recommendation_script(
        self,
        request_id: &str,
        playlists: bool,
        heartbeat: bool,
    ) -> Result<String, String> {
        if heartbeat && (playlists || !matches!(self, Self::Netease)) {
            return Err("心动模式仅支持网易云音乐".into());
        }
        Ok(format!(
            "window.__lumeDailyRequest = {request_id:?}; window.__lumePlaylists = {playlists}; window.__lumeHeartbeat = {heartbeat}; {}",
            include_str!("daily.js")
        ))
    }

    pub fn site(
        self,
    ) -> (
        &'static str,
        &'static str,
        &'static str,
        &'static [&'static str],
    ) {
        match self {
            Self::Netease => (
                "netease",
                "网易云音乐",
                "https://music.163.com/#/my/m/music/playlist",
                &["music.163.com", "reg.163.com", "passport.163.com"],
            ),
            Self::Qq => (
                "qq",
                "QQ 音乐",
                "https://y.qq.com/n/ryqq/profile",
                &[
                    "y.qq.com",
                    "ptlogin2.qq.com",
                    "xui.ptlogin2.qq.com",
                    "ui.ptlogin2.qq.com",
                    "ssl.ptlogin2.qq.com",
                    "graph.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
            Self::Kugou => (
                "kugou",
                "酷狗音乐",
                "https://www.kugou.com/",
                &[
                    "kugou.com",
                    "ptlogin2.qq.com",
                    "xui.ptlogin2.qq.com",
                    "ui.ptlogin2.qq.com",
                    "ssl.ptlogin2.qq.com",
                    "graph.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
            Self::Kuwo => (
                "kuwo",
                "酷我音乐",
                "https://www.kuwo.cn/",
                &[
                    "kuwo.cn",
                    "ptlogin2.qq.com",
                    "xui.ptlogin2.qq.com",
                    "ui.ptlogin2.qq.com",
                    "ssl.ptlogin2.qq.com",
                    "graph.qq.com",
                    "connect.qq.com",
                    "open.weixin.qq.com",
                ],
            ),
        }
    }
    pub fn song(self, id: &str) -> Result<String, String> {
        if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("歌曲 ID 不受支持".into());
        }
        Ok(match self {
            Self::Netease => format!("https://music.163.com/#/song?id={id}"),
            Self::Qq => format!("https://y.qq.com/n/ryqq/songDetail/{id}"),
            Self::Kugou => format!("https://www.kugou.com/song/#hash={id}"),
            Self::Kuwo => format!("https://www.kuwo.cn/play_detail/{id}"),
        })
    }
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn allows(self, u: &Url) -> bool {
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && u.domain().is_some_and(|h| {
                self.site()
                    .3
                    .iter()
                    .any(|d| h == *d || h.ends_with(&format!(".{d}")))
            })
    }
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn label(self) -> String {
        format!("music-{}", self.site().0)
    }
}

// Only the project's GitHub pages may be opened from the in-app links.
pub fn allowed_link(url: &str) -> Option<Url> {
    const AUTHOR_PATH: &str = "/Zero-zl-0";
    let target = Url::parse(url).ok()?;
    let allowed = target.scheme() == "https"
        && target.port().is_none()
        && target.username().is_empty()
        && target.password().is_none()
        && target.domain() == Some("github.com")
        && (target.path() == AUTHOR_PATH || target.path().starts_with(&format!("{AUTHOR_PATH}/")));
    allowed.then_some(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_opens_project_links() {
        assert!(allowed_link("https://github.com/Zero-zl-0").is_some());
        assert!(allowed_link("https://github.com/Zero-zl-0/LumeMusic").is_some());
        assert!(allowed_link("https://github.com/Zero-zl-0/LumeMusic/releases/tag/v0.2.7").is_some());
        for url in [
            "http://github.com/Zero-zl-0/LumeMusic",
            "https://github.com/other/LumeMusic",
            "https://github.com/Zero-zl-0.evil.test/LumeMusic",
            "https://github.com/Zero-zl-0@localhost/LumeMusic",
            "https://github.com.evil.io/Zero-zl-0/LumeMusic",
            "javascript:alert(1)",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            assert!(allowed_link(url).is_none(), "{url}");
        }
    }
    #[test]
    fn isolated_sites() {
        let p = Platform::Qq;
        assert!(p.allows(&Url::parse(&p.song("01abc").unwrap()).unwrap()));
        for url in [
            "https://y.qq.com.evil.org/",
            "http://y.qq.com/",
            "https://y.qq.com@localhost/",
            "https://music.163.com/",
        ] {
            assert!(!p.allows(&Url::parse(url).unwrap()))
        }
        assert!(p.song("../").is_err());
    }
}
