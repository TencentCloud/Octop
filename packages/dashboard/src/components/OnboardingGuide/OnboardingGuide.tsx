import { brandMark, useBranding } from "../../context/branding";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ComponentType,
} from "react";
import { Button, Modal, Tour, theme, type TourStepProps } from "@/ui";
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
import { cn } from "@octop/ui";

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

const HERO_TITLE_CLASS =
  "mt-3 mb-2 text-xl font-semibold text-foreground animate-[octop-fade-up_0.45s_cubic-bezier(0.22,1,0.36,1)_0.08s_both] motion-reduce:animate-none";
const HERO_TEXT_CLASS =
  "m-0 max-w-[440px] text-sm leading-[22px] text-pretty text-foreground/80 animate-[octop-fade-up_0.45s_cubic-bezier(0.22,1,0.36,1)_0.14s_both] motion-reduce:animate-none";
const INTRO_ACTIONS_CLASS =
  "mt-6 flex flex-col items-center gap-1 animate-[octop-fade-up_0.45s_cubic-bezier(0.22,1,0.36,1)_0.5s_both] motion-reduce:animate-none";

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
        <div
          key={`title-${i}`}
          className="flex items-center gap-2.5 text-base font-semibold text-foreground animate-[octop-fade-up_0.35s_cubic-bezier(0.22,1,0.36,1)_both] motion-reduce:animate-none"
        >
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary shadow-[inset_0_0_0_1px_var(--border)] animate-[octop-pop_0.45s_cubic-bezier(0.34,1.56,0.64,1)_both] motion-reduce:animate-none dark:bg-primary/15"
            aria-hidden
          >
            <Icon size={20} strokeWidth={1.8} />
          </span>
          <span>{t(`onboarding.steps.${s.key}.title`)}</span>
        </div>
      ),
      description: (
        <div
          key={`body-${i}`}
          className="animate-[octop-fade-up_0.35s_cubic-bezier(0.22,1,0.36,1)_0.06s_both] motion-reduce:animate-none"
        >
          <p className="mt-1 mb-2.5 text-sm leading-[22px] text-foreground/80">
            {t(`onboarding.steps.${s.key}.${member ? "bodyMember" : "body"}`)}
          </p>
          <p className="m-0 flex gap-1.5 rounded-lg bg-muted/60 px-2.5 py-2 text-xs leading-[18px] text-foreground/80 [&_svg]:mt-0.5 [&_svg]:shrink-0 [&_svg]:text-warning">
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
        className="overflow-hidden px-6 pt-7 pb-6"
      >
        <div className="flex flex-col items-center text-center">
          <img
            src={customMark ?? publicUrl("octop-mascot-peek.webp")}
            alt=""
            className="-mb-4 aspect-[352/320] h-auto w-28 object-contain select-none animate-[octop-pop_0.5s_cubic-bezier(0.34,1.56,0.64,1)_both,octop-float_3.2s_ease-in-out_0.6s_infinite] motion-reduce:animate-none"
            style={customMark ? { marginBottom: 8 } : undefined}
            draggable={false}
          />
          <h3 className={HERO_TITLE_CLASS}>{t("onboarding.intro.title")}</h3>
          <p className={HERO_TEXT_CLASS}>{t("onboarding.intro.body")}</p>
          <ul className="mt-5 mb-0 grid w-full list-none grid-cols-3 gap-2 p-0">
            {steps.map((s, i) => {
              const Icon = STEP_ICONS[s.key];
              return (
                <li
                  key={s.key}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted px-2 py-2.5 text-[13px] text-foreground transition-[background-color,border-color] duration-150 [animation-delay:calc(0.2s+var(--i)*0.06s)] animate-[octop-fade-up_0.4s_cubic-bezier(0.22,1,0.36,1)_both] hover:border-[color-mix(in_srgb,var(--foreground)_25%,var(--border))] hover:bg-accent motion-reduce:animate-none motion-reduce:transition-none [&_svg]:shrink-0 [&_svg]:text-primary"
                  style={{ "--i": i } as CSSProperties}
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden />
                  <span>{t(`onboarding.steps.${s.key}.title`)}</span>
                </li>
              );
            })}
          </ul>
          <div className={INTRO_ACTIONS_CLASS}>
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
          <span className="mt-2 text-xs text-muted-foreground animate-[octop-fade-up_0.45s_cubic-bezier(0.22,1,0.36,1)_0.6s_both] motion-reduce:animate-none">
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
        rootClassName="w-[min(360px,calc(100vw-32px))]"
        disabledInteraction
        // Same dim as the intro and wrap-up modals, so switching between them
        // does not flicker (Tour's own mask is a fixed 50% black).
        mask={{ color: token.colorBgMask }}
        gap={{ offset: 6, radius: 10 }}
        indicatorsRender={(cur, total) => (
          <div className="flex items-center gap-2.5">
            <div
              className="h-1 flex-1 overflow-hidden rounded-full bg-border/60"
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={cur + 1}
              aria-label={progressLabel}
            >
              <span
                className="block h-full rounded-[inherit] bg-primary transition-[width] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                style={{ width: `${((cur + 1) / total) * 100}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {cur + 1} / {total}
            </span>
          </div>
        )}
        actionsRender={() => (
          <div className="flex items-center justify-end gap-2 [&>:first-child]:mr-auto [&>:first-child]:-ml-[7px]">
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
        className="overflow-hidden px-6 pt-7 pb-6"
      >
        <div className="flex flex-col items-center text-center">
          <div
            className="relative flex size-24 items-center justify-center"
            aria-hidden
          >
            {Array.from({ length: 12 }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "absolute top-1/2 left-1/2 -mt-[3px] -ml-[3px] size-1.5 rounded-full animate-[octop-spark_0.9s_cubic-bezier(0.22,1,0.36,1)_0.15s_both] motion-reduce:hidden",
                  i % 3 === 1
                    ? "bg-success"
                    : i % 3 === 2
                    ? "bg-warning"
                    : "bg-primary",
                )}
                style={{ "--a": `${i * 30}deg` } as CSSProperties}
              />
            ))}
            <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground animate-[octop-pop_0.5s_cubic-bezier(0.34,1.56,0.64,1)_both] motion-reduce:animate-none">
              <Check size={30} strokeWidth={2.4} />
            </span>
          </div>
          <h3 className={HERO_TITLE_CLASS}>{t("onboarding.done.title")}</h3>
          <p className={HERO_TEXT_CLASS}>{t("onboarding.done.body")}</p>
          <div
            className={cn(
              INTRO_ACTIONS_CLASS,
              "flex-row flex-wrap justify-center gap-2",
            )}
          >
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
