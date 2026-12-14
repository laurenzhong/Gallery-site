import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createAuthStore, useClient, useSource } from "sanity";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Clock3, Eye, LockKeyhole, RefreshCw, X } from "lucide-react";
import "./photoGiftRecords.css";

type PhotoCount = { photoId: string; title: string; count: number };
type RecordRow = {
  id: string;
  maskedEmail: string;
  photoId: string;
  title: string;
  time: number;
  status: "accepted" | "pending";
  suppressed: boolean;
  hasEmail: boolean;
};
type RecordsPage = {
  stats: { total: number; today: number; pending: number; photos: PhotoCount[] };
  page: number;
  pages: number;
  totalRows: number;
  rows: RecordRow[];
};
type RequestBody = { action: "list"; page: number } | { action: "reveal" | "stop" | "allow"; id: string };
type Selection = { row: RecordRow; mode: "view" | "confirm" };

const number = new Intl.NumberFormat("zh-CN");
const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

class SignInRequired extends Error {}

// Every credential change remounts the whole private view. The React key contains no credential.
function sessionFor(token: string) {
  return {
    key: crypto.randomUUID(),
    async request<T>(body: RequestBody, controller: AbortController): Promise<T> {
      const timer = window.setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch("/api/photo-gift-records", {
          method: "POST", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          signal: controller.signal, body: JSON.stringify(body),
        });
        if (response.status === 401 || response.status === 403) throw new SignInRequired();
        // Error bodies can contain sensitive data. Never display or log them.
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!result || result.error) throw new Error();
        return result;
      } finally {
        window.clearTimeout(timer);
      }
    },
  };
}
type Session = ReturnType<typeof sessionFor>;

function OriginalLetter({ id }: { id: string }) {
  if (!uuid.test(id)) return null;
  const search = encodeURIComponent("in:sent rfc822msgid:" + id + "@queenstown.top");
  return <a href={"https://mail.google.com/mail/?authuser=EthanZhong0411%40gmail.com#search/" + search}
    target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
    在 Gmail 查看原信 <ArrowUpRight aria-hidden="true" size={15} />
  </a>;
}

function RecipientDialog({ session, selection, onClose, onDenied, onChanged }: {
  session: Session;
  selection: Selection;
  onClose: () => void;
  onDenied: () => void;
  onChanged: (suppressed: boolean) => void;
}) {
  const { row, mode } = selection;
  const dialog = useRef<HTMLDialogElement>(null);
  const write = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const confirm = mode === "confirm";
  const action = row.suppressed ? "恢复" : "停发";

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const hide = () => { if (document.hidden && !confirm) onClose(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", onClose);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", onClose);
      write.current?.abort();
      element.close();
    };
  }, [onClose, confirm]);

  // Plaintext lives only in this dialog. Closing, changing session or hiding the tab discards it.
  useEffect(() => {
    if (confirm || !row.hasEmail) return;
    const controller = new AbortController();
    let active = true;
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const reply = await session.request<{ email: string }>({ action: "reveal", id: row.id }, controller);
        if (!reply.email || typeof reply.email !== "string") throw new Error();
        if (active) setEmail(reply.email);
      } catch (cause) {
        if (!active) return;
        if (cause instanceof SignInRequired) onDenied();
        else setError("暂时无法查看邮箱，请关闭后重试。");
      }
    });
    return () => { active = false; controller.abort(); };
  }, [confirm, row, session, onDenied]);

  async function change() {
    if (!confirm || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    try {
      const result = await session.request<{ suppressed: boolean }>({
        action: row.suppressed ? "allow" : "stop", id: row.id,
      }, controller);
      if (result.suppressed !== !row.suppressed) throw new Error();
      if (dialog.current?.open) onChanged(result.suppressed);
    } catch (cause) {
      if (!dialog.current?.open) return;
      if (cause instanceof SignInRequired) onDenied();
      else setError("无法确认操作结果，请关闭后刷新记录核对。");
    } finally {
      setBusy(false);
    }
  }

  return <dialog className="gr-dialog" ref={dialog} aria-labelledby="gift-dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="gr-head">
      <h2 id="gift-dialog-title">{confirm ? (row.suppressed ? "确认恢复寄送？" : "确认停发？") : "寄送详情"}</h2>
      <button type="button" className="gr-quiet" aria-label="关闭" onClick={onClose} disabled={busy}><X size={18} /></button>
    </div>
    <p className="gr-dim">{row.title} · {date.format(row.time * 1000)}</p>
    <p className="gr-address" role="status">
      {!row.hasEmail ? "早期记录" : confirm ? row.maskedEmail : email || (error ? row.maskedEmail : "正在读取邮箱…")}
    </p>
    {confirm ? <p>{row.suppressed
      ? "该邮箱可以再次申请照片，原有领取间隔仍然有效。恢复后不会自动寄信。"
      : "此后该邮箱申请照片时将不再收到邮件。已寄出的邮件不会被撤回。"}</p>
      : <>
        {!row.hasEmail && <p>这条记录未保存收件地址，可在 Gmail 中按邮件编号查找原信。</p>}
        <OriginalLetter id={row.id} />
      </>}
    {error && <p role="alert">{error}</p>}
    {confirm && <div className="gr-actions">
      <button type="button" onClick={onClose} disabled={busy}>{error ? "关闭" : "取消"}</button>
      {!error && <button type="button" className={row.suppressed ? "gr-allow" : "gr-stop"}
        disabled={busy} onClick={change}>{busy ? "处理中…" : "确认" + action}</button>}
    </div>}
  </dialog>;
}

