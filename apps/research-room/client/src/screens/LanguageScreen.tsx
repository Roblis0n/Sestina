import type { AppLanguage } from "../api/dto.js";
import { Button } from "../components/primitives/Button.js";
import { t } from "../i18n/copy.js";

interface LanguageScreenProps {
  readonly busy: boolean;
  readonly onChoose: (language: AppLanguage) => void;
}

export function LanguageScreen({ busy, onChoose }: LanguageScreenProps) {
  return (
    <main id="main-content" className="language-screen" aria-labelledby="language-title">
        <h1 id="language-title">选择界面语言 / Choose your language</h1>
      <section className="language-screen__choices" aria-label="Choose your language">
        <Button type="button" aria-label="中文" disabled={busy} onClick={() => { onChoose("zh-CN"); }}>
          {t("zh-CN", "chinese")}
        </Button>
        <Button type="button" variant="secondary" aria-label="English" disabled={busy} onClick={() => { onChoose("en"); }}>
          {t("en", "english")}
        </Button>
      </section>
    </main>
  );
}
