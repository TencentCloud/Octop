import { useTranslation } from "react-i18next";
import BetaBadge from "../../../components/BetaBadge";
import { isBridgeAgentId } from "../../../utils/remoteExpert";
import RemoteExpertHint from "../../Chat/components/RemoteExpertHint";
import { TITLE_WITH_BETA_CLASS } from "../expertStyles";

interface EditExpertDrawerTitleProps {
  agent?: {
    agent_id?: string;
    kind?: string | null;
    bridge?: boolean | null;
    bridge_connection_name?: string | null;
    bridge_connection_icon?: string | null;
  } | null;
}

/** Drawer title: “Edit Expert”, with peer icon + connection name on the right. */
export default function EditExpertDrawerTitle({
  agent,
}: EditExpertDrawerTitleProps) {
  const { t } = useTranslation();
  const remote = Boolean(agent?.bridge) || isBridgeAgentId(agent?.agent_id);
  const managed = agent?.kind === "managed";
  const title = managed
    ? t("experts.managed.editTitle")
    : t("experts.editExpert");
  const beta = managed ? <BetaBadge /> : null;
  if (remote && agent) {
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        {title}
        {beta}
        <RemoteExpertHint agent={agent} />
      </span>
    );
  }
  if (beta) {
    return (
      <span className={TITLE_WITH_BETA_CLASS}>
        {title}
        {beta}
      </span>
    );
  }
  return t("experts.editExpert");
}