function PhotoCounts({ photos }: { photos: PhotoCount[] }) {
  const [expanded, setExpanded] = useState(false);
  const high = Math.max(1, ...photos.map(photo => photo.count));
  return <aside className="gr-photos" aria-label="按作品统计">
    <div className="gr-head"><h2>作品寄出次数</h2><span className="gr-dim">{photos.length} 张</span></div>
    {photos.length === 0 ? <p className="gr-dim">暂无赠送作品。</p> : <ul id="gift-totals">
      {(expanded ? photos : photos.slice(0, 5)).map(photo => <li key={photo.photoId}>
        <div className="gr-head"><span>{photo.title}</span><strong>{number.format(photo.count)}</strong></div>
        <div className="gr-track" aria-hidden="true"><div style={{ width: (photo.count / high * 100) + "%" }} /></div>
      </li>)}
    </ul>}
    {photos.length > 5 && <button type="button" className="gr-quiet" aria-expanded={expanded} aria-controls="gift-totals"
      onClick={() => setExpanded(!expanded)}>{expanded ? "收起列表" : "查看全部作品"}</button>}
  </aside>;
}

function RecordList({ session }: { session: Session }) {
  const [request, setRequest] = useState({ page: 1 });
  const [data, setData] = useState<RecordsPage | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selection, select] = useState<Selection | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const paging = useRef(false);
  const close = useCallback(() => select(null), []);
  const denied = useCallback(() => {
    select(null);
    setData(null);
    setNotice("");
    setError("请使用站主的 CMS 管理员账号重新登录后查看。");
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const result = await session.request<RecordsPage>({ action: "list", page: request.page }, controller);
        if (!Array.isArray(result.rows) || !Array.isArray(result.stats?.photos)) throw new Error();
        if (active) setData(result);
      } catch (cause) {
        if (!active) return;
        if (cause instanceof SignInRequired) denied();
        else setError("暂时无法读取记录，请稍后刷新。");
      }
    });
    return () => { active = false; controller.abort(); };
  }, [session, request, denied]);

  useEffect(() => {
    if (!data || !paging.current) return;
    paging.current = false;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [data]);

  function reload(page: number, message = "") {
    if (data) paging.current = page !== data.page;
    close();
    setNotice(message);
    setError("");
    setData(null);
    setRequest({ page });
  }

  const loading = !data && !error;
  const stats = data?.stats;
  return <>
    <header className="gr-head">
      <h1>赠礼记录</h1>
      <button type="button" disabled={loading} onClick={() => reload(data?.page ?? request.page)}>
        <RefreshCw size={15} aria-hidden="true" />刷新
      </button>
    </header>
    <p className="gr-dim gr-subtitle">
      已寄出表示 Gmail 已接受发信请求，无法确认收件人是否收到。时间均为北京时间。
    </p>
    <p role="status" className="gr-status">{notice || (loading ? "正在读取记录…" : "")}</p>
    {error && <p role="alert">{error}</p>}
    {data && stats && <>
      <dl className="gr-metrics">
        <div><dt>累计寄出</dt><dd>{number.format(stats.total)}</dd></div>
        <div><dt>今日寄出</dt><dd>{number.format(stats.today)}</dd></div>
        <div><dt>待核对</dt><dd className={stats.pending ? "gr-pending" : undefined}>{number.format(stats.pending)}</dd></div>
      </dl>
      <div className="gr-content">
        <PhotoCounts photos={stats.photos} />
        <section className="gr-history" aria-label="最近 90 天">
          <div className="gr-head">
            <h2 ref={heading} tabIndex={-1}>最近 90 天</h2>
            <span className="gr-dim">共 {number.format(data.totalRows)} 条</span>
          </div>
          {data.rows.length === 0 ? <p className="gr-dim gr-empty">这段时间还没有寄送记录。</p> : <>
            <div aria-hidden="true" className="gr-row gr-column-labels">
              <span>收件人</span><span>作品与时间</span><span>寄送状态</span><span>操作</span>
            </div>
            <ul>
              {data.rows.map(row => <li key={row.id} className="gr-row">
                <div className="gr-recipient">
                  <span>{row.hasEmail ? row.maskedEmail : "早期记录"}</span>
                  <button type="button" className="gr-quiet" aria-label={row.hasEmail ? "查看邮箱" : "查看早期记录"}
                    onClick={() => select({ row, mode: "view" })}>
                    <Eye size={15} aria-hidden="true" />{row.hasEmail ? "查看" : "详情"}
                  </button>
                </div>
                <div className="gr-work">
                  <strong>{row.title}</strong>
                  <time className="gr-dim" dateTime={new Date(row.time * 1000).toISOString()}>{date.format(row.time * 1000)}</time>
                </div>
                <span className="gr-delivery">
                  {row.status === "pending" ? <span className="gr-pending"><Clock3 size={14} />待核对</span>
                    : <span className="gr-sent"><Check size={15} />已寄出</span>}
                  {row.suppressed && <span className="gr-dim">已停发</span>}
                </span>
                <button type="button" className="gr-change" onClick={() => select({ row, mode: "confirm" })}>
                  {row.suppressed ? "恢复" : "停发"}
                </button>
              </li>)}
            </ul>
          </>}
          {data.pages > 1 && <nav className="gr-head gr-pages" aria-label="记录翻页">
            <button type="button" disabled={data.page <= 1} onClick={() => reload(data.page - 1)}>
              <ChevronLeft size={15} aria-hidden="true" />上一页
            </button>
            <span className="gr-dim">{data.page} / {data.pages}</span>
            <button type="button" disabled={data.page >= data.pages} onClick={() => reload(data.page + 1)}>
              下一页<ChevronRight size={15} aria-hidden="true" />
            </button>
          </nav>}
        </section>
      </div>
      {selection && <RecipientDialog session={session} selection={selection} onClose={close} onDenied={denied}
        onChanged={blocked => reload(data.page, blocked ? "已为该邮箱停发。" : "该邮箱已恢复领取。")} />}
    </>}
  </>;
}

export default function PhotoGiftRecords() {
  const { currentUser, projectId, dataset } = useSource();
  const token = useClient({ apiVersion: "2025-02-19" }).config().token;
  const admin = currentUser?.roles.some(role => role.name === "administrator");
  const session = useMemo(() => admin && token ? sessionFor(token) : null, [admin, token]);
  const Login = useMemo(() => admin && !token
    ? createAuthStore({ projectId, dataset, loginMethod: "token" }).LoginComponent : undefined,
  [admin, token, projectId, dataset]);

  return <div className="gift-records-shell">
    <div className="gift-records" lang="zh-CN">
      {session ? <RecordList key={session.key} session={session} /> : <>
        <h1>赠礼记录</h1>
        <p className="gr-access"><LockKeyhole size={17} aria-hidden="true" />
          {admin ? "请再次登录 CMS 以查看赠礼记录。" : "请使用站主的 CMS 管理员账号登录。"}
        </p>
        {Login && <Login projectId={projectId} redirectPath="/studio/gifts" />}
      </>}
    </div>
  </div>;
}
