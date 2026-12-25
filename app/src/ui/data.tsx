import { useEffect, useRef, useState } from "react";
import { formatWhen } from "../domain/money.ts";
import { checkBackground } from "../pwa.ts";
import { usePlan } from "../plan-context.tsx";
import { DEFAULT_SYNC_REPO } from "../sync/github.ts";
import { Button, Field, TextInput } from "./bits.tsx";

export function DataPage() {
  const { doc, meta, refresh, refreshing, refreshMsg, refreshFailures, exportJson, exportCsvFile, importText, mergeText, importNote, restoreDemo, clearAll, setCacheUrl, bgSync, setBgSync, online, readonly } = usePlan();
  const fileRef = useRef<HTMLInputElement>(null);
  const mergeRef = useRef<HTMLInputElement>(null);
  const checked = useRef(false);
  const [installed, setInstalled] = useState(false);
  const iphone = typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const media = window.matchMedia("(display-mode: standalone)");
    const safari = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(media.matches || safari);
    if (!checked.current) {
      checked.current = true;
      void checkBackground().then(setBgSync);
    }
  }, [setBgSync]);

  if (readonly) {
    return (
      <section className="card px-4 py-4">
        <h2 className="text-sm font-medium text-pine">只读快照</h2>
        <p className="mt-2 text-sm leading-6 text-muted">这份链接只用来查看分享当时的数字。不能导入、同步或清空，也不会写入这台设备上的账本。</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-sm font-medium text-pine">价格</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          {online ? "在线。" : "离线。可以改数，但不能拉行情。"}
          {doc.plan.lastFetchAt ? ` 上次成功 ${formatWhen(doc.plan.lastFetchAt)}。` : " 还没有成功更新过。"}
          {doc.plan.lastAttemptAt ? ` 上次尝试 ${formatWhen(doc.plan.lastAttemptAt)}。` : ""}
        </p>
        <Button className="mt-3 w-full" disabled={refreshing} onClick={() => void refresh(true)}>{refreshing ? "正在更新价格…" : "现在更新价格"}</Button>
        <p className="mt-2 min-h-5 text-sm leading-6 text-muted" aria-live="polite">{refreshMsg}</p>
        {refreshFailures.length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm leading-6">
            {refreshFailures.map((item) => (
              <li key={item.name} className="rounded-2xl bg-clay/10 px-3 py-2 text-clay">{item.name}：{item.message}</li>
            ))}
          </ul>
        ) : null}
        <ul className="mt-2 space-y-2 text-sm">
          {doc.plan.holds.filter((hold) => hold.priceMode === "auto" && hold.priceError).map((hold) => (
            <li key={hold.id} className="rounded-2xl bg-clay/10 px-3 py-2 text-clay">{hold.name || hold.ticker || "未命名"}：{hold.priceError} 单价仍是上次的数字。</li>
          ))}
        </ul>
        <Field className="mt-3" label="可选价格缓存地址" hint="留空则只用直接接口和本站 price-cache.json。这里只读取行情，不会上传持仓。跨站地址要加进构建时的 connect-src。">
          <TextInput inputMode="url" placeholder="https://example.com/price-cache.json" value={meta.priceCacheUrl ?? ""} onChange={(event) => setCacheUrl(event.target.value)} />
        </Field>
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">备份</h2>
        <p className="mt-1 text-sm leading-6 text-muted">清除网站数据或换手机之前，先导出 JSON。不要把含有持仓的文件提交到公开仓库。导出的 JSON 包含变更记录。</p>
        <div className="mt-3 grid gap-2">
          <Button onClick={() => void exportJson()}>导出 JSON</Button>
          <Button variant="outline" onClick={exportCsvFile}>导出 CSV</Button>
        </div>
        <p className="mt-3 rounded-2xl bg-clay/10 px-3 py-3 text-sm leading-6 text-clay">「导入 JSON」会整份覆盖这台设备上的持仓、类别、保单和变更记录，不能撤销。请先用上面的「导出 JSON」留一份备份。</p>
        <div className="mt-3 grid gap-2">
          <Button variant="outline" onClick={() => fileRef.current?.click()}>导入 JSON</Button>
          <Button variant="outline" onClick={() => mergeRef.current?.click()}>合并导入</Button>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted">合并导入只吃文件里出现的板块，按 id 更新或新增，其他板块保持不动。确认前会先给你看新增和更新的条数。</p>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void file.text().then((text) => importText(text));
          }}
        />
        <input
          ref={mergeRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void file.text().then((text) => mergeText(text));
          }}
        />
        {importNote ? <p className="mt-2 text-sm leading-6 whitespace-pre-line text-muted">{importNote}</p> : null}
        <div className="mt-3 grid gap-2">
          <Button variant="outline" onClick={() => void restoreDemo()}>恢复示例数据</Button>
          <Button variant="danger" onClick={() => void clearAll()}>清空持仓和类别</Button>
        </div>
      </section>
      <SyncSection />
      <section>
        <h2 className="text-sm font-medium text-pine">添加到主屏幕</h2>
        {installed ? (
          <p className="mt-1 text-sm leading-6 text-muted">已经从主屏幕打开。</p>
        ) : iphone ? (
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6">
            <li>用 Safari 打开这个页面。</li>
            <li>点底部分享按钮。</li>
            <li>选「添加到主屏幕」。</li>
          </ol>
        ) : (
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6">
            <li>用 Chrome 打开这个页面。</li>
            <li>打开菜单。</li>
            <li>选「安装应用」或「添加到主屏幕」。</li>
          </ol>
        )}
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">应用更新</h2>
        <p className="mt-1 text-sm leading-6 text-muted">发现新版本时会请你点「更新」，然后重新载入页面。不点就继续用现在这个版本。持仓仍在这台设备上，不会因为更新被清掉。</p>
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">价格多久更新</h2>
        <p className="mt-1 text-sm leading-6 text-muted">
          公开行情文件每天由定时任务写一次，里面只有代码和价格，没有数量或金额。打开页面时，如果距离上次成功已经满 8 小时，仍会直接拉价。手动价格不会被改掉。
          {bgSync === "enabled" ? " 这台浏览器已登记后台同步。" : bgSync === "unsupported" ? " 这台浏览器没有后台定时同步，打开页面时仍会检查。" : bgSync === "denied" || bgSync === "failed" ? " 这台浏览器没有开启后台定时同步，打开页面时仍会检查。" : ""}
        </p>
        <details className="mt-3 rounded-2xl border border-line bg-card px-4 py-3 text-sm leading-6">
          <summary className="cursor-pointer font-medium">iPhone 快捷指令</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>打开「快捷指令」→ 自动化 → 新建 → 特定时间。</li>
            <li>分别做 7:00、15:00、23:00 三条，每天重复。</li>
            <li>操作选「打开 URL」，填这个应用的 https 地址。</li>
            <li>如果系统允许，关掉「运行前询问」。</li>
          </ol>
          <p className="mt-2 text-muted">iOS 经常仍会要求确认，这是系统限制。页面一旦打开，过期的价格会更新。不需要任何助手。</p>
        </details>
        <p className="mt-2 text-xs leading-5 text-muted">Android 上的 Chrome 可以登记大约 8 小时一次的 Periodic Background Sync，系统仍可能推迟。iPhone 不会在后台自己跑这个网页。</p>
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">隐私</h2>
        <p className="mt-1 text-sm leading-6 text-muted">持仓、数量、备注、变更记录和汇率写在这台设备的本地存储里。没有账号，没有统计。打开设备同步后，上传到私有仓库的只有密文。行情失败时保留上次价格，不会编一个新数字。</p>
      </section>
    </div>
  );
}

