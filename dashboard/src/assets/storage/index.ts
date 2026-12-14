import cos from "./cos.png";
import s3 from "./s3.svg";
import oss from "./oss.svg";
import obs from "./obs.svg";
import tos from "./tos.svg";
import filesystem from "./filesystem.svg";
import shell from "./shell.svg";
import docker from "./docker.svg";
import opensandbox from "./opensandbox.svg";
import cubesandbox from "./cubesandbox.svg";
import postgres from "./postgres.svg";
import custom from "./custom.svg";
import e2bCompat from "./e2b_compat.svg";
import webdav from "./webdav.png";

export const STORAGE_LOGOS: Record<string, string> = {
  cos,
  s3,
  oss,
  obs,
  tos,
  filesystem,
  shell,
  docker,
  opensandbox,
  cubesandbox,
  postgres,
  custom,
  e2b_compat: e2bCompat,
  webdav,
};

export function getStorageLogo(kind: string): string | undefined {
  if (!kind) return undefined;
  return STORAGE_LOGOS[kind.toLowerCase()];
}
