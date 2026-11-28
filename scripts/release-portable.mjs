import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const packageJson = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"));
const ffmpegSource = JSON.parse(readFileSync(join(projectRoot, "third-party", "ffmpeg-source.json"), "utf8"));
const artifactBase = `QuickVideoMaker-Portable-${packageJson.version}`;
const distDir = join(projectRoot, "dist");
const stagingParent = join(projectRoot, ".release-staging");
const builtExe = join(projectRoot, "src-tauri", "target", "release", "quick-video-maker.exe");

function run(program, args) {
  const result = spawnSync(program, args, { cwd: projectRoot, stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} failed with exit status ${result.status ?? 1}`);
}

function quotePowerShell(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

async function sha256(path) {
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    createReadStream(path).on("data", (chunk) => hash.update(chunk)).on("end", resolvePromise).on("error", reject);
  });
  return hash.digest("hex");
}

if (process.platform !== "win32" || process.arch !== "x64") {
  console.error("release:portable はWindows 64bit環境で実行してください。");
  process.exit(1);
}

run(process.execPath, [join(projectRoot, "scripts", "prepare-ffmpeg.mjs")]);
run(process.execPath, [join(projectRoot, "node_modules", "@tauri-apps", "cli", "tauri.js"), "build", "--no-bundle"]);

if (!existsSync(builtExe)) {
  throw new Error(`Tauriのビルド結果が見つかりません: ${builtExe}`);
}

const portableReadme = [
  `QuickVideoMaker ${packageJson.version}`,
  "",
  "使い方",
  "1. EXEを任意の書き込み可能なフォルダーへ展開します。",
  "2. 新規作成では［動画作成］を開き、音楽、画像、作成サイズ、保存先を選び［動画を作成］を押します。",
  "3. 既存動画を編集する場合は［動画編集］の［動画を開く］から動画を選びます。",
  "4. ［カット］で残す範囲を指定し、16:9または9:16の出力比率を選びます。",
  "5. 必要に応じて［その他の編集］を開きます。中身は［全体を表示］または［枠いっぱい］から選べます。",
  "6. 必要なら［画像を重ねる］で画像・サイズ・位置を指定します。",
  "7. 元動画を隠す場合は［白で隠す］または［黒で隠す］を選びます。",
  "8. 必要なら［ウォーターマーク］で画像を選びます。画像はすぐ動画上へ表示され、位置、透過、間隔、角度、個数をリアルタイム調整できます。",
  "9. 元の音声の音量（0～100）を指定します。",
  "10. 必要なら元音声を削除し、新しい音声とループ設定を選びます。",
  "11. ［メタデータ管理］を開き、確認または編集します。空欄項目は削除扱いです。",
  "12. ［設定をプレビュー］で仕上がりを確認します。",
  "13. ［MP4で保存］を押して保存先を選ぶと、H.264/AACのMP4として保存されます。",
  "14. 右上の［白ベース］で配色を切り替えられます。次回起動時も選んだ配色が復元されます。",
  "",
  "アプリのデータ",
  "設定、ログ、キャッシュ、一時ファイル、WebViewデータは、EXEと同じ場所の",
  "QuickVideoMaker-PortableData フォルダーに保存されます。アンインストールは",
  "EXEとこのフォルダーを削除してください。",
  "",
  "動作環境はWindows 10/11 64bitとMicrosoft Edge WebView2 Runtimeです。",
  "",
  "本製品はFFmpegを同梱しています。FFmpegはGNU GPL v3以降の条件で提供されます。",
  "FFmpeg https://ffmpeg.org/",
  `FFmpegの対応ソースとビルド情報 ${ffmpegSource.sourceAndBuildInfo}`,
  "",
].join("\r\n");

mkdirSync(stagingParent, { recursive: true });
const resolvedStagingParent = realpathSync(stagingParent);
if (dirname(resolvedStagingParent) !== projectRoot) {
  throw new Error("配布物の作業フォルダーはプロジェクト内に作成してください。");
}
const stagingRoot = realpathSync(mkdtempSync(join(resolvedStagingParent, `${artifactBase}-`)));
if (dirname(stagingRoot) !== resolvedStagingParent) {
  throw new Error("配布物の作業フォルダーを確認できません。");
}

try {
  const stagingFolder = join(stagingRoot, artifactBase);
  const portableExe = join(stagingRoot, `${artifactBase}.exe`);
  const zipPath = join(stagingRoot, `${artifactBase}.zip`);
  mkdirSync(stagingFolder);

  copyFileSync(builtExe, portableExe);
  copyFileSync(portableExe, join(stagingFolder, basename(portableExe)));
  writeFileSync(join(stagingFolder, "README.txt"), portableReadme, "utf8");

  const command = `$ErrorActionPreference='Stop'; Compress-Archive -LiteralPath ${quotePowerShell(stagingFolder)} -DestinationPath ${quotePowerShell(zipPath)} -CompressionLevel Optimal`;
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]);

  for (const file of [portableExe, zipPath]) {
    writeFileSync(`${file}.sha256`, `${await sha256(file)}  ${basename(file)}\n`, "ascii");
  }

  mkdirSync(distDir, { recursive: true });
  console.log("Portable release created:");
  for (const file of [portableExe, `${portableExe}.sha256`, zipPath, `${zipPath}.sha256`]) {
    const destination = join(distDir, basename(file));
    renameSync(file, destination);
    console.log(`  ${destination}`);
  }
} finally {
  rmSync(stagingRoot, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
}
