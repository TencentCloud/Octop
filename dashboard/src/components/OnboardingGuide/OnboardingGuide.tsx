import { brandMark, useBranding } from "../../context/branding";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ComponentType,
} from "react";
import { Button, Modal, Tour, theme, type TourStepProps } from "antd";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cpu,
  Database,
  GraduationCap,
  Lightbulb,
  MessageSquareText,
  Package,
  Waypoints,
  type LucideProps,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import cx from "classnames";

import { preferencesApi } from "../../api/modules/preferences";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { useIsMobile } from "../../hooks/useIsMobile";
import { navAllowed } from "../../utils/permissions";
import { publicUrl } from "../../utils/publicUrl";
import {
  buildOnboardingSteps,
  type OnboardingStep,
  type OnboardingStepKey,
} from "./onboardingSteps";
import styles from "./OnboardingGuide.module.less";

const STEP_ICONS: Record<OnboardingStepKey, ComponentType<LucideProps>> = {
  chat: MessageSquareText,
  experts: GraduationCap,
  models: Cpu,
  channels: Waypoints,
  knowledgeBases: Database,
  skillPackages: Package,
};

/** Set on the spotlighted sidebar item so CSS can pulse it. */
const ACTIVE_ATTR = "data-onboarding-active";

type Phase = "intro" | "tour" | "done";

interface OnboardingGuideProps {
  onCompleted?: () => void;
  open: boolean;
  onClose: () => void;
}

