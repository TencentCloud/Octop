import { useState } from "react";
import { Button, Modal, Segmented, Typography } from "@octop/ui";
import { useTranslation } from "react-i18next";

type Platform = "linux" | "mac" | "windows" | "docker";

const PLATFORM_CLASS = "flex flex-col gap-2";
const LABEL_CLASS = "m-0 text-xs text-muted-foreground";

function CopyCommand({ text }: { text: string }) {
  return (
    <Typography.Paragraph
      copyable
      className="m-0! rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap text-foreground"
    >
      {text}
    </Typography.Paragraph>
  );
}

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ForgotPasswordModal({ open, onClose }: Props) {
  const { t } = useTranslation();
  const [platform, setPlatform] = useState<Platform>("linux");

  return (
    <Modal
      open={open}
      title={t("login.forgotPasswordTitle", "Reset password")}
      onCancel={onClose}
      footer={
        <Button type="primary" onClick={onClose}>
          {t("login.forgotPasswordOk", "Got it")}
        </Button>
      }
      width={520}
      centered
      destroyOnHidden
    >
      <div
        className="flex flex-col gap-3 text-sm leading-relaxed text-muted-foreground"
        data-testid="login-forgot-password"
      >
        <p className="m-0 text-foreground">
          {t(
            "login.forgotPasswordHelp",
            "Ask an administrator to reset it under Users. If you manage this host, run the command below on the machine where Octop is installed, using the same OS account that runs the service.",
          )}
        </p>
        <CopyCommand
          text={t(
            "login.forgotPasswordCommand",
            "octop user passwd <username> --password <new-password>",
          )}
        />
        <p className="m-0 text-xs text-muted-foreground">
          {t(
            "login.forgotPasswordHint",
            "You can omit --password to enter it interactively. New password: at least 8 characters with letters and digits.",
          )}
        </p>
        <Segmented<Platform>
          block
          value={platform}
          onChange={setPlatform}
          options={[
            { label: "Linux", value: "linux" },
            { label: "macOS", value: "mac" },
            { label: "Windows", value: "windows" },
            { label: "Docker", value: "docker" },
          ]}
        />
        <PlatformHelp platform={platform} />
      </div>
    </Modal>
  );
}

function PlatformHelp({ platform }: { platform: Platform }) {
  const { t } = useTranslation();

  if (platform === "docker") {
    return (
      <div className={PLATFORM_CLASS}>
        <p className="m-0">
          {t("login.forgotPasswordDocker", "Enter the container, then run:")}
        </p>
        <CopyCommand
          text={t(
            "login.forgotPasswordDockerCommand",
            "docker exec -it <container> octop user passwd <username> --password <new-password>",
          )}
        />
      </div>
    );
  }

  if (platform === "windows") {
    return (
      <div className={PLATFORM_CLASS}>
        <p className="m-0">
          {t(
            "login.forgotPasswordWindows",
            "Open PowerShell or Command Prompt, then run the command above. If octop is not found:",
          )}
        </p>
        <div className="flex flex-col gap-1.5">
          <p className={LABEL_CLASS}>PowerShell</p>
          <CopyCommand
            text={t(
              "login.forgotPasswordWindowsPs",
              '& "$env:USERPROFILE\\.octop\\bin\\octop.cmd" user passwd <username> --password <new-password>',
            )}
          />
          <p className={LABEL_CLASS}>
            {t("login.forgotPasswordWindowsCmdLabel", "Command Prompt")}
          </p>
          <CopyCommand
            text={t(
              "login.forgotPasswordWindowsCmd",
              "%USERPROFILE%\\.octop\\bin\\octop.cmd user passwd <username> --password <new-password>",
            )}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={PLATFORM_CLASS}>
      <p className="m-0">
        {platform === "mac"
          ? t(
              "login.forgotPasswordMac",
              "Open Terminal (Applications → Utilities → Terminal), then run the command above. If octop is not found:",
            )
          : t(
              "login.forgotPasswordLinux",
              "Open Terminal, then run the command above. If octop is not found:",
            )}
      </p>
      <CopyCommand
        text={t(
          "login.forgotPasswordUnixPath",
          "~/.octop/bin/octop user passwd <username> --password <new-password>",
        )}
      />
    </div>
  );
}