function SyncSection() {
  const { syncOwner, syncRepo, syncTokenSaved, syncPasswordSaved, syncNote, syncing, syncNow, saveSyncSettings, clearSyncSecrets } = usePlan();
  const [owner, setOwner] = useState(syncOwner);
  const [repo, setRepo] = useState(syncRepo || DEFAULT_SYNC_REPO);
  const [tokenDraft, setTokenDraft] = useState("");
  const [passwordDraft, setPasswordDraft] = useState("");
  const [settingsNote, setSettingsNote] = useState("");

  useEffect(() => {
    setOwner(syncOwner);
    setRepo(syncRepo || DEFAULT_SYNC_REPO);
  }, [syncOwner, syncRepo]);

  return (
    <section>
      <h2 className="text-sm font-medium text-pine">设备同步</h2>
      <p className="mt-1 text-sm leading-6 text-muted">
        几台设备可以共用同一份账本。数据只写入你指定的一个私有 GitHub 仓库，公开仓库不会收到账本。上传前用同步密码在本机加密（PBKDF2-SHA-256，60 万次，再加 AES-GCM）。每次加密都用新的随机盐和 IV。仓库和提交历史里只有密文。同步密码和访问令牌只留在这台浏览器里，不会上传。
      </p>
      <p className="mt-2 text-sm leading-6 text-muted">
        请先在 GitHub 建好这个私有仓库。应用不会替你创建。令牌请用 fine-grained personal access token，资源只选这一个私有仓库，权限只给 Contents 的 Read and write。不要授予其他仓库或其他权限。
      </p>
      <div className="mt-3 grid gap-3">
        <Field label="GitHub 账号" hint="私有仓库所在的用户名或组织。">
          <TextInput autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="你的 GitHub 用户名" value={owner} onChange={(event) => setOwner(event.target.value)} />
        </Field>
        <Field label="私有仓库名" hint="默认 assets-sync。不要填公开的网站仓库。">
          <TextInput autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={DEFAULT_SYNC_REPO} value={repo} onChange={(event) => setRepo(event.target.value)} />
        </Field>
        <Field label="访问令牌" hint={syncTokenSaved ? "已保存在这台浏览器，界面不再显示。留空则不修改。要换一把新的，粘贴后保存。" : "粘贴后点保存。保存后这里会清空，不会再把令牌显示出来。"}>
          <TextInput
            type="password"
            name="asset-plan-sync-token"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={syncTokenSaved ? "已保存，留空则不修改" : "只填这一次"}
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
          />
        </Field>
        <Field label="同步密码" hint="两台设备填同一个密码。密码不会上传。已经用来加密仓库之后，不要改成另一个密码，否则旧密文解不开。">
          <TextInput
            type="password"
            name="asset-plan-sync-password"
            autoComplete="new-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={syncPasswordSaved ? "已保存，留空则不修改" : "自己设一个密码"}
            value={passwordDraft}
            onChange={(event) => setPasswordDraft(event.target.value)}
          />
        </Field>
      </div>
      <p className="mt-3 text-sm leading-6 text-muted">
        {syncTokenSaved ? "令牌：已保存在这台浏览器，不会显示。" : "令牌：还没有保存在这台设备。"}
        {syncPasswordSaved ? " 同步密码：已保存在这台浏览器，不会显示。" : " 同步密码：还没有保存在这台设备。"}
      </p>
      <div className="mt-3 grid gap-2">
        <Button
          disabled={syncing}
          onClick={() => {
            const error = saveSyncSettings({ owner, repo, token: tokenDraft, password: passwordDraft });
            if (error) {
              setSettingsNote(error);
              return;
            }
            setTokenDraft("");
            setPasswordDraft("");
            setSettingsNote("");
            void syncNow();
          }}
        >
          保存并比对
        </Button>
        <Button variant="outline" disabled={syncing} onClick={() => void syncNow()}>{syncing ? "正在比对…" : "现在比对"}</Button>
        {syncTokenSaved || syncPasswordSaved ? <Button variant="outline" onClick={clearSyncSecrets}>清除本机令牌和密码</Button> : null}
      </div>
      <p className="mt-3 text-sm leading-6 text-muted">
        保存后会自动同步。之后在网页或主屏幕应用里改账本、导入 JSON 或合并导入，都会自动写到已配置同步的其他端。页面开着时也会定时查看私有仓库，不必再点确认。覆盖本机或仓库之前，都会先在这台设备留一份备份。
      </p>
      <p className="mt-2 text-sm leading-6 text-muted">只有一边改过持仓或记录时，用改过的那份。两边都改过时，保留修改时间较晚的那份，另一份留在本机备份里，不会弹出选择框。新打开且还是空账本的设备会先收下仓库里已有的账本。</p>
      {settingsNote ? <p className="mt-2 text-sm leading-6 text-clay">{settingsNote}</p> : null}
      {syncNote ? <p className="mt-2 text-sm leading-6 text-muted" aria-live="polite">{syncNote}</p> : null}
    </section>
  );
}
