"""Select a different hosted Mac only when GitHub never assigned the last job."""

import json
import os
import subprocess
import time


ROUTES = {
    "macos-26": ("macos-26", "macos-26-intel", "xcode-27"),
    "macos-26-intel": ("macos-26-intel", "macos-26", "xcode-27"),
    "xcode-27": ("xcode-27", "macos-26-intel", "macos-26"),
}
ATTEMPTS = ("ios", "ios-retry", "ios-last")
NOT_ACQUIRED = "the job was not acquired by runner of type hosted"


def api(path: str):
    return json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"],
        encoding="utf-8", timeout=15,
    ))


def next_runner(first: str, previous: str, get) -> str | None:
    """Return None for a real build failure. Missing API data never authorizes a retry."""
    route = ROUTES[first]
    index = ATTEMPTS.index(previous)
    if index + 1 >= len(route):
        return None
    run = os.environ["GITHUB_RUN_ID"]
    attempt = os.environ["GITHUB_RUN_ATTEMPT"]
    jobs = get(f"actions/runs/{run}/attempts/{attempt}/jobs?per_page=100")["jobs"]
    matches = [job for job in jobs if job["name"] == previous]
    if len(matches) != 1 or matches[0]["status"] != "completed":
        raise RuntimeError("未找到本次运行中已结束的 iOS 任务")
    job = matches[0]
    if (
        job["conclusion"] not in ("failure", "cancelled", "timed_out")
        or job["runner_id"]
        or job["runner_name"]
        or job["steps"] != []
        or job["labels"] != [route[index]]
    ):
        return None

    check_id = int(job["check_run_url"].rstrip("/").split("/")[-1])
    annotations = get(f"check-runs/{check_id}/annotations?per_page=100")
    failures = [a["message"].lower() for a in annotations if a["annotation_level"] == "failure"]
    if not failures:
        raise RuntimeError("尚未取得调度失败的错误注释")
    if any(NOT_ACQUIRED in message for message in failures):
        return route[index + 1]
    return None


def main():
    first, previous = os.environ["IOS_FIRST"], os.environ["IOS_JOB"]
    # Job status and check annotations can become visible at different times.
    for delay in (0, 3, 8):
        if delay:
            time.sleep(delay)
        try:
            runner = next_runner(first, previous, api)
            break
        except (RuntimeError, subprocess.SubprocessError, json.JSONDecodeError) as error:
            print(f"::warning::查询 iOS 调度记录失败，{error}")
    else:
        raise SystemExit("无法确认 iOS 调度失败，停止自动切换")

    if not runner:
        print("未确认 GitHub 托管构建机分配失败，不重试。")
        return
    index = ATTEMPTS.index(previous)
    print(f"::warning::未分配到 {ROUTES[first][index]}，第 {index + 1} 次重试使用 {runner}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"runner={runner}", file=output)


if __name__ == "__main__":
    main()
