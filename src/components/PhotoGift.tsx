import { useEffect, useRef, useState, type FormEvent } from "react";
import "./PhotoGift.css";

const endpoint = "/api/photo-gift";
const requestOptions = { cache: "no-store", mode: "same-origin", credentials: "omit", redirect: "error" } as const;
const messages = {
  closed: "",
  ready: "",
  invalid: "请检查邮箱地址，可能漏了 @ 或域名。",
  sending: "正在寄出…",
  accepted: "已收到请求，请稍后查看收件箱和垃圾邮件。30 天内已领取过的话，可以找找上一封。",
  pending: "还在确认寄送结果，请先查收邮件，无需重复提交。",
  limited: "刚才尝试了几次，稍后再试吧。",
  failed: "暂时寄不出去，晚些时候再来吧。",
};

export function PhotoGift() {
  const localDemo = import.meta.env.DEV && import.meta.env.VITE_PHOTO_GIFT_DEMO === "true" &&
    typeof window !== "undefined" && ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  const [state, setState] = useState<keyof typeof messages | "hidden">("hidden");
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const restoreFocus = useRef(false);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (window.parent !== window || ["preview", "studio-preview", "page-draft", "page-content-preview", "feature-draft"]
      .some(key => query.has(key))) return;

    if (localDemo) {
      setState("closed");
      return;
    }
    // Published pages require an enabled endpoint even when a local flag was set at build time.
    const controller = new AbortController();
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      try {
        const response = await fetch(endpoint, { ...requestOptions, signal: controller.signal, priority: "low" });
        if (response.ok && (await response.json())?.enabled === true) setState("closed");
      } catch { /* About stays usable if gifts are unavailable. */ }
    });
    return () => controller.abort();
  }, [localDemo]);

  useEffect(() => {
    if (!retrySeconds) return;
    const timer = window.setTimeout(() => {
      setState("ready");
      setRetrySeconds(0);
    }, retrySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [retrySeconds]);

  useEffect(() => {
    if (state === "invalid") input.current?.focus();
    if (state !== "ready" || showPrivacy) return;
    function closeEmptyField(event: PointerEvent) {
      const field = input.current;
      if (field && !field.value && !field.form?.contains(event.target as Node)) setState("closed");
    }
    document.addEventListener("pointerdown", closeEmptyField);
    return () => document.removeEventListener("pointerdown", closeEmptyField);
  }, [state, showPrivacy]);

  if (state === "hidden") return null;
  const confirming = state === "sending" || state === "pending";
  const locked = confirming || state === "accepted" || state === "limited";
  const complete = state === "accepted" || state === "pending";
  const result = state === "accepted" ? "已收到请求，请稍后查收" : "正在确认，请勿重复提交";
  const responseText = localDemo && state === "accepted" ? "模拟完成，未发送邮件" : messages[state];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = input.current;
    if (!field || inFlight.current || locked) return;
    const email = field.value.trim();
    if (!field.validity.valid || !email.split("@")[1]?.includes(".")) {
      field.focus();
      setState("invalid");
      return;
    }
    if (!localDemo && window.navigator.onLine === false) {
      setState("failed");
      return;
    }

    inFlight.current = true;
    // WebKit can scroll to the page top if Enter hides a still-focused field.
    field.blur();
    setShowPrivacy(false);
    setState("sending");
    try {
      if (localDemo) {
        // Keep local addresses entirely in the browser, including during the simulated wait.
        field.value = "";
        await new Promise(resolve => window.setTimeout(resolve, 1500));
        setState("accepted");
        return;
      }
      const response = await fetch(endpoint, {
        ...requestOptions, method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }), signal: AbortSignal.timeout?.(60_000),
      });
      const { status } = await response.json();
      if (response.ok && status === "accepted") {
        field.value = "";
        setState("accepted");
      } else if (status === "invalid") {
        setState("invalid");
      } else if (status === "limited") {
        const seconds = Number(response.headers.get("Retry-After"));
        setRetrySeconds(seconds > 0 && seconds <= 86400 ? seconds : 60);
        setState("limited");
      } else if (status === "unavailable" || status === "failed") {
        setState("failed");
      } else {
        setState("pending");
      }
    } catch {
      // A lost reply does not mean Gmail rejected the message. Never retry automatically.
      setState("pending");
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section className="photo-gift" aria-labelledby="gift-title" lang="zh-CN">
      <h3 id="gift-title">送你一张照片</h3>
      <p className="story-about-line">
        谢谢你读到这里。如果你愿意，留下邮箱，我会从选好的照片里随机寄一张给你。也许是一片海，也许是一座山。
      </p>
      <p id="gift-privacy" className="photo-gift__privacy" hidden={!showPrivacy}>
        请填写你自己的邮箱。每个邮箱 30 天可领一次，不会订阅任何邮件。
        我通过 Gmail 寄出照片，邮件会留在「已发送」中。
        为核对寄送和处理停发，网站会加密保存收件邮箱，只有我能在后台查看。邮箱、邮箱校验值、请求状态、寄送时间和作品编号最多保留 90 天。限流用的 IP 校验值最多保留一小时。
        你可以回复「停止」，我会把邮箱校验值加入停发名单，保留到你要求恢复或赠礼结束。
      </p>
      <div className="photo-gift__shell" data-state={state}>
        {state === "closed" ? (
          <button type="button" className="photo-gift__open" ref={button => {
            if (button && restoreFocus.current) {
              restoreFocus.current = false;
              button.focus();
            }
          }}
            onClick={() => setState("ready")}>领取照片</button>
        ) : state !== "accepted" && (
          <form method="post" noValidate onSubmit={submit} inert={confirming} aria-busy={state === "sending"}
            onKeyDown={event => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              if (showPrivacy) {
                setShowPrivacy(false);
                input.current?.focus();
              } else if (!locked) {
                restoreFocus.current = true;
                setState("closed");
              }
            }}>
            <label htmlFor="gift-email" className="sr-only">你的邮箱</label>
            <div className="photo-gift__line">
              <input id="gift-email" ref={input} type="email" autoComplete="email" inputMode="email" autoFocus
                required readOnly={confirming} maxLength={254} enterKeyHint="send"
                autoCapitalize="none" spellCheck={false} placeholder="你的邮箱"
                aria-invalid={state === "invalid"} aria-describedby={showPrivacy ? "gift-privacy gift-response" : "gift-response"}
                onInput={() => { if (state === "invalid" || state === "failed") setState("ready"); }} />
              <button className="photo-gift__help" type="button" aria-label="邮箱怎么用" title="邮箱怎么用"
                aria-expanded={showPrivacy} aria-controls="gift-privacy" onClick={() => setShowPrivacy(!showPrivacy)}>
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor">
                  <circle cx="9" cy="9" r="7.5" />
                  <circle cx="9" cy="5.65" r=".9" stroke="none" fill="currentColor" />
                  <path d="M9 8.5v4" strokeWidth="1.35" strokeLinecap="round" />
                </svg>
              </button>
              <button type="submit" className="photo-gift__send" disabled={locked} aria-label="寄给我" title="寄给我">
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"
                  stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 10h12m-5-5 5 5-5 5" />
                </svg>
              </button>
            </div>
          </form>
        )}
        {state === "sending" && (
          <svg className="photo-gift__mail" aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
            <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
            <path d="m3.5 6.5 7 5.3q1.5 1.1 3 0l7-5.3" />
          </svg>
        )}
        {complete && (
          <span className="photo-gift__result" aria-hidden="true" title={responseText}>
            <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2"
              fill="none" strokeLinecap="round" strokeLinejoin="round">
              {state === "accepted" ? <path pathLength="1" d="m3 10 5 5 9-10" /> : (
                <><circle cx="10" cy="10" r="8" /><path d="M10 5.5v5l3 1.5" /></>
              )}
            </svg>
            {localDemo ? responseText : result}
          </span>
        )}
      </div>
      <p id="gift-response" role="status" aria-atomic="true"
        className={confirming || complete ? "sr-only" : state === "limited" ? undefined : "photo-gift__error"}>
        {responseText}
      </p>
    </section>
  );
}
