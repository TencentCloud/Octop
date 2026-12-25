import type { CreateFromExpertDrawerProps } from "./useCreateFromExpertDrawer";
import { useCreateFromExpertDrawer } from "./useCreateFromExpertDrawer";
import { CreateFromExpertDrawerForm } from "./CreateFromExpertDrawerForm";

export type { CreateFromTemplateSource } from "./useCreateFromExpertDrawer";

export default function CreateFromExpertDrawer(
  props: CreateFromExpertDrawerProps,
) {
  const kbPage = useCreateFromExpertDrawer(props);
  return <CreateFromExpertDrawerForm kbPage={kbPage} />;
}