function navTarget(step: OnboardingStep): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-nav-key="${step.navKey}"]`);
}

/**
 * Side placement for a step's card. antd shifts an overflowing card back
 * into view flush with the window edge, so align it to the top or bottom of
 * targets near those edges instead.
 */
function sidePlacement(step: OnboardingStep): TourStepProps["placement"] {
  const rect = navTarget(step)?.getBoundingClientRect();
  if (!rect) return "right";
  const middle = rect.top + rect.height / 2;
  if (middle < window.innerHeight / 3) return "rightTop";
  if (middle > (window.innerHeight * 2) / 3) return "rightBottom";
  return "right";
}

/**
 * Welcome guide: an intro card, a spotlight tour that opens each page and
 * highlights its sidebar entry, then a short wrap-up.
 *
 * Leaving it at any point (finish, skip, close, Esc) marks it done for this
 * user on the server, so it does not open by itself again.
 */
export default function OnboardingGuide({
  onCompleted,
  open,
  onClose,
}: OnboardingGuideProps) {
  const customMark = brandMark(useBranding());
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { token } = theme.useToken();
  const user = useCurrentUser();
  const steps = useMemo(() => buildOnboardingSteps(user), [user]);
  const [phase, setPhase] = useState<Phase>("intro");
  const [current, setCurrent] = useState(0);
  // True once the wrap-up modal has finished opening.
  const [doneSettled, setDoneSettled] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPhase("intro");
    setCurrent(0);
  }, [open]);

  const finish = useCallback(
    (path?: string) => {
      onClose();
      if (path) navigate(path);
      void preferencesApi
        .patch({ onboarding_completed: true })
        .then(() => onCompleted?.())
        .catch(() => undefined);
    },
    [navigate, onClose, onCompleted],
  );

  const touring = open && phase === "tour";
  const step = steps[Math.min(current, steps.length - 1)];
  const isLast = current >= steps.length - 1;

  const goNext = useCallback(() => {
    if (isLast) setPhase("done");
    else setCurrent((i) => i + 1);
  }, [isLast]);
  const goBack = useCallback(() => {
    setCurrent((i) => Math.max(0, i - 1));
  }, []);

  // Open the step's page, then pulse its sidebar entry under the spotlight.
  useEffect(() => {
    if (!touring) return;
    navigate(step.path);
    const el = isMobile ? null : navTarget(step);
    el?.setAttribute(ACTIVE_ATTR, "");
    return () => el?.removeAttribute(ACTIVE_ATTR);
  }, [touring, step, navigate, isMobile]);

  useEffect(() => {
    if (!touring) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input, textarea, [contenteditable=true]")) return;
      if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goBack();
      else if (e.key === "Escape") finish();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [touring, goNext, goBack, finish]);

  const tourSteps: TourStepProps[] = steps.map((s, i) => {
    const Icon = STEP_ICONS[s.key];
    const member = s.variant === "member";
    return {
      // Mobile keeps the nav in a closed drawer, so the card stays centered.
      target: isMobile ? null : () => navTarget(s) as HTMLElement,
      placement: isMobile ? "center" : sidePlacement(s),
      title: (
        <div key={`title-${i}`} className={styles.stepHead}>
          <span className={styles.stepIcon} aria-hidden>
            <Icon size={20} strokeWidth={1.8} />
          </span>
          <span>{t(`onboarding.steps.${s.key}.title`)}</span>
        </div>
      ),
      description: (
        <div key={`body-${i}`} className={styles.stepBody}>
          <p className={styles.stepText}>
            {t(`onboarding.steps.${s.key}.${member ? "bodyMember" : "body"}`)}
          </p>
          <p className={styles.stepTip}>
            <Lightbulb size={14} strokeWidth={1.8} aria-hidden />
            <span>
              {t(`onboarding.steps.${s.key}.${member ? "tipMember" : "tip"}`)}
            </span>
          </p>
        </div>
      ),
    };
  });

  const progressLabel = t("onboarding.progress", {
    current: current + 1,
    total: steps.length,
  });

  return (
    <>
      <Modal
        open={open && phase === "intro"}
        onCancel={() => finish()}
        footer={null}
        width={isMobile ? "calc(100vw - 32px)" : 560}
        centered
        destroyOnHidden
        // The tour mask appears at once; fading this one out over it would
        // briefly double the dim.
        maskTransitionName={phase === "tour" ? "" : undefined}
        className={styles.modal}
      >
        <div className={styles.intro}>
          <img
            src={customMark ?? publicUrl("octop-mascot-peek.webp")}
            alt=""
            className={styles.mascot}
            style={customMark ? { marginBottom: 8 } : undefined}
            draggable={false}
          />
          <h3 className={styles.heroTitle}>{t("onboarding.intro.title")}</h3>
          <p className={styles.heroText}>{t("onboarding.intro.body")}</p>
          <ul className={styles.conceptGrid}>
            {steps.map((s, i) => {
              const Icon = STEP_ICONS[s.key];
              return (
                <li
                  key={s.key}
                  className={styles.concept}
                  style={{ "--i": i } as CSSProperties}
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden />
                  <span>{t(`onboarding.steps.${s.key}.title`)}</span>
                </li>
              );
            })}
          </ul>
          <div className={styles.introActions}>
            <Button
              type="primary"
              size="large"
              onClick={() => setPhase("tour")}
            >
              {t("onboarding.start")}
              <ArrowRight size={16} strokeWidth={2} />
            </Button>
            <Button type="text" onClick={() => finish()}>
              {t("onboarding.later")}
            </Button>
          </div>
          <span className={styles.duration}>
            {t("onboarding.intro.duration", { count: steps.length })}
            {!isMobile && ` · ${t("onboarding.keyboardHint")}`}
          </span>
        </div>
      </Modal>

      <Tour
        open={touring}
        current={current}
        onChange={setCurrent}
        onClose={() => finish()}
        steps={tourSteps}
        rootClassName={styles.tour}
        disabledInteraction
        // Same dim as the intro and wrap-up modals, so switching between them
        // does not flicker (Tour's own mask is a fixed 50% black).
        mask={{ color: token.colorBgMask }}
        gap={{ offset: 6, radius: 10 }}
        indicatorsRender={(cur, total) => (
          <div className={styles.tourProgress}>
            <div
              className={styles.tourBar}
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={cur + 1}
              aria-label={progressLabel}
            >
              <span
                className={styles.tourBarFill}
                style={{ width: `${((cur + 1) / total) * 100}%` }}
              />
            </div>
            <span className={styles.tourCount}>
              {cur + 1} / {total}
            </span>
          </div>
        )}
        actionsRender={() => (
          <div className={styles.tourActions}>
            <Button type="text" size="small" onClick={() => finish()}>
              {t("onboarding.skip")}
            </Button>
            {current > 0 && (
              <Button
                size="small"
                onClick={goBack}
                icon={<ArrowLeft size={14} />}
              >
                {t("onboarding.back")}
              </Button>
            )}
            <Button type="primary" size="small" onClick={goNext}>
              {isLast ? t("onboarding.finish") : t("onboarding.next")}
            </Button>
          </div>
        )}
      />

      <Modal
        open={open && phase === "done"}
        onCancel={() => finish()}
        footer={null}
        width={isMobile ? "calc(100vw - 32px)" : 440}
        centered
        destroyOnHidden
        // The tour mask goes at once; fading this one in would flash the
        // page. Closing still fades.
        maskTransitionName={doneSettled ? undefined : ""}
        afterOpenChange={setDoneSettled}
        className={styles.modal}
      >
        <div className={styles.done}>
          <div className={styles.burst} aria-hidden>
            {Array.from({ length: 12 }, (_, i) => (
              <span
                key={i}
                className={styles.spark}
                style={{ "--a": `${i * 30}deg` } as CSSProperties}
              />
            ))}
            <span className={styles.doneCheck}>
              <Check size={30} strokeWidth={2.4} />
            </span>
          </div>
          <h3 className={styles.heroTitle}>{t("onboarding.done.title")}</h3>
          <p className={styles.heroText}>{t("onboarding.done.body")}</p>
          <div className={cx(styles.introActions, styles.doneActions)}>
            <Button type="primary" size="large" onClick={() => finish("/chat")}>
              {t("onboarding.done.chat")}
            </Button>
            {navAllowed(user, "experts") && (
              <Button size="large" onClick={() => finish("/experts")}>
                {t("onboarding.done.experts")}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
