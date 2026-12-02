import { useEffect } from "react";
import { PrivacyNoticeContent, privacyPageTitle } from "./PrivacyNoticeContent";
import { privacyLanguage } from "../lib/privacyLanguage";
import "./privacyNotice.css";

export function PrivacyNotice() {
  const language = privacyLanguage(new URLSearchParams(window.location.search), navigator.language);
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    document.title = privacyPageTitle(language);
  }, [language]);
  return <PrivacyNoticeContent language={language} />;
}
