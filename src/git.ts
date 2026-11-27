// リポジトリの git の状態を読む。git が無い・リポジトリでないときは、空の結果として扱う

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { decisionsRelativeDir } from "./config.ts";
import { repoRoot } from "./repo-root.ts";
import type { RunRecord } from "./rules.ts";
import type { GitInfo } from "./schema.ts";

function git(args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: repoRoot(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// `Task:` の行でこのタスクを指したコミットが変えたファイル。取り込む前の worktree のブランチも見るため --all
export function committedFiles(id: string): string[] {
  const log = git(["log", "--all", "-i", "-E", `--grep=^Task:.*${id}([^0-9]|$)`, "--name-only", "--format="]);
  return (log ?? "").split("\n").filter(Boolean);
}

// `git status --porcelain` の 1 行のパス。git() が出力を trim するので、先頭の行は状態の列の空白が欠けている。名前の変更は変更後を取る
function changedPath(line: string): string {
  const path = line.replace(/^\s*\S{1,2}\s+/, "");
  return path.split(" -> ").at(-1) ?? path;
}

export function readGit(limit = 8): GitInfo {
  const branch = git(["branch", "--show-current"]) || null;
  const status = git(["status", "--porcelain", "--untracked-files=all"]);
  const log = git(["log", `-${limit}`, "--format=%h%x09%cs%x09%s"]);
  const commits = (log ?? "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash = "", date = "", subject = ""] = line.split("\t");
      return { hash, date, subject };
    });
  const changed = (status ?? "").split("\n").filter(Boolean);
  return {
    branch,
    dirty: changed.length,
    uncommittedDecisions: changed.map(changedPath).filter((file) => file.startsWith(`${decisionsRelativeDir()}/`)),
    commits,
  };
}

// 検証の道具が残した実行の記録（autodev の verify/src/run-log.ts が書く）。読めない行は飛ばす。
// 置き場所は <git の共通のディレクトリ>/autodev/runs.jsonl（AUTODEV_RUN_LOG で変えられる）。ファイルが無ければ null
const RunLine = z.object({ tool: z.string(), at: z.string() });

export function readRunRecords(): RunRecord[] | null {
  const env = process.env.AUTODEV_RUN_LOG;
  const common = env ? null : git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const file = env ? resolve(env) : common && join(common, "autodev", "runs.jsonl");
  if (!file || !existsSync(file)) return null;
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const parsed = RunLine.safeParse(JSON.parse(line));
        return parsed.success ? [{ tool: parsed.data.tool, at: parsed.data.at }] : [];
      } catch {
        return [];
      }
    });
}
