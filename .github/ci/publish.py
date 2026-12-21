"""Publish missing installers only. Preserve already published bytes and notes."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


def gh(*args):
    return subprocess.check_output(
        ["gh", "release", *args, "--repo", os.environ["GITHUB_REPOSITORY"]],
        encoding="utf-8", timeout=300,
    )


def version(tag):
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError(f"Invalid stable tag: {tag}")
    return tuple(map(int, tag[1:].split(".")))


def release_notes(tag):
    """Use the version section produced by tools/release.ps1, never a different release."""
    readme = Path("release-source/README.md")
    if not readme.is_file():
        return ""
    for section in re.split(r"^##[ \t]+", readme.read_text(encoding="utf-8"), flags=re.M)[1:]:
        heading, _, body = section.partition("\n")
        if heading.split(maxsplit=1)[:1] == [tag[1:]]:
            return body.strip()
    return ""


def publish():
    tag = os.environ["TAG"]
    current = version(tag)
    files = {}
    for platform, pattern in (
        ("windows", "*.exe"),
        ("android", "*.apk"),
        ("ios", "*.ipa"),
    ):
        if os.environ[platform.upper()] == "success":
            installer, = (Path("artifacts") / platform).glob(pattern)
            if installer.stat().st_size == 0:
                raise ValueError(f"Empty installer: {installer}")
            files[installer.name] = installer
    if not files:
        raise ValueError("No successful builds")

    releases = json.loads(gh("list", "--limit", "1000", "--json", "tagName,isLatest,isDraft"))
    existing = next((r for r in releases if r["tagName"] == tag), None)
    latest = next((r["tagName"] for r in releases if r["isLatest"]), None)
    hashes = {}
    if existing:
        assets = json.loads(gh("view", tag, "--json", "assets"))["assets"]
        for asset in assets:
            name = asset["name"]
            if not name.endswith((".exe", ".apk", ".ipa")):
                continue
            if not re.fullmatch(r"[\w.-]+", name) or not asset["size"]:
                raise ValueError(f"Invalid release asset: {name}")
            files.pop(name, None)
            digest = asset.get("digest") or ""
            if re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
                hashes[name] = digest[7:]
            else:
                with tempfile.TemporaryDirectory() as directory:
                    gh("download", tag, "--pattern", name, "--dir", directory)
                    hashes[name] = hashlib.sha256((Path(directory) / name).read_bytes()).hexdigest()

    for name, path in files.items():
        hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    sums = Path("SHA256SUMS.txt")
    sums.write_text("".join(f"{hashes[n]}  {n}\n" for n in sorted(hashes)), encoding="utf-8")
    print(sums.read_text())
    promote = any(n.endswith(".exe") for n in hashes) and (
        latest is None or current >= version(latest)
    )
    if not existing:
        changes = release_notes(tag)
        notes = f"## 更新内容\n\n{changes}\n\n" if changes else ""
        notes += (
            "## 安装说明\n\n"
            "请在 Assets 中下载对应平台的安装包。Windows 使用 .exe，Android 使用 .apk，iOS 使用 .ipa。"
            "未签名的 iOS IPA 需要自签后才能安装到真机。"
            "可在「设置 → 版本与关于」或更新弹窗中切换到 GitHub 镜像。"
            "缺少的平台将在构建成功后补发。"
        )
        gh("create", tag, "--draft", "--verify-tag", "--title", f"LumeMusic {tag}",
           "--generate-notes", "--notes", notes)
    if files:
        gh("upload", tag, *map(str, files.values()))
    gh("upload", tag, str(sums), "--clobber")
    if not existing or existing["isDraft"]:
        gh("edit", tag, "--draft=false", f"--latest={str(promote).lower()}")
    elif promote and latest != tag:
        gh("edit", tag, "--latest")


if __name__ == "__main__":
    publish()
