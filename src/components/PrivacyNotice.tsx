import { useEffect } from "react";
import "./privacyNotice.css";

const notices = {
  zh: {
    title: "隐私说明",
    intro: "你可以直接浏览这个摄影档案，无需注册账号。",
    sections: [
      ["领取签名照片", "如果你在关于页申请照片，我会通过 Gmail 给你寄一封信，不会订阅。邮件和回信会留在 Gmail。为核对寄送、避免重复和处理停发，网站将加密的收件邮箱、邮箱校验值、请求状态、寄送时间和作品编号保存在私有的 Upstash 数据库中，最多保留 90 天。只有我能在后台查看邮箱。IP 校验值最多保留一小时。回复「停止」可要求停发，停发名单只保留邮箱校验值，直到你要求恢复或赠礼结束。各作品的累计寄送次数不含收件人信息。"],
      ["浏览照片", "部分照片和图库内容由 Sanity 提供。加载这些内容时，Sanity 会收到你的 IP 地址以及浏览器请求的资源地址。"],
      ["地图与你的位置", "查看地图时，OpenStreetMap 或 Esri 等底图服务商会收到你的 IP 地址，以及当前视野所需的地图图块请求。只有在你点击定位按钮并允许浏览器使用位置后，地图才会显示你的位置。你可以在浏览器的站点设置中撤销定位权限。"],
      ["访问统计与 Cookie", "本站使用 Vercel Web Analytics 统计各页面的访问量，用 Speed Insights 了解页面加载和响应速度。这两项工具默认不使用 Cookie。"],
      ["设备上保存的内容", "浏览器会在本地缓存图库目录和照片说明，让你下次打开时可以先看到上次载入的内容。要移除这份缓存，可以在浏览器的站点设置中清除 Queenstown.top 的网站数据。"],
    ],
    contact: "联系站主",
  },
  en: {
    title: "Privacy",
    intro: "You can browse this photography archive without an account.",
    sections: [
      ["Signed photographs", "If you request a photograph on About, I send one message through Gmail. There is no subscription. Gmail keeps sent messages and replies. To check deliveries, avoid duplicates and handle opt-outs, the site stores your encrypted email address, a keyed digest of the address, request status, time and photo ID in a private Upstash database for up to 90 days. Only I can view the address in the dashboard. The site keeps a digest of the IP address for up to one hour. Reply “Stop” to block future requests. The block list retains only the address digest until you ask to resume or the service ends. Lifetime counts for each photograph contain no recipient information."],
      ["Viewing photographs", "Sanity hosts some of the photographs and archive content. When your browser loads them, Sanity receives your IP address and the address of the requested file or content."],
      ["Maps and your location", "Map providers such as OpenStreetMap and Esri receive your IP address and requests for the tiles that cover the area on screen. The map shows your location only when you select the location button and allow location access in your browser. You can revoke that permission in your browser’s site settings."],
      ["Analytics and cookies", "The archive uses Vercel Web Analytics to count page visits and Speed Insights to measure how quickly pages load and respond. Both tools operate without cookies by default."],
      ["What stays on your device", "Your browser keeps a local copy of the archive catalogue and photo descriptions so you can see previously loaded content when you return. To remove it, clear the website data for Queenstown.top in your browser’s site settings."],
    ],
    contact: "Contact the photographer",
  },
};

export function PrivacyNotice() {
  const requested = new URLSearchParams(window.location.search).get("lang");
  const language = requested === "en" || requested === "zh" ? requested : navigator.language.startsWith("zh") ? "zh" : "en";
  const notice = notices[language];
  const isChinese = language === "zh";
  useEffect(() => {
    document.documentElement.lang = isChinese ? "zh-CN" : "en";
    document.title = notice.title + " · Queenstown.top";
  }, [isChinese, notice]);

  return (
    <div className="privacy-page">
      <header className="privacy-page__header">
        <a className="privacy-page__brand" href="/" aria-label={isChinese ? "Queenstown.top 首页" : "Queenstown.top home"}>Queenstown.top</a>
        <a href={isChinese ? "?lang=en" : "?lang=zh"} hrefLang={isChinese ? "en" : "zh-CN"} lang={isChinese ? "en" : "zh-CN"}>
          {isChinese ? "English" : "中文"}
        </a>
      </header>
      <main>
        <h1>{notice.title}</h1>
        <p className="privacy-page__intro">{notice.intro}</p>
        {notice.sections.map(([heading, body]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{body}</p>
          </section>
        ))}
        <a className="privacy-page__contact" href="/about#contact">{notice.contact}</a>
      </main>
    </div>
  );
}
